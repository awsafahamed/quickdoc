import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { detectShopLogoType, shopLogoPath } from './shop-logo';
import { AuthGuard } from '@nestjs/passport';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Prisma, type Order, type Shop } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { offerToNearbyRiders } from '../orders/dispatch';
import { loadTracking } from '../orders/tracking';
import { issueHandoverCodes } from '../orders/handover-codes';
import { notifyCustomerOfStatus, notifyUsers, serializeOrder, voidPendingPayment } from '../orders/order-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { rule } from '../common/platform-rules';
import { PrivateObjectStorageService } from '../storage/private-object-storage.service';

class ShopProfileDto {
  @IsString() @Length(2, 120) name!: string;
  @IsString() @Length(5, 500) address!: string;
  @IsString() @Length(7, 20) phone!: string;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90) latitude!: number;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180) longitude!: number;
}

class AvailabilityDto {
  @IsBoolean() isOpen!: boolean;
}

class OpeningHourDto {
  @IsInt() @Min(0) @Max(6) dayOfWeek!: number;
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) opensAt!: string;
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) closesAt!: string;
  @IsOptional() @IsBoolean() isClosed?: boolean;
}

class ShopServiceDto {
  @IsString() @Length(1, 60) code!: string;
  @IsBoolean() enabled!: boolean;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1000000) price!: number;
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
}

class CustomShopServiceDto {
  @IsString() @Length(3, 120) name!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1000000) price!: number;
}

class ShopPriceDto {
  @IsIn(['A4', 'A3', 'A5']) paperSize!: string;
  @IsBoolean() colour!: boolean;
  @IsBoolean() duplex!: boolean;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000) pricePerSide!: number;
}

class ShopPricingDto {
  @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => ShopPriceDto)
  prices!: ShopPriceDto[];
}

const platformShopServices: Record<string, string> = {
  PAPER_A4: 'A4 paper',
  PAPER_A3: 'A3 paper',
  PAPER_A5: 'A5 paper',
  BLACK_WHITE: 'Black & white',
  COLOUR: 'Colour printing',
  DUPLEX: 'Double-sided',
  BINDING: 'Binding',
  STAPLING: 'Stapling',
  LAMINATION: 'Lamination',
};

class StaffDto {
  @IsEmail() email!: string;
}

class OrderTransitionDto {
  @IsIn(['ACCEPTED', 'REJECTED', 'PRINTING', 'READY_FOR_PICKUP', 'CANCELLED'])
  status!: 'ACCEPTED' | 'REJECTED' | 'PRINTING' | 'READY_FOR_PICKUP' | 'CANCELLED';

  @IsOptional() @IsString() @Length(1, 500)
  reason?: string;
}



