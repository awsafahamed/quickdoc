import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { loadRules, ruleSnapshot, validateRule } from '../common/platform-rules';
import { offerToNearbyRiders } from '../orders/dispatch';
import { notifyUsers } from '../orders/order-lifecycle';
import { PrismaService } from '../prisma/prisma.service';

const ROLES = ['CUSTOMER', 'SHOP_OWNER', 'RIDER', 'AGENT', 'ADMIN'] as const;
type RoleName = (typeof ROLES)[number];
const ATTESTATION_STATUSES = ['PICKUP_SCHEDULED', 'COLLECTED', 'AGENT_RECEIVED', 'PROCESSING', 'ATTESTED', 'RETURN_READY', 'COMPLETED', 'CANCELLED'] as const;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class ListQueryDto {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 50;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn([...ROLES, 'GUEST']) role?: RoleName | 'GUEST';
  @IsOptional() @IsString() @MaxLength(40) status?: string;
}

class CreateUserDto {
  @Transform(trim) @IsString() @Length(2, 120) name!: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(8) @MaxLength(128) password!: string;
  @IsOptional() @Transform(trim) @IsString() @Matches(/^\+?[0-9 ()-]{7,20}$/) phone?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsIn(ROLES, { each: true }) roles!: RoleName[];
}

class UpdateUserDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @Transform(trim) @IsString() @Matches(/^(\+?[0-9 ()-]{7,20})?$/) phone?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsIn(ROLES, { each: true }) roles?: RoleName[];
}

class PasswordDto {
  @IsString() @MinLength(8) @MaxLength(128) password!: string;
}

class ShopEditDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(5, 500) address?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(7, 20) phone?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude?: number;
  @IsOptional() @IsBoolean() isOpen?: boolean;
}

class ShopPriceRowDto {
  @IsIn(['A4', 'A3', 'A5']) paperSize!: string;
  @IsBoolean() colour!: boolean;
  @IsBoolean() duplex!: boolean;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000) pricePerSide!: number;
}

class ShopPricesDto {
  @IsArray() @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => ShopPriceRowDto) prices!: ShopPriceRowDto[];
}

class RiderEditDto {
  @IsOptional() @Transform(trim) @IsString() @Matches(/^\+[1-9][0-9]{6,14}$/) phone?: string;
  @IsOptional() @IsIn(['BICYCLE', 'BIKE', 'TUK', 'CAR']) vehicleType?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) registration?: string;
}

class AgentEditDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 120) businessName?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(5, 500) address?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(7, 20) phone?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude?: number;
  @IsOptional() @IsBoolean() isOpen?: boolean;
}

class ReasonDto {
  @Transform(trim) @IsString() @Length(3, 500) reason!: string;
}

class PaymentStatusDto {
  @IsIn(['PENDING', 'PAID', 'FAILED', 'REFUNDED']) status!: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  @Transform(trim) @IsString() @Length(3, 500) reason!: string;
}

class AttestationStatusDto {
  @IsIn(ATTESTATION_STATUSES) status!: (typeof ATTESTATION_STATUSES)[number];
  @Transform(trim) @IsString() @Length(3, 500) reason!: string;
}

class RuleDto {
  @Type(() => Number) @IsNumber() value!: number;
}

class PlanDto {
  @Transform(trim) @IsString() @Length(2, 80) name!: string;
  @IsIn(['COMMISSION', 'SUBSCRIPTION']) kind!: 'COMMISSION' | 'SUBSCRIPTION';
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000000) monthlyFee!: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(0.9) commissionRate!: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class ShopPlanDto {
  @IsOptional() @IsString() planId?: string | null;
}

class BroadcastDto {
  @IsIn(['ALL', ...ROLES]) audience!: 'ALL' | RoleName;
  @Transform(trim) @IsString() @Length(3, 120) title!: string;
  @Transform(trim) @IsString() @Length(3, 1000) body!: string;
}