@Controller('shop/me')
@UseGuards(AuthGuard('jwt'))
export class ShopPortalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateObjectStorageService,
  ) {}

  private async shopForOwner(userId: string) {
    const shop = await this.prisma.shop.findFirst({
      where: { OR: [{ ownerId: userId }, { staff: { some: { userId } } }] },
    });
    if (!shop) throw new BadRequestException('No print shop is linked to this account');
    return shop;
  }

  /** Order handling is only available to shops the platform has approved. */
  private async operatingShopFor(userId: string) {
    const shop = await this.shopForOwner(userId);
    if (shop.status !== 'APPROVED') {
      throw new ForbiddenException('This shop must be approved by Tabibi before it can handle orders');
    }
    return shop;
  }

  private async shopOwnedBy(userId: string) {
    const shop = await this.prisma.shop.findFirst({ where: { ownerId: userId } });
    if (!shop) throw new BadRequestException('No print shop is linked to this account');
    return shop;
  }

  private notifyNearbyRiders(
    transaction: Prisma.TransactionClient,
    order: Pick<Order, 'id' | 'reference' | 'deliveryFee'>,
    shop: Pick<Shop, 'latitude' | 'longitude'>,
  ) {
    return offerToNearbyRiders(transaction, order, shop);
  }

  /**
   * Lets a print shop also offer attestation. The shop's details become its agent profile
   * (reviewed by Tabibi like any agent); the owner then manages services and jobs from the
   * shop portal through the agent endpoints.
   */
  @Get('attestation')
  async attestation(@Req() req: { user: { id: string } }) {
    const shop = await this.shopOwnedBy(req.user.id);
    const profile = await this.prisma.agentProfile.findUnique({ where: { userId: shop.ownerId }, include: { _count: { select: { services: true, jobs: true } } } });
    return { data: { enabled: Boolean(profile), profile } };
  }

  @Post('attestation/enable')
  async enableAttestation(@Req() req: { user: { id: string } }) {
    const shop = await this.shopOwnedBy(req.user.id);
    const profile = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.agentProfile.findUnique({ where: { userId: shop.ownerId } });
      const result = existing ?? await tx.agentProfile.create({
        data: { userId: shop.ownerId, businessName: shop.name, address: shop.address, phone: shop.phone, latitude: shop.latitude, longitude: shop.longitude, status: 'PENDING', isOpen: false },
      });
      await tx.userRole.upsert({ where: { userId_role: { userId: shop.ownerId, role: 'AGENT' } }, create: { userId: shop.ownerId, role: 'AGENT' }, update: {} });
      const admins = await tx.userRole.findMany({ where: { role: 'ADMIN' }, select: { userId: true } });
      if (!existing) await notifyUsers(tx, admins.map((admin) => admin.userId), 'Shop applied to offer attestation', `${shop.name} wants to offer attestation services. Review it under Attestation agents.`);
      return result;
    });
    return { data: { enabled: true, profile } };
  }

  /** The shop's billing plan, what it costs, and its plan fees so far. */
  @Get('plan')
  async plan(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    const [plan, fees, plans] = await Promise.all([
      shop.planId ? this.prisma.subscriptionPlan.findUnique({ where: { id: shop.planId } }) : Promise.resolve(null),
      this.prisma.settlement.findMany({ where: { shopId: shop.id, kind: 'SUBSCRIPTION_FEE' }, orderBy: { createdAt: 'desc' }, take: 24 }),
      this.prisma.subscriptionPlan.findMany({ where: { active: true }, orderBy: { monthlyFee: 'asc' } }),
    ]);
    const money = <T extends { monthlyFee: unknown; commissionRate: unknown }>(item: T) => ({ ...item, monthlyFee: Number(item.monthlyFee), commissionRate: Number(item.commissionRate) });
    return {
      data: {
        plan: plan?.active ? money(plan) : null,
        defaultCommissionRate: rule('SHOP_COMMISSION_RATE'),
        available: plans.map(money),
        fees: fees.map((fee) => ({ id: fee.id, amount: Number(fee.amount), status: fee.status, note: fee.note, createdAt: fee.createdAt, paidAt: fee.paidAt })),
      },
    };
  }

  @Get()
  async profile(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    const profile = await this.prisma.shop.findUniqueOrThrow({
      where: { id: shop.id },
      include: { services: true, openingHours: true, staff: true },
    });
    return { data: { ...profile, logoUrl: shopLogoPath(profile) } };
  }

  /** Upload the shop's profile picture (raw JPEG, PNG or WebP body). Shown on the customer shop pages. */
  @Put('logo')
  async uploadLogo(@Req() req: { user: { id: string }; body: unknown }) {
    const shop = await this.shopForOwner(req.user.id);
    const mimeType = detectShopLogoType(req.body);
    const data = new Uint8Array(req.body as Buffer);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.shopLogo.upsert({ where: { shopId: shop.id }, create: { shopId: shop.id, mimeType, data }, update: { mimeType, data } });
      return tx.shop.update({ where: { id: shop.id }, data: { logoUpdatedAt: new Date() }, select: { id: true, logoUpdatedAt: true } });
    });
    return { data: { logoUrl: shopLogoPath(updated) } };
  }

  @Delete('logo')
  async removeLogo(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    await this.prisma.$transaction([
      this.prisma.shopLogo.deleteMany({ where: { shopId: shop.id } }),
      this.prisma.shop.update({ where: { id: shop.id }, data: { logoUpdatedAt: null } }),
    ]);
    return { data: { logoUrl: null } };
  }

  @Patch()
  async updateProfile(@Req() req: { user: { id: string } }, @Body() dto: ShopProfileDto) {
    const shop = await this.shopForOwner(req.user.id);
    const updated = await this.prisma.shop.update({ where: { id: shop.id }, data: { name: dto.name, address: dto.address, phone: dto.phone, latitude: dto.latitude, longitude: dto.longitude } });
    return { data: { ...updated, logoUrl: shopLogoPath(updated) } };
  }

  @Patch('availability')
  async availability(@Req() req: { user: { id: string } }, @Body() body: AvailabilityDto) {
    const shop = await this.shopForOwner(req.user.id);
    if (shop.status !== 'APPROVED') throw new BadRequestException('Shop must be approved before accepting orders');
    return { data: await this.prisma.shop.update({ where: { id: shop.id }, data: { isOpen: body.isOpen } }) };
  }

  @Get('services')
  async services(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    return { data: await this.prisma.shopService.findMany({ where: { shopId: shop.id }, orderBy: { code: 'asc' } }) };
  }

  @Post('services')
  async upsertService(@Req() req: { user: { id: string } }, @Body() dto: ShopServiceDto) {
    const shop = await this.shopForOwner(req.user.id);
    const existing = await this.prisma.shopService.findUnique({
      where: { shopId_code: { shopId: shop.id, code: dto.code } },
    });
    if (existing?.isCustom) {
      return {
        data: await this.prisma.shopService.update({
          where: { id: existing.id },
          data: {
            name: dto.name?.trim() ?? existing.name,
            description: dto.description?.trim() ?? existing.description,
            enabled: dto.enabled,
            price: dto.price,
            reviewStatus: 'PENDING',
          },
        }),
      };
    }
    const name = platformShopServices[dto.code];
    if (!name) {
      throw new BadRequestException('Add new services using the custom service form');
    }
    return {
      data: await this.prisma.shopService.upsert({
        where: { shopId_code: { shopId: shop.id, code: dto.code } },
        create: {
          shopId: shop.id,
          code: dto.code,
          name,
          enabled: dto.enabled,
          price: dto.price,
          reviewStatus: 'APPROVED',
        },
        update: { enabled: dto.enabled, price: dto.price },
      }),
    };
  }

  @Post('services/custom')
  async createCustomService(
    @Req() req: { user: { id: string } },
    @Body() dto: CustomShopServiceDto,
  ) {
    const shop = await this.shopForOwner(req.user.id);
    const code = dto.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    if (code.length < 2) {
      throw new BadRequestException('Service name must include at least two letters or numbers');
    }
    const existing = await this.prisma.shopService.findUnique({
      where: { shopId_code: { shopId: shop.id, code } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('A service with this name already exists');
    return {
      data: await this.prisma.shopService.create({
        data: {
          shopId: shop.id,
          code,
          name: dto.name.trim(),
          description: dto.description?.trim() ?? '',
          price: dto.price,
          enabled: true,
          isCustom: true,
          reviewStatus: 'PENDING',
        },
      }),
    };
  }

  @Delete('services/:code')
  async deleteService(@Req() req: { user: { id: string } }, @Param('code') code: string) {
    const shop = await this.shopForOwner(req.user.id);
    await this.prisma.shopService.delete({ where: { shopId_code: { shopId: shop.id, code } } });
    return { data: { deleted: true } };
  }

  @Get('pricing')
  async pricing(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    return {
      data: await this.prisma.shopPrice.findMany({
        where: { shopId: shop.id },
        orderBy: [{ paperSize: 'asc' }, { colour: 'asc' }, { duplex: 'asc' }],
      }),
    };
  }

  @Post('pricing')
  async savePricing(
    @Req() req: { user: { id: string } },
    @Body() dto: ShopPricingDto,
  ) {
    const shop = await this.shopForOwner(req.user.id);
    const keys = dto.prices.map((price) => `${price.paperSize}:${price.colour}:${price.duplex}`);
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('Each paper, colour and side combination can only be saved once');
    }

    return {
      data: await this.prisma.$transaction(
        dto.prices.map((price) => this.prisma.shopPrice.upsert({
          where: {
            shopId_paperSize_colour_duplex: {
              shopId: shop.id,
              paperSize: price.paperSize,
              colour: price.colour,
              duplex: price.duplex,
            },
          },
          create: {
            id: randomUUID(),
            shopId: shop.id,
            ...price,
            updatedAt: new Date(),
          },
          update: { pricePerSide: price.pricePerSide, updatedAt: new Date() },
        })),
      ),
    };
  }

  @Get('hours')
  async hours(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    return { data: await this.prisma.shopOpeningHour.findMany({ where: { shopId: shop.id }, orderBy: { dayOfWeek: 'asc' } }) };
  }

  @Post('hours')
  async saveHours(@Req() req: { user: { id: string } }, @Body() dto: OpeningHourDto) {
    const shop = await this.shopForOwner(req.user.id);
    if (!dto.isClosed && dto.opensAt >= dto.closesAt) throw new BadRequestException('Opening time must be before closing time');
    return {
      data: await this.prisma.shopOpeningHour.upsert({
        where: { shopId_dayOfWeek: { shopId: shop.id, dayOfWeek: dto.dayOfWeek } },
        create: { shopId: shop.id, dayOfWeek: dto.dayOfWeek, opensAt: dto.opensAt, closesAt: dto.closesAt, isClosed: dto.isClosed },
        update: { opensAt: dto.opensAt, closesAt: dto.closesAt, isClosed: dto.isClosed },
      }),
    };
  }

  @Get('staff')
  async staff(@Req() req: { user: { id: string } }) {
    const shop = await this.shopOwnedBy(req.user.id);
    return { data: await this.prisma.shopStaff.findMany({ where: { shopId: shop.id }, include: { User: { select: { id: true, name: true, email: true } } } }) };
  }

  @Post('staff')
  async addStaff(@Req() req: { user: { id: string } }, @Body() dto: StaffDto) {
    const shop = await this.shopOwnedBy(req.user.id);
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
      include: { UserRole: true },
    });
    if (!user || !user.UserRole.some(({ role }) => role === 'SHOP_OWNER')) {
      throw new BadRequestException('Staff members must register through the shop-owner flow first');
    }
    return {
      data: await this.prisma.shopStaff.upsert({
        where: { shopId_userId: { shopId: shop.id, userId: user.id } },
        create: { shopId: shop.id, userId: user.id },
        update: {},
      }),
    };
  }

  @Delete('staff/:userId')
  async removeStaff(@Req() req: { user: { id: string } }, @Param('userId') userId: string) {
    const shop = await this.shopOwnedBy(req.user.id);
    await this.prisma.shopStaff.delete({ where: { shopId_userId: { shopId: shop.id, userId } } });
    return { data: { deleted: true } };
  }

  @Get('orders')
  async orders(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    const orders = await this.prisma.order.findMany({
        where: { shopId: shop.id },
        select: {
          id: true,
          reference: true,
          status: true,
          currency: true,
          total: true,
          createdAt: true,
          updatedAt: true,
          deliveryAddress: true,
          instructions: true,
          customer: {
            select: {
              id: true,
              name: true,
              email: true,
              CustomerProfile: { select: { phone: true } },
            },
          },
          OrderItem: {
            include: {
              Document: {
                select: { id: true, name: true, mimeType: true, sizeBytes: true, pageCount: true },
              },
            },
          },
          OrderStatusHistory: { orderBy: { createdAt: 'desc' } },
          // The shop sees who is collecting, so it hands the print to the right person.
          DeliveryAssignment: { select: { id: true, riderId: true, earnings: true, updatedAt: true, RiderProfile: { select: { phone: true, vehicleType: true, registration: true, User: { select: { name: true } } } } } },
          DeliveryOffer: { where: { status: 'PENDING' }, select: { id: true } },
          Payment: { select: { status: true, method: true, amount: true } },
          OrderProductItem: { select: { id: true, name: true, unitPrice: true, quantity: true, total: true } },
          _count: { select: { OrderMessage: { where: { senderRole: 'CUSTOMER', channel: 'SHOP', readAt: null } } } },
          productSubtotal: true,
          pickupCodeEncrypted: true,
          pinAttempts: true,
          printSubtotal: true,
          commission: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
    return { data: orders.map((order) => serializeOrder(order, 'shop')) };
  }

  /** Where the assigned rider is, so staff know when to have the order at the counter. */
  @Get('orders/:id/tracking')
  async orderTracking(@Req() req: { user: { id: string } }, @Param('id', new ParseUUIDPipe()) id: string) {
    const shop = await this.shopForOwner(req.user.id);
    const tracking = await loadTracking(this.prisma, { id, shopId: shop.id });
    if (!tracking) throw new BadRequestException('Order was not found for this shop');
    return { data: tracking };
  }

  @Post('orders/:id/pickup-code')
  async reissuePickupCode(@Req() req: { user: { id: string } }, @Param('id', new ParseUUIDPipe()) id: string) {
    const shop = await this.operatingShopFor(req.user.id);
    const reissuable = ['PRINTING', 'READY_FOR_PICKUP', 'RIDER_ASSIGNED'] as const;
    const { pickupCode, fields } = issueHandoverCodes();
    const updated = await this.prisma.order.updateMany({
      where: { id, shopId: shop.id, status: { in: [...reissuable] } },
      data: { pickupCodeHash: fields.pickupCodeHash, pickupCodeEncrypted: fields.pickupCodeEncrypted, pinAttempts: 0 },
    });
    if (updated.count !== 1) {
      throw new ConflictException('A pickup code can only be issued while the order is waiting for rider collection');
    }
    return { data: { pickupCode } };
  }
  @Get('orders/:orderId/documents/:documentId/preview-url')
  async orderDocumentPreviewUrl(
    @Req() req: { user: { id: string } },
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
  ) {
    const shop = await this.operatingShopFor(req.user.id);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, shopId: shop.id },
      include: { OrderItem: { where: { documentId }, include: { Document: true } } },
    });
    const document = order?.OrderItem[0]?.Document;
    if (!document) throw new BadRequestException('Document was not found for this shop order');
    return { data: { previewUrl: await this.storage.createPreviewUrl(document.objectKey, document.name) } };
  }
  @Post('orders/:id/transition')
  async transition(@Req() req: { user: { id: string } }, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: OrderTransitionDto) {
    const shop = await this.operatingShopFor(req.user.id);
    const order = await this.prisma.order.findFirst({ where: { id, shopId: shop.id } });
    if (!order) throw new BadRequestException('Order was not found for this shop');
    if ((body.status === 'REJECTED' || body.status === 'CANCELLED') && !body.reason?.trim()) {
      throw new BadRequestException(`A reason is required when ${body.status === 'REJECTED' ? 'declining' : 'cancelling'} an order`);
    }
    // A shop can still cancel accepted work it cannot finish (for example a printer fault)
    // until a rider has been assigned.
    const transitions: Record<string, string[]> = {
      PENDING_ACCEPTANCE: ['ACCEPTED', 'REJECTED'],
      ACCEPTED: ['PRINTING', 'CANCELLED'],
      PRINTING: ['READY_FOR_PICKUP', 'CANCELLED'],
      READY_FOR_PICKUP: ['CANCELLED'],
    };
    if (!transitions[order.status]?.includes(body.status)) {
      throw new BadRequestException(`An order in ${order.status} cannot transition to ${body.status}`);
    }
    const notifiedRiders = await this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.order.updateMany({
        where: { id, shopId: shop.id, status: order.status },
        data: { status: body.status },
      });
      if (!updated.count) throw new BadRequestException('The order changed before this update; reload and try again');
      await transaction.orderStatusHistory.create({
        data: { id: randomUUID(), orderId: id, status: body.status, actorId: req.user.id, reason: body.reason?.trim() },
      });
      if (body.status === 'REJECTED' || body.status === 'CANCELLED') await voidPendingPayment(transaction, id);
      if (body.status === 'CANCELLED') {
        await transaction.deliveryOffer.updateMany({
          where: { orderId: id, status: 'PENDING' },
          data: { status: 'EXPIRED', updatedAt: new Date() },
        });
      }
      await notifyCustomerOfStatus(transaction, order, body.status, body.reason);
      if (body.status === 'READY_FOR_PICKUP') {
        return this.notifyNearbyRiders(transaction, order, shop);
      }
      return 0;
    });
    const updatedOrder = await this.prisma.order.findUniqueOrThrow({ where: { id }, include: { OrderStatusHistory: { orderBy: { createdAt: 'desc' } } } });
    return {
      data: serializeOrder(updatedOrder, 'shop'),
      notifiedRiders,
    };
  }

  @Post('orders/:id/dispatch')
  async redispatch(@Req() req: { user: { id: string } }, @Param('id', new ParseUUIDPipe()) id: string) {
    const shop = await this.operatingShopFor(req.user.id);
    const order = await this.prisma.order.findFirst({
      where: { id, shopId: shop.id, status: 'READY_FOR_PICKUP' },
      select: { id: true, reference: true, deliveryFee: true },
    });
    if (!order) throw new BadRequestException('Only a ready order without an assigned rider can be dispatched');
    const pendingOffers = await this.prisma.deliveryOffer.count({
      where: { orderId: order.id, status: 'PENDING' },
    });
    if (pendingOffers) throw new ConflictException('Riders have already been notified for this order');
    const notifiedRiders = await this.prisma.$transaction((transaction) =>
      this.notifyNearbyRiders(transaction, order, shop),
    );
    return { data: { notifiedRiders } };
  }

  @Get('earnings')
  async earnings(@Req() req: { user: { id: string } }) {
    const shop = await this.shopForOwner(req.user.id);
    const settlements = await this.prisma.settlement.findMany({ where: { shopId: shop.id, kind: 'PAYOUT' }, orderBy: { createdAt: 'desc' }, take: 200 });
    const earned = settlements.reduce((sum, item) => sum + Number(item.amount), 0);
    return { data: { earned, pending: settlements.filter((item) => item.status === 'PENDING').reduce((sum, item) => sum + Number(item.amount), 0), settlements } };
  }
}