type AuthenticatedRequest = { user: { id: string; roles: string[] } };

const page = (query: ListQueryDto) => ({ skip: (query.page - 1) * query.pageSize, take: query.pageSize });
const paged = <T>(data: T[], total: number, query: ListQueryDto) => ({
  data,
  pagination: { page: query.page, pageSize: query.pageSize, total, pageCount: Math.ceil(total / query.pageSize) },
});
const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });

/**
 * Full platform management for administrators: people and partners, orders and bookings,
 * money, business rules, reviews and announcements. Every change is written to the audit log.
 */
@Controller('admin')
@UseGuards(AuthGuard('jwt'))
export class AdminManageController {
  constructor(private readonly prisma: PrismaService) {}

  private assertAdmin(request: AuthenticatedRequest) {
    if (!request.user.roles.includes('ADMIN')) throw new ForbiddenException('Administrator access is required');
  }

  private audit(tx: Prisma.TransactionClient, request: AuthenticatedRequest, action: string, entityId?: string) {
    return tx.auditLog.create({ data: { id: randomUUID(), actorId: request.user.id, action, entityId: entityId ?? null } });
  }

  // ───────────────────────── Dashboard ─────────────────────────

  @Get('dashboard')
  async dashboard(@Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const monthStart = new Date(since.getFullYear(), since.getMonth(), 1);
    const [byStatus, today, month, revenue, jobs, openTickets, pendingServices] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.order.count({ where: { createdAt: { gte: since } } }),
      this.prisma.order.aggregate({ where: { createdAt: { gte: monthStart }, status: { notIn: ['CANCELLED', 'REJECTED'] } }, _sum: { total: true, commission: true }, _count: { _all: true } }),
      this.prisma.order.aggregate({ where: { status: 'COMPLETED' }, _sum: { total: true, commission: true } }),
      this.prisma.attestationJob.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER'] } } }).catch(() => 0),
      Promise.all([
        this.prisma.shopService.count({ where: { isCustom: true, reviewStatus: 'PENDING' } }),
        this.prisma.agentService.count({ where: { isCustom: true, reviewStatus: 'PENDING' } }),
      ]).then(([shops, agents]) => shops + agents),
    ]);
    return {
      data: {
        ordersByStatus: Object.fromEntries(byStatus.map((row) => [row.status, row._count._all])),
        attestationByStatus: Object.fromEntries(jobs.map((row) => [row.status, row._count._all])),
        ordersToday: today,
        monthOrders: month._count._all,
        monthValue: Number(month._sum.total ?? 0),
        monthCommission: Number(month._sum.commission ?? 0),
        completedValue: Number(revenue._sum.total ?? 0),
        completedCommission: Number(revenue._sum.commission ?? 0),
        openTickets,
        pendingServices,
      },
    };
  }

  // ───────────────────────── People ─────────────────────────

  @Get('people')
  async people(@Query() query: ListQueryDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      ...(search ? { OR: [{ name: contains(search) }, { email: contains(search) }, { CustomerProfile: { phone: contains(search) } }] } : {}),
      ...(query.role === 'GUEST' ? { isGuest: true } : query.role ? { UserRole: { some: { role: query.role } } } : {}),
      ...(query.status === 'SUSPENDED' ? { suspended: true } : query.status === 'ACTIVE' ? { suspended: false } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true, name: true, email: true, suspended: true, isGuest: true, emailVerified: true, createdAt: true,
          UserRole: { select: { role: true } },
          CustomerProfile: { select: { phone: true } },
          RiderProfile: { select: { phone: true, status: true } },
          agentProfile: { select: { id: true, businessName: true, status: true } },
          shop: { select: { id: true, name: true, status: true } },
          _count: { select: { orders: true } },
        },
        orderBy: { createdAt: 'desc' },
        ...page(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return paged(data, total, query);
  }

  @Post('people')
  async createUser(@Body() dto: CreateUserDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    if (await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } })) {
      throw new ConflictException('An account with this email already exists. Edit it to add roles instead.');
    }
    const roles = [...new Set(dto.roles)];
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: dto.name,
          email: dto.email,
          passwordHash,
          emailVerified: true,
          UserRole: { create: roles.map((role) => ({ role })) },
          ...(roles.includes('CUSTOMER') || dto.phone ? { CustomerProfile: { create: { phone: dto.phone ?? null } } } : {}),
        },
        select: { id: true, name: true, email: true },
      });
      await this.audit(tx, request, `USER_CREATED_${roles.join('_')}`, created.id);
      return created;
    });
    return { data: user };
  }

  @Get('people/:id')
  async person(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true, name: true, email: true, suspended: true, isGuest: true, emailVerified: true, createdAt: true, updatedAt: true,
        UserRole: { select: { role: true } },
        CustomerProfile: { select: { phone: true } },
        RiderProfile: { select: { phone: true, vehicleType: true, registration: true, status: true } },
        agentProfile: { select: { id: true, businessName: true, status: true } },
        shop: { select: { id: true, name: true, status: true } },
        Address: { select: { id: true, label: true, line: true } },
        _count: { select: { orders: true, Document: true, SupportTickets: true, Review: true } },
      },
    });
    if (!user) throw new NotFoundException('User was not found');
    const recentOrders = await this.prisma.order.findMany({
      where: { customerId: id },
      select: { id: true, reference: true, status: true, total: true, currency: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return { data: { ...user, recentOrders } };
  }

  @Patch('people/:id')
  async updateUser(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateUserDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, email: true, UserRole: { select: { role: true } } } });
    if (!user) throw new NotFoundException('User was not found');
    if (dto.roles && id === request.user.id && !dto.roles.includes('ADMIN')) {
      throw new ForbiddenException('You cannot remove administrator access from your own account');
    }
    if (dto.email && dto.email !== user.email && await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } })) {
      throw new ConflictException('Another account already uses this email');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.update({
        where: { id },
        data: { ...(dto.name ? { name: dto.name } : {}), ...(dto.email ? { email: dto.email } : {}) },
        select: { id: true, name: true, email: true },
      });
      if (dto.phone !== undefined) {
        await tx.customerProfile.upsert({ where: { userId: id }, create: { userId: id, phone: dto.phone || null }, update: { phone: dto.phone || null } });
      }
      if (dto.roles) {
        const next = [...new Set(dto.roles)];
        await tx.userRole.deleteMany({ where: { userId: id, role: { notIn: next } } });
        const current = new Set(user.UserRole.map((row) => row.role));
        for (const role of next.filter((item) => !current.has(item))) await tx.userRole.create({ data: { userId: id, role } });
        // Role changes take effect at the next sign-in; end current sessions so they apply now.
        await tx.refreshSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit(tx, request, 'USER_UPDATED', id);
      return result;
    });
    return { data: updated };
  }

  @Post('people/:id/password')
  async setPassword(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PasswordDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const passwordHash = await bcrypt.hash(dto.password, 12);
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({ where: { id }, data: { passwordHash } });
      if (changed.count !== 1) throw new NotFoundException('User was not found');
      await tx.refreshSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit(tx, request, 'USER_PASSWORD_SET', id);
    });
    return { data: { id, passwordChanged: true } };
  }

  /** Deletes an account that has no business history; anything with history should be suspended. */
  @Delete('people/:id')
  async deleteUser(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    if (id === request.user.id) throw new ForbiddenException('You cannot delete your own account');
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, _count: { select: { orders: true, shop: true, Review: true, SupportTickets: true, SupportMessages: true, Document: true } }, RiderProfile: { select: { _count: { select: { DeliveryAssignment: true, Settlement: true } } } }, agentProfile: { select: { _count: { select: { jobs: true } } } } },
    });
    if (!user) throw new NotFoundException('User was not found');
    const jobs = await this.prisma.attestationJob.count({ where: { customerId: id } });
    const history = user._count.orders + user._count.shop + user._count.Review + user._count.SupportTickets + user._count.SupportMessages + jobs
      + (user.RiderProfile?._count.DeliveryAssignment ?? 0) + (user.RiderProfile?._count.Settlement ?? 0) + (user.agentProfile?._count.jobs ?? 0);
    if (history > 0) throw new ConflictException('This account has orders, bookings or other history. Suspend it instead so records stay intact.');
    if (user._count.Document) throw new ConflictException('This account still has uploaded documents. Suspend it instead; documents expire automatically.');
    await this.prisma.$transaction(async (tx) => {
      await tx.notification.deleteMany({ where: { userId: id } });
      await tx.address.deleteMany({ where: { userId: id } });
      await tx.refreshSession.deleteMany({ where: { userId: id } });
      await tx.actionToken.deleteMany({ where: { userId: id } });
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.customerProfile.deleteMany({ where: { userId: id } });
      await tx.riderAvailability.deleteMany({ where: { riderId: id } });
      await tx.deliveryOffer.deleteMany({ where: { riderId: id } });
      await tx.riderProfile.deleteMany({ where: { userId: id } });
      await tx.agentService.deleteMany({ where: { agent: { userId: id } } });
      await tx.agentProfile.deleteMany({ where: { userId: id } });
      await tx.shopStaff.deleteMany({ where: { userId: id } });
      await tx.auditLog.updateMany({ where: { actorId: id }, data: { actorId: null } });
      await tx.user.delete({ where: { id } });
      await this.audit(tx, request, 'USER_DELETED', id);
    });
    return { data: { id, deleted: true } };
  }

  // ───────────────────────── Partners ─────────────────────────

  @Get('shops/:id')
  async shop(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const shop = await this.prisma.shop.findUnique({
      where: { id },
      include: {
        owner: { select: { id: true, name: true, email: true } },
        plan: true,
        ShopPrice: { orderBy: [{ paperSize: 'asc' }, { colour: 'asc' }, { duplex: 'asc' }] },
        services: { orderBy: { code: 'asc' } },
        _count: { select: { Order: true, Review: true, catalogDocuments: true } },
      },
    });
    if (!shop) throw new NotFoundException('Shop was not found');
    const rating = await this.prisma.review.aggregate({ where: { shopId: id }, _avg: { shopRating: true } });
    return {
      data: {
        ...shop,
        latitude: Number(shop.latitude),
        longitude: Number(shop.longitude),
        rating: rating._avg.shopRating,
        plan: shop.plan ? this.plan(shop.plan) : null,
        ShopPrice: shop.ShopPrice.map((price) => ({ ...price, pricePerSide: Number(price.pricePerSide) })),
        services: shop.services.map((service) => ({ ...service, price: Number(service.price) })),
      },
    };
  }

  @Patch('shops/:id')
  async editShop(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ShopEditDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const shop = await tx.shop.update({ where: { id }, data: dto, select: { id: true, name: true, address: true, phone: true, isOpen: true, status: true } });
        await this.audit(tx, request, 'SHOP_UPDATED', id);
        return shop;
      }),
    };
  }

  /** Replaces the shop's per-side print prices. */
  @Put('shops/:id/prices')
  async shopPrices(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ShopPricesDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const keys = new Set(dto.prices.map((row) => `${row.paperSize}:${row.colour}:${row.duplex}`));
    if (keys.size !== dto.prices.length) throw new BadRequestException('Each paper size, colour and sides combination can appear only once');
    return {
      data: await this.prisma.$transaction(async (tx) => {
        if (!await tx.shop.findUnique({ where: { id }, select: { id: true } })) throw new NotFoundException('Shop was not found');
        await tx.shopPrice.deleteMany({ where: { shopId: id } });
        if (dto.prices.length) {
          await tx.shopPrice.createMany({ data: dto.prices.map((row) => ({ id: randomUUID(), shopId: id, ...row, updatedAt: new Date() })) });
        }
        await this.audit(tx, request, 'SHOP_PRICES_UPDATED', id);
        const rows = await tx.shopPrice.findMany({ where: { shopId: id } });
        return rows.map((row) => ({ ...row, pricePerSide: Number(row.pricePerSide) }));
      }),
    };
  }

  @Delete('shops/:id')
  async deleteShop(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const shop = await this.prisma.shop.findUnique({ where: { id }, select: { _count: { select: { Order: true, Review: true, Settlement: true } } } });
    if (!shop) throw new NotFoundException('Shop was not found');
    if (shop._count.Order || shop._count.Review || shop._count.Settlement) {
      throw new ConflictException('This shop has orders or payouts. Suspend it instead so records stay intact.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.shopCatalogDocument.deleteMany({ where: { shopId: id } });
      await tx.shopCatalogFolder.deleteMany({ where: { shopId: id } });
      await tx.shopInventoryItem.deleteMany({ where: { shopId: id } });
      await tx.shopOpeningHour.deleteMany({ where: { shopId: id } });
      await tx.shopService.deleteMany({ where: { shopId: id } });
      await tx.shopStaff.deleteMany({ where: { shopId: id } });
      await tx.shop.delete({ where: { id } });
      await this.audit(tx, request, 'SHOP_DELETED', id);
    });
    return { data: { id, deleted: true } };
  }

  @Patch('riders/:id')
  async editRider(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RiderEditDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const rider = await tx.riderProfile.update({ where: { userId: id }, data: { ...dto, updatedAt: new Date() }, select: { userId: true, phone: true, vehicleType: true, registration: true } });
        await this.audit(tx, request, 'RIDER_UPDATED', id);
        return rider;
      }),
    };
  }

  @Patch('agents/:id')
  async editAgent(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AgentEditDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const agent = await tx.agentProfile.update({ where: { id }, data: dto, select: { id: true, businessName: true, address: true, phone: true, isOpen: true } });
        await this.audit(tx, request, 'AGENT_UPDATED', id);
        return agent;
      }),
    };
  }

  // ───────────────────────── Orders ─────────────────────────

  @Get('orders/:id')
  async order(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, email: true, CustomerProfile: { select: { phone: true } } } },
        Shop: { select: { id: true, name: true, phone: true, address: true } },
        OrderItem: { include: { Document: { select: { name: true, pageCount: true } } } },
        OrderStatusHistory: { orderBy: { createdAt: 'asc' } },
        Payment: true,
        Review: true,
        Settlement: true,
        DeliveryAssignment: { include: { RiderProfile: { select: { phone: true, User: { select: { id: true, name: true, email: true } } } } } },
      },
    });
    if (!order) throw new NotFoundException('Order was not found');
    return { data: order };
  }

  /** Takes the order away from its rider before pickup and offers it to nearby riders again. */
  @Post('orders/:id/unassign')
  async unassign(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ReasonDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const order = await this.prisma.order.findUnique({ where: { id }, include: { Shop: true, DeliveryAssignment: true } });
    if (!order?.DeliveryAssignment) throw new NotFoundException('This order has no rider assigned');
    if (order.status !== 'RIDER_ASSIGNED') throw new ConflictException('Only an order that has not been picked up can be reassigned');
    const offered = await this.prisma.$transaction(async (tx) => {
      const reopened = await tx.order.updateMany({ where: { id, status: 'RIDER_ASSIGNED' }, data: { status: 'READY_FOR_PICKUP', pinAttempts: 0 } });
      if (reopened.count !== 1) throw new ConflictException('This order changed; refresh and try again');
      const assignment = order.DeliveryAssignment!;
      await tx.deliveryLocation.deleteMany({ where: { assignmentId: assignment.id } });
      await tx.deliveryStatusHistory.deleteMany({ where: { assignmentId: assignment.id } });
      await tx.deliveryAssignment.delete({ where: { id: assignment.id } });
      await tx.deliveryOffer.updateMany({ where: { orderId: id, riderId: assignment.riderId }, data: { status: 'RELEASED', updatedAt: new Date() } });
      await tx.orderStatusHistory.create({ data: { id: randomUUID(), orderId: id, status: 'READY_FOR_PICKUP', actorId: request.user.id, reason: `Rider removed by QuickDoc: ${dto.reason}` } });
      await notifyUsers(tx, [assignment.riderId], 'Delivery reassigned', `QuickDoc reassigned order ${order.reference}: ${dto.reason}`);
      const count = await offerToNearbyRiders(tx, order, order.Shop);
      await this.audit(tx, request, 'ORDER_RIDER_REMOVED', id);
      return count;
    });
    return { data: { id, status: 'READY_FOR_PICKUP', ridersNotified: offered } };
  }

  @Patch('payments/:id')
  async paymentStatus(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PaymentStatusDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const payment = await tx.payment.update({ where: { id }, data: { status: dto.status, updatedAt: new Date() }, include: { Order: { select: { id: true, reference: true, customerId: true } } } });
        await tx.orderStatusHistory.create({ data: { id: randomUUID(), orderId: payment.Order.id, status: (await tx.order.findUniqueOrThrow({ where: { id: payment.Order.id }, select: { status: true } })).status, actorId: request.user.id, reason: `Payment marked ${dto.status.toLowerCase()} by QuickDoc: ${dto.reason}` } });
        if (dto.status === 'REFUNDED') await notifyUsers(tx, [payment.Order.customerId], 'Refund recorded', `QuickDoc recorded a refund for order ${payment.Order.reference}.`);
        await this.audit(tx, request, `PAYMENT_${dto.status}`, id);
        return { ...payment, amount: Number(payment.amount) };
      }),
    };
  }

  // ───────────────────────── Attestation ─────────────────────────

  @Get('attestation-jobs')
  async attestationJobs(@Query() query: ListQueryDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const search = query.search?.trim();
    const where: Prisma.AttestationJobWhereInput = {
      ...(search ? { OR: [{ reference: contains(search) }, { serviceName: contains(search) }, { agent: { businessName: contains(search) } }] } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [jobs, total] = await Promise.all([
      this.prisma.attestationJob.findMany({
        where,
        include: { agent: { select: { id: true, businessName: true } }, custodyEvents: { orderBy: { createdAt: 'desc' }, take: 1 } },
        orderBy: { createdAt: 'desc' },
        ...page(query),
      }),
      this.prisma.attestationJob.count({ where }),
    ]);
    const customers = await this.prisma.user.findMany({ where: { id: { in: jobs.map((job) => job.customerId) } }, select: { id: true, name: true, email: true } });
    const byId = new Map(customers.map((customer) => [customer.id, customer]));
    return paged(jobs.map((job) => ({ ...job, quotedTotal: Number(job.quotedTotal ?? 0), customer: byId.get(job.customerId) ?? null })), total, query);
  }

  @Patch('attestation-jobs/:id/status')
  async attestationStatus(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AttestationStatusDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const job = await tx.attestationJob.update({
          where: { id },
          data: {
            status: dto.status,
            ...(dto.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
            ...(dto.status === 'CANCELLED' ? { cancelledAt: new Date() } : {}),
          },
          include: { agent: { select: { userId: true } } },
        });
        await tx.custodyEvent.create({ data: { jobId: id, eventType: `ADMIN_${dto.status}`, actorId: request.user.id, note: dto.reason } });
        await notifyUsers(tx, [job.customerId, job.agent.userId], 'Booking updated', `QuickDoc changed booking ${job.reference} to ${dto.status.toLowerCase().replaceAll('_', ' ')}: ${dto.reason}`);
        await this.audit(tx, request, `ATTESTATION_STATUS_${dto.status}`, id);
        return { id: job.id, reference: job.reference, status: job.status };
      }),
    };
  }

  // ───────────────────────── Catalogue ─────────────────────────

  @Delete('catalog/services/:code')
  async deleteCatalogService(@Param('code') code: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const inUse = await this.prisma.agentService.count({ where: { code } }) + await this.prisma.attestationJob.count({ where: { serviceCode: code } });
    if (inUse) throw new ConflictException('Agents offer this service or bookings use it. Turn it off instead.');
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.platformCatalogService.deleteMany({ where: { code } });
      if (!removed.count) throw new NotFoundException('Service was not found');
      await this.audit(tx, request, 'PLATFORM_CATALOG_SERVICE_DELETED', code);
    });
    return { data: { code, deleted: true } };
  }

  // ───────────────────────── Business rules ─────────────────────────

  @Get('rules')
  rules(@Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    return { data: ruleSnapshot() };
  }

  @Patch('rules/:key')
  async setRule(@Param('key') key: string, @Body() dto: RuleDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const problem = validateRule(key, dto.value);
    if (problem) throw new BadRequestException(problem);
    await this.prisma.$transaction(async (tx) => {
      await tx.adminSetting.upsert({
        where: { key: `rules.${key}` },
        create: { key: `rules.${key}`, value: dto.value, updatedAt: new Date() },
        update: { value: dto.value, updatedAt: new Date() },
      });
      await this.audit(tx, request, 'BUSINESS_RULE_UPDATED', key);
    });
    await loadRules(this.prisma);
    return { data: ruleSnapshot().find((item) => item.key === key) };
  }

  @Delete('rules/:key')
  async resetRule(@Param('key') key: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    await this.prisma.$transaction(async (tx) => {
      await tx.adminSetting.deleteMany({ where: { key: `rules.${key}` } });
      await this.audit(tx, request, 'BUSINESS_RULE_RESET', key);
    });
    await loadRules(this.prisma);
    return { data: ruleSnapshot().find((item) => item.key === key) };
  }

  // ───────────────────────── Plans & fees ─────────────────────────

  private plan<T extends { monthlyFee: unknown; commissionRate: unknown }>(plan: T) {
    return { ...plan, monthlyFee: Number(plan.monthlyFee), commissionRate: Number(plan.commissionRate) };
  }

  @Get('plans')
  async plans(@Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const plans = await this.prisma.subscriptionPlan.findMany({ include: { _count: { select: { shops: true } } }, orderBy: [{ active: 'desc' }, { monthlyFee: 'asc' }] });
    const unassigned = await this.prisma.shop.count({ where: { planId: null } });
    return { data: { plans: plans.map((plan) => this.plan(plan)), shopsOnDefault: unassigned, defaultCommissionRate: ruleSnapshot().find((rule) => rule.key === 'SHOP_COMMISSION_RATE')?.value } };
  }

  @Post('plans')
  async createPlan(@Body() dto: PlanDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    if (dto.kind === 'COMMISSION' && dto.monthlyFee > 0) throw new BadRequestException('Commission plans have no monthly fee');
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const plan = await tx.subscriptionPlan.create({ data: { id: randomUUID(), name: dto.name, kind: dto.kind, monthlyFee: dto.monthlyFee, commissionRate: dto.commissionRate, description: dto.description || null, active: dto.active ?? true } });
        await this.audit(tx, request, 'PLAN_CREATED', plan.id);
        return this.plan(plan);
      }),
    };
  }

  @Patch('plans/:id')
  async updatePlan(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PlanDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    if (dto.kind === 'COMMISSION' && dto.monthlyFee > 0) throw new BadRequestException('Commission plans have no monthly fee');
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const plan = await tx.subscriptionPlan.update({ where: { id }, data: { name: dto.name, kind: dto.kind, monthlyFee: dto.monthlyFee, commissionRate: dto.commissionRate, description: dto.description || null, ...(dto.active === undefined ? {} : { active: dto.active }) } });
        await this.audit(tx, request, 'PLAN_UPDATED', id);
        return this.plan(plan);
      }),
    };
  }

  /** Plans used by shops are switched off instead of deleted; those shops move to the default commission. */
  @Delete('plans/:id')
  async deletePlan(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id }, include: { _count: { select: { shops: true } } } });
    if (!plan) throw new NotFoundException('Plan was not found');
    await this.prisma.$transaction(async (tx) => {
      if (plan._count.shops) {
        await tx.shop.updateMany({ where: { planId: id }, data: { planId: null } });
      }
      await tx.subscriptionPlan.delete({ where: { id } });
      await this.audit(tx, request, 'PLAN_DELETED', id);
    });
    return { data: { id, deleted: true, shopsMovedToDefault: plan._count.shops } };
  }

  @Patch('shops/:id/plan')
  async setShopPlan(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ShopPlanDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const planId = dto.planId || null;
    if (planId && !await this.prisma.subscriptionPlan.findFirst({ where: { id: planId, active: true }, select: { id: true } })) throw new BadRequestException('Choose an active plan');
    return {
      data: await this.prisma.$transaction(async (tx) => {
        const shop = await tx.shop.update({ where: { id }, data: { planId }, include: { plan: true } });
        await this.audit(tx, request, 'SHOP_PLAN_CHANGED', id);
        await notifyUsers(tx, [shop.ownerId], 'Your QuickDoc plan changed', shop.plan
          ? `${shop.name} is now on the ${shop.plan.name} plan: ${shop.plan.kind === 'SUBSCRIPTION' ? `LKR ${Number(shop.plan.monthlyFee).toFixed(2)} a month and ` : ''}${(Number(shop.plan.commissionRate) * 100).toFixed(1)}% commission on new orders.`
          : `${shop.name} is now on the standard commission for new orders.`);
        return { id: shop.id, planId: shop.planId, plan: shop.plan ? this.plan(shop.plan) : null };
      }),
    };
  }

  // ───────────────────────── Reviews & announcements ─────────────────────────

  @Get('reviews')
  async reviews(@Query() query: ListQueryDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const search = query.search?.trim();
    const where: Prisma.ReviewWhereInput = search ? { OR: [{ comment: contains(search) }, { Shop: { name: contains(search) } }, { User: { name: contains(search) } }] } : {};
    const [data, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        include: { Shop: { select: { name: true } }, User: { select: { name: true, email: true } }, Order: { select: { reference: true } } },
        orderBy: { createdAt: 'desc' },
        ...page(query),
      }),
      this.prisma.review.count({ where }),
    ]);
    return paged(data, total, query);
  }

  @Delete('reviews/:id')
  async deleteReview(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.review.deleteMany({ where: { id } });
      if (!removed.count) throw new NotFoundException('Review was not found');
      await this.audit(tx, request, 'REVIEW_DELETED', id);
    });
    return { data: { id, deleted: true } };
  }

  /** Sends an in-app notification to everyone, or everyone with one role. */
  @Post('announcements')
  async announce(@Body() dto: BroadcastDto, @Req() request: AuthenticatedRequest) {
    this.assertAdmin(request);
    const users = await this.prisma.user.findMany({
      where: { suspended: false, isGuest: false, ...(dto.audience === 'ALL' ? {} : { UserRole: { some: { role: dto.audience } } }) },
      select: { id: true },
    });
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (let index = 0; index < users.length; index += 1000) {
        await tx.notification.createMany({ data: users.slice(index, index + 1000).map((user) => ({ id: randomUUID(), userId: user.id, title: dto.title, body: dto.body, bulk: true, createdAt: now })) });
      }
      await this.audit(tx, request, `ANNOUNCEMENT_${dto.audience}`, `${users.length} recipients`);
    });
    const phones = users.length ? (await this.prisma.deviceToken.findMany({ where: { userId: { in: users.map((user) => user.id) } }, select: { userId: true }, distinct: ['userId'] })).length : 0;
    return { data: { recipients: users.length, phones } };
  }
}
