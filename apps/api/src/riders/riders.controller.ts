import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { detectShopLogoType } from '../shops/shop-logo';
import { AuthGuard } from '@nestjs/passport';
import { Transform, Type } from 'class-transformer';
import {
  ValidateIf,
  IsIn,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { randomUUID } from 'node:crypto';
import { handoverCodeMatches, MAX_HANDOVER_ATTEMPTS } from '../orders/handover-codes';
import { markCashCollected, notifyUsers } from '../orders/order-lifecycle';
import { offerToNearbyRiders, offerWaitingOrders } from '../orders/dispatch';
import { MIN_PING_INTERVAL_MS, TRACKABLE_STATUSES } from '../orders/tracking';
import { Throttle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { calculateDeliveryFare } from './delivery-pricing';

class DeliveryFareDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(200)
  distanceKm!: number;

  @IsIn(['FLASH_BICYCLE', 'FLASH_BIKE', 'FLASH_TUK', 'FLASH_CAR'])
  tier!: 'FLASH_BICYCLE' | 'FLASH_BIKE' | 'FLASH_TUK' | 'FLASH_CAR';

  @IsIn(['NORMAL', 'RUSH', 'WEEKEND', 'WEATHER', 'LOW_AVAILABILITY'])
  demand!: 'NORMAL' | 'RUSH' | 'WEEKEND' | 'WEATHER' | 'LOW_AVAILABILITY';
}

class RiderProfileDto {
  @IsString()
  @Matches(/^\+94[0-9]{9}$/)
  phone!: string;

  @IsIn(['BICYCLE', 'BIKE', 'TUK', 'CAR'])
  vehicleType!: 'BICYCLE' | 'BIKE' | 'TUK' | 'CAR';

  /** Vehicle number plate. Required unless the vehicle is a bicycle. */
  @ValidateIf((dto: RiderProfileDto) => dto.vehicleType !== 'BICYCLE')
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Length(2, 40, { message: 'Enter the vehicle number' })
  registration?: string;

  /** Driving licence number. Required unless the vehicle is a bicycle. */
  @ValidateIf((dto: RiderProfileDto) => dto.vehicleType !== 'BICYCLE')
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Length(5, 40, { message: 'Enter your driving licence number' })
  licenseNumber?: string;
}

class AvailabilityDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsBoolean()
  online!: boolean;
}

class RejectAssignmentDto {
  @IsOptional()
  @IsString()
  @Length(1, 500)
  reason?: string;
}

class AssignmentStatusDto {
  @IsIn(['ARRIVED_PICKUP', 'PICKED_UP', 'ARRIVED_DROPOFF', 'DELIVERED', 'FAILED'])
  status!: 'ARRIVED_PICKUP' | 'PICKED_UP' | 'ARRIVED_DROPOFF' | 'DELIVERED' | 'FAILED';

  @IsOptional()
  @IsString()
  @Length(1, 500)
  reason?: string;

  @IsOptional()
  @Matches(/^[A-Fa-f0-9]{6}$/)
  handoverCode?: string;
}

class LocationDto {
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100000)
  accuracy?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(360)
  heading?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  speed?: number;
}

/** Public, versioned path of a rider's picture (relative to the API base), or null. */
export function riderPhotoPath(rider: { userId: string; photoUpdatedAt?: Date | null }): string | null {
  return rider.photoUpdatedAt ? `/riders/${rider.userId}/photo?v=${rider.photoUpdatedAt.getTime()}` : null;
}

type AuthenticatedRequest = { user: { id: string; roles: string[] } };

const statusTransitions = {
  ARRIVED_PICKUP: { from: ['RIDER_ASSIGNED'], to: 'RIDER_ASSIGNED' },
  PICKED_UP: { from: ['RIDER_ASSIGNED'], to: 'PICKED_UP' },
  ARRIVED_DROPOFF: { from: ['PICKED_UP'], to: 'OUT_FOR_DELIVERY' },
  DELIVERED: { from: ['OUT_FOR_DELIVERY'], to: 'DELIVERED' },
  // Before pickup a rider releases the job instead (see release), so the order is not lost.
  FAILED: {
    from: ['PICKED_UP', 'OUT_FOR_DELIVERY'],
    to: 'DELIVERY_FAILED',
  },
} as const;

@Controller('riders')
export class RidersController {
  private readonly logger = new Logger(RidersController.name);
  constructor(private readonly prisma: PrismaService) {}

  private assertRider(request: AuthenticatedRequest) {
    if (!request.user.roles.includes('RIDER')) {
      throw new ForbiddenException('A rider account is required');
    }
  }

  private async profileFor(request: AuthenticatedRequest) {
    this.assertRider(request);
    const profile = await this.prisma.riderProfile.findUnique({
      where: { userId: request.user.id },
    });
    if (!profile) throw new NotFoundException('Complete your rider profile first');
    return profile;
  }

  private async approvedProfileFor(request: AuthenticatedRequest) {
    const profile = await this.profileFor(request);
    if (profile.status !== 'APPROVED') {
      throw new ForbiddenException('Rider approval is required for this action');
    }
    return profile;
  }

  /**
   * Verifies a pickup code or delivery PIN. Failed guesses are counted on the order and the
   * code locks after MAX_HANDOVER_ATTEMPTS, until the shop or customer issues a new one.
   */
  private async verifyHandoverCode(
    order: { id: string; pinAttempts: number },
    code: string | undefined,
    storedHash: string,
    issuer: 'shop' | 'customer',
  ): Promise<void> {
    const locked = `Too many incorrect codes. Ask the ${issuer} to issue a new ${issuer === 'shop' ? 'pickup code' : 'delivery PIN'} in Tabibi.`;
    if (order.pinAttempts >= MAX_HANDOVER_ATTEMPTS) throw new ForbiddenException(locked);
    if (!code) throw new BadRequestException('A valid handover code is required');
    if (handoverCodeMatches(code, storedHash)) return;
    const counted = await this.prisma.order.updateMany({
      where: { id: order.id, pinAttempts: { lt: MAX_HANDOVER_ATTEMPTS } },
      data: { pinAttempts: { increment: 1 } },
    });
    const remaining = MAX_HANDOVER_ATTEMPTS - order.pinAttempts - 1;
    if (!counted.count || remaining <= 0) throw new ForbiddenException(locked);
    throw new BadRequestException(`That code is not correct. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`);
  }

  @Post('delivery-fare')
  async deliveryFare(@Body() request: DeliveryFareDto) {
    return { data: calculateDeliveryFare(request) };
  }

  @Post('register')
  @UseGuards(AuthGuard('jwt'))
  async register(@Req() request: AuthenticatedRequest, @Body() dto: RiderProfileDto) {
    // Any signed-in Tabibi account (for example one created with Google) can apply to ride:
    // the application starts PENDING and an admin approves it. Refresh the session afterwards
    // so the new RIDER role is in the access token.
    if (!request.user.roles.includes('RIDER')) {
      await this.prisma.userRole.upsert({ where: { userId_role: { userId: request.user.id, role: 'RIDER' } }, create: { userId: request.user.id, role: 'RIDER' }, update: {} });
    }
    return {
      data: await this.prisma.riderProfile.upsert({
        where: { userId: request.user.id },
        create: {
          userId: request.user.id,
          phone: dto.phone,
          vehicleType: dto.vehicleType,
          registration: dto.vehicleType === 'BICYCLE' ? null : dto.registration,
          licenseNumber: dto.vehicleType === 'BICYCLE' ? null : dto.licenseNumber,
          status: 'PENDING',
          updatedAt: new Date(),
        },
        update: {
          phone: dto.phone,
          vehicleType: dto.vehicleType,
          registration: dto.vehicleType === 'BICYCLE' ? null : dto.registration,
          licenseNumber: dto.vehicleType === 'BICYCLE' ? null : dto.licenseNumber,
          updatedAt: new Date(),
        },
      }),
    };
  }

  @Get('me')
  @UseGuards(AuthGuard('jwt'))
  async me(@Req() request: AuthenticatedRequest) {
    const profile = await this.profileFor(request);
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId: profile.userId },
      include: { RiderAvailability: true },
    });
    return { data: rider ? { ...rider, photoUrl: riderPhotoPath(rider) } : rider };
  }

  /** Upload the rider's profile picture (raw JPEG, PNG or WebP body, up to 1 MB). */
  @Put('me/photo')
  @UseGuards(AuthGuard('jwt'))
  async uploadPhoto(@Req() request: AuthenticatedRequest & { body: unknown }) {
    const profile = await this.profileFor(request);
    const mimeType = detectShopLogoType(request.body);
    const data = new Uint8Array(request.body as Buffer);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.riderPhoto.upsert({ where: { riderId: profile.userId }, create: { riderId: profile.userId, mimeType, data }, update: { mimeType, data } });
      return tx.riderProfile.update({ where: { userId: profile.userId }, data: { photoUpdatedAt: new Date(), updatedAt: new Date() }, select: { userId: true, photoUpdatedAt: true } });
    });
    return { data: { photoUrl: riderPhotoPath(updated) } };
  }

  /** Public profile picture of a rider (shown to the customer during a delivery). */
  @Get(':id/photo')
  async photo(@Param('id', new ParseUUIDPipe()) id: string, @Res() response: Response) {
    const photo = await this.prisma.riderPhoto.findUnique({ where: { riderId: id } });
    if (!photo) throw new NotFoundException('This rider has no picture');
    response.set({ 'Content-Type': photo.mimeType, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(photo.data.length) });
    response.end(Buffer.from(photo.data));
  }

  /** Profile numbers: completed rides, document runs, customer rating, member since. */
  @Get('me/stats')
  @UseGuards(AuthGuard('jwt'))
  async stats(@Req() request: AuthenticatedRequest) {
    const profile = await this.profileFor(request);
    const riderId = profile.userId;
    const [deliveries, documentRuns, ratings, user, firstAssignment] = await Promise.all([
      this.prisma.deliveryAssignment.count({ where: { riderId, Order: { status: { in: ['DELIVERED', 'COMPLETED'] } } } }),
      this.prisma.courierTask.count({ where: { riderId, status: 'DELIVERED' } }),
      this.prisma.review.aggregate({ where: { riderRating: { not: null }, Order: { DeliveryAssignment: { riderId } } }, _avg: { riderRating: true }, _count: { riderRating: true } }),
      this.prisma.user.findUnique({ where: { id: riderId }, select: { name: true, email: true, createdAt: true } }),
      this.prisma.deliveryAssignment.findFirst({ where: { riderId }, orderBy: { assignedAt: 'asc' }, select: { assignedAt: true } }),
    ]);
    return {
      data: {
        name: user?.name ?? 'Rider',
        email: user?.email ?? null,
        memberSince: user?.createdAt ?? firstAssignment?.assignedAt ?? null,
        totalRides: deliveries + documentRuns,
        deliveries,
        documentRuns,
        rating: ratings._count.riderRating ? Number((ratings._avg.riderRating ?? 0).toFixed(1)) : null,
        ratingCount: ratings._count.riderRating,
      },
    };
  }

  @Patch('me')
  @UseGuards(AuthGuard('jwt'))
  async updateMe(@Req() request: AuthenticatedRequest, @Body() dto: RiderProfileDto) {
    this.assertRider(request);
    const saved = await this.prisma.riderProfile.upsert({
        where: { userId: request.user.id },
        create: {
          userId: request.user.id,
          phone: dto.phone,
          vehicleType: dto.vehicleType,
          registration: dto.vehicleType === 'BICYCLE' ? null : dto.registration,
          licenseNumber: dto.vehicleType === 'BICYCLE' ? null : dto.licenseNumber,
          status: 'PENDING',
          updatedAt: new Date(),
        },
        update: {
          phone: dto.phone,
          vehicleType: dto.vehicleType,
          registration: dto.vehicleType === 'BICYCLE' ? null : dto.registration,
          licenseNumber: dto.vehicleType === 'BICYCLE' ? null : dto.licenseNumber,
          updatedAt: new Date(),
        },
      });
    return { data: { ...saved, photoUrl: riderPhotoPath(saved) } };
  }

  @Post('availability')
  @UseGuards(AuthGuard('jwt'))
  async availability(
    @Req() request: AuthenticatedRequest,
    @Body() dto: AvailabilityDto,
  ) {
    const profile = await this.profileFor(request);
    if (dto.online && profile.status !== 'APPROVED') {
      throw new ForbiddenException('Only approved riders can go online');
    }
    const availability = await this.prisma.riderAvailability.upsert({
        where: { riderId: profile.userId },
        create: {
          riderId: profile.userId,
          online: dto.online,
          latitude: dto.latitude,
          longitude: dto.longitude,
          updatedAt: new Date(),
        },
        update: {
          online: dto.online,
          latitude: dto.latitude,
          longitude: dto.longitude,
          updatedAt: new Date(),
        },
      });
    // A rider who has just come online (or refreshed their position) also gets ready orders that
    // are still waiting for a rider nearby, not only orders that become ready from now on.
    if (dto.online && dto.latitude != null && dto.longitude != null) {
      await this.catchUpWaitingOrders();
    }
    return { data: availability };
  }

  private lastCatchUp = 0;
  private async catchUpWaitingOrders(): Promise<void> {
    if (Date.now() - this.lastCatchUp < 15_000) return;
    this.lastCatchUp = Date.now();
    await offerWaitingOrders(this.prisma).catch((error: unknown) => {
      this.logger.warn(`Offering waiting orders failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    });
  }

  @Get('me/assignments')
  @UseGuards(AuthGuard('jwt'))
  async assignments(@Req() request: AuthenticatedRequest) {
    const profile = await this.approvedProfileFor(request);
    return {
      data: await this.prisma.deliveryAssignment.findMany({
        where: { riderId: profile.userId },
        select: {
          id: true,
          earnings: true,
          assignedAt: true,
          Order: {
            select: {
              id: true,
              reference: true,
              status: true,
              deliveryAddress: true,
              instructions: true,
              total: true,
              currency: true,
              Payment: { select: { method: true, status: true, amount: true } },
              Shop: { select: { name: true, address: true, phone: true, latitude: true, longitude: true } },
              // Contact details are only needed while the rider is responsible for the handover.
              customer: { select: { name: true, CustomerProfile: { select: { phone: true } } } },
            },
          },
          DeliveryStatusHistory: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { assignedAt: 'desc' },
      }),
    };
  }

  @Get('me/offers')
  @UseGuards(AuthGuard('jwt'))
  async offers(@Req() request: AuthenticatedRequest) {
    const profile = await this.approvedProfileFor(request);
    return {
      data: await this.prisma.deliveryOffer.findMany({
        where: {
          riderId: profile.userId,
          status: 'PENDING',
          Order: { is: { status: 'READY_FOR_PICKUP' } },
        },
        select: {
          id: true,
          distanceKm: true,
          earnings: true,
          createdAt: true,
          Order: {
            select: {
              reference: true,
              deliveryDistanceKm: true,
              deliverySpeed: true,
              Shop: { select: { name: true, address: true, latitude: true, longitude: true } },
            },
          },
        },
        orderBy: [{ distanceKm: 'asc' }, { createdAt: 'asc' }],
      }),
    };
  }

  @Post('me/offers/:offerId/accept')
  @UseGuards(AuthGuard('jwt'))
  async acceptOffer(
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const offer = await this.prisma.deliveryOffer.findFirst({
      where: {
        id: offerId,
        riderId: profile.userId,
        status: 'PENDING',
        Order: { is: { status: 'READY_FOR_PICKUP' } },
      },
      include: { Order: { include: { Shop: true } } },
    });
    if (!offer) throw new NotFoundException('This delivery offer is no longer available');

    return {
      data: await this.prisma.$transaction(async (transaction) => {
        const claimed = await transaction.order.updateMany({
          where: { id: offer.orderId, status: 'READY_FOR_PICKUP' },
          data: { status: 'RIDER_ASSIGNED' },
        });
        if (claimed.count !== 1) {
          throw new ConflictException('Another rider has already accepted this delivery');
        }
        const accepted = await transaction.deliveryOffer.updateMany({
          where: { id: offer.id, riderId: profile.userId, status: 'PENDING' },
          data: { status: 'ACCEPTED', updatedAt: new Date() },
        });
        if (accepted.count !== 1) {
          throw new ConflictException('This delivery offer is no longer available');
        }

        const now = new Date();
        const assignment = await transaction.deliveryAssignment.create({
          data: {
            id: randomUUID(),
            orderId: offer.orderId,
            riderId: profile.userId,
            earnings: offer.earnings,
            assignedAt: now,
            updatedAt: now,
          },
        });
        await transaction.deliveryStatusHistory.create({
          data: {
            id: randomUUID(),
            assignmentId: assignment.id,
            status: 'ACCEPTED',
          },
        });
        await transaction.orderStatusHistory.create({
          data: {
            id: randomUUID(),
            orderId: offer.orderId,
            status: 'RIDER_ASSIGNED',
            actorId: request.user.id,
            reason: 'Accepted nearby rider offer',
          },
        });
        await transaction.deliveryOffer.updateMany({
          where: { orderId: offer.orderId, status: 'PENDING' },
          data: { status: 'EXPIRED', updatedAt: now },
        });
        await transaction.notification.createMany({
          data: [
            {
              id: randomUUID(),
              userId: offer.Order.customerId,
              title: 'Rider assigned',
              body: `A rider accepted delivery for order ${offer.Order.reference}.`,
              createdAt: now,
            },
            {
              id: randomUUID(),
              userId: offer.Order.Shop.ownerId,
              title: 'Rider accepted delivery',
              body: `A rider accepted delivery for order ${offer.Order.reference}.`,
              createdAt: now,
            },
          ],
        });
        return assignment;
      }),
    };
  }

  @Post('me/offers/:offerId/reject')
  @UseGuards(AuthGuard('jwt'))
  async rejectOffer(
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const rejected = await this.prisma.deliveryOffer.updateMany({
      where: {
        id: offerId,
        riderId: profile.userId,
        status: 'PENDING',
        Order: { is: { status: 'READY_FOR_PICKUP' } },
      },
      data: { status: 'REJECTED', updatedAt: new Date() },
    });
    if (!rejected.count) {
      throw new NotFoundException('This delivery offer is no longer available');
    }
    return { data: { rejected: true } };
  }

  @Get('me/notifications')
  @UseGuards(AuthGuard('jwt'))
  async notifications(@Req() request: AuthenticatedRequest) {
    await this.profileFor(request);
    return {
      data: await this.prisma.notification.findMany({
        where: { userId: request.user.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    };
  }

  @Patch('me/notifications/:notificationId/read')
  @UseGuards(AuthGuard('jwt'))
  async markNotificationRead(
    @Param('notificationId', new ParseUUIDPipe()) notificationId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    await this.profileFor(request);
    const updated = await this.prisma.notification.updateMany({
      where: { id: notificationId, userId: request.user.id, readAt: null },
      data: { readAt: new Date() },
    });
    if (!updated.count) {
      const notification = await this.prisma.notification.findFirst({
        where: { id: notificationId, userId: request.user.id },
        select: { id: true },
      });
      if (!notification) throw new NotFoundException('Notification was not found');
    }
    return { data: { read: true } };
  }

  @Post('assignments/:id/accept')
  @UseGuards(AuthGuard('jwt'))
  async accept(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const assignment = await this.prisma.deliveryAssignment.findFirst({
      where: { id, riderId: profile.userId },
      include: { Order: { include: { Shop: true } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment was not found');
    if (assignment.Order.status !== 'RIDER_ASSIGNED') {
      throw new ConflictException('This delivery is no longer available');
    }
    return {
      data: await this.prisma.deliveryStatusHistory.create({
        data: {
          id: randomUUID(),
          assignmentId: id,
          status: 'ACCEPTED',
        },
      }),
    };
  }

  @Post('assignments/:id/reject')
  @UseGuards(AuthGuard('jwt'))
  async reject(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectAssignmentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const assignment = await this.prisma.deliveryAssignment.findFirst({
      where: { id, riderId: profile.userId },
      include: { Order: { include: { Shop: true } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment was not found');
    if (assignment.Order.status !== 'RIDER_ASSIGNED') {
      throw new ConflictException('This delivery is no longer available');
    }
    return {
      data: await this.prisma.deliveryStatusHistory.create({
        data: {
          id: randomUUID(),
          assignmentId: id,
          status: 'REJECTED',
          reason: dto.reason,
        },
      }),
    };
  }

  /**
   * A rider who cannot collect an assigned order hands it back before pickup. The order
   * returns to the ready queue and is offered to other nearby riders straight away.
   */
  @Post('assignments/:id/release')
  @UseGuards(AuthGuard('jwt'))
  async release(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectAssignmentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const assignment = await this.prisma.deliveryAssignment.findFirst({
      where: { id, riderId: profile.userId },
      include: { Order: { include: { Shop: true } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment was not found');
    if (assignment.Order.status !== 'RIDER_ASSIGNED') {
      throw new ConflictException('Only a delivery that has not been picked up can be released. Report a problem instead.');
    }
    const reason = dto.reason?.trim() || 'Rider could not collect the order';
    const offered = await this.prisma.$transaction(async (transaction) => {
      const reopened = await transaction.order.updateMany({
        where: { id: assignment.orderId, status: 'RIDER_ASSIGNED' },
        data: { status: 'READY_FOR_PICKUP', pinAttempts: 0 },
      });
      if (reopened.count !== 1) throw new ConflictException('This delivery changed; refresh and try again');
      await transaction.deliveryStatusHistory.deleteMany({ where: { assignmentId: assignment.id } });
      await transaction.deliveryAssignment.delete({ where: { id: assignment.id } });
      await transaction.deliveryOffer.updateMany({
        where: { orderId: assignment.orderId, riderId: profile.userId },
        data: { status: 'RELEASED', updatedAt: new Date() },
      });
      await transaction.orderStatusHistory.create({
        data: {
          id: randomUUID(),
          orderId: assignment.orderId,
          status: 'READY_FOR_PICKUP',
          actorId: request.user.id,
          reason: `Rider released the delivery: ${reason}`,
        },
      });
      const count = await offerToNearbyRiders(transaction, assignment.Order, assignment.Order.Shop);
      await notifyUsers(
        transaction,
        [assignment.Order.Shop.ownerId],
        'Rider released delivery',
        `The rider for order ${assignment.Order.reference} could not collect it. ${count ? `${count} other nearby rider${count === 1 ? ' was' : 's were'} notified.` : 'No other riders are nearby yet; use Notify nearby riders to try again.'}`,
      );
      await notifyUsers(
        transaction,
        [assignment.Order.customerId],
        'Finding a new rider',
        `Your rider could not collect order ${assignment.Order.reference}. We are assigning another rider.`,
      );
      return count;
    });
    return { data: { released: true, notifiedRiders: offered } };
  }

  @Post('assignments/:id/status')
  @UseGuards(AuthGuard('jwt'))
  async assignmentStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignmentStatusDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const assignment = await this.prisma.deliveryAssignment.findFirst({
      where: { id, riderId: profile.userId },
      include: { Order: { include: { Shop: true } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment was not found');
    const transition = statusTransitions[dto.status];
    if (!transition.from.some((status) => status === assignment.Order.status)) {
      throw new ConflictException('This delivery cannot make that status transition');
    }
    if (dto.status === 'FAILED' && !dto.reason?.trim()) {
      throw new BadRequestException('A reason is required when a delivery fails');
    }
    const codeField = dto.status === 'PICKED_UP'
      ? 'pickupCodeHash'
      : dto.status === 'DELIVERED'
        ? 'deliveryPinHash'
        : undefined;
    if (codeField) {
      await this.verifyHandoverCode(
        assignment.Order,
        dto.handoverCode,
        assignment.Order[codeField],
        codeField === 'pickupCodeHash' ? 'shop' : 'customer',
      );
    }

    return {
      data: await this.prisma.$transaction(async (transaction) => {
        const updated = await transaction.order.updateMany({
          where: {
            id: assignment.orderId,
            status: { in: [...transition.from] },
          },
          // A verified pickup gives the delivery PIN its own fresh attempt budget.
          data: { status: transition.to, ...(codeField ? { pinAttempts: 0 } : {}) },
        });
        if (updated.count !== 1) {
          throw new ConflictException('This delivery changed; refresh and try again');
        }
        if (dto.status === 'DELIVERED') await markCashCollected(transaction, assignment.orderId);
        const history = await transaction.deliveryStatusHistory.create({
          data: {
            id: randomUUID(),
            assignmentId: id,
            status: dto.status,
            reason: dto.reason,
          },
        });
        if (assignment.Order.status !== transition.to) {
          await transaction.orderStatusHistory.create({
            data: {
              id: randomUUID(),
              orderId: assignment.orderId,
              status: transition.to,
              actorId: request.user.id,
              reason: dto.reason,
            },
          });
        }
        const progressMessages: Partial<Record<typeof dto.status, string>> = {
          ARRIVED_PICKUP: `A rider arrived at the shop for order ${assignment.Order.reference}.`,
          PICKED_UP: `Order ${assignment.Order.reference} has been picked up.`,
          ARRIVED_DROPOFF: `Order ${assignment.Order.reference} is out for delivery.`,
          DELIVERED: `Order ${assignment.Order.reference} was delivered. Confirm receipt in your Tabibi account.`,
          FAILED: `Delivery for order ${assignment.Order.reference} could not be completed${dto.reason?.trim() ? `: ${dto.reason.trim()}` : '.'}`,
        };
        const message = progressMessages[dto.status];
        const recipients = [...new Set([
          assignment.Order.customerId,
          assignment.Order.Shop?.ownerId,
        ].filter((userId): userId is string => Boolean(userId)))];
        if (message && recipients.length) {
          await transaction.notification.createMany({
            data: recipients.map((userId) => ({
              id: randomUUID(),
              userId,
              title: 'Delivery status update',
              body: message,
              createdAt: new Date(),
            })),
          });
        }
        return history;
      }),
    };
  }

  /**
   * Live GPS from the rider's phone while a delivery is in progress. Points are stored as a
   * trail so the customer, shop and operations team can follow the delivery on a map.
   */
  @Post('assignments/:id/location')
  @UseGuards(AuthGuard('jwt'))
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async location(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: LocationDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const profile = await this.approvedProfileFor(request);
    const assignment = await this.prisma.deliveryAssignment.findFirst({
      where: { id, riderId: profile.userId },
      select: { id: true, Order: { select: { status: true } } },
    });
    if (!assignment) throw new NotFoundException('Delivery assignment was not found');
    if (!(TRACKABLE_STATUSES as readonly string[]).includes(assignment.Order.status)) {
      throw new ConflictException('Location sharing ends when the delivery is finished');
    }
    const now = new Date();
    const last = await this.prisma.deliveryLocation.findFirst({
      where: { assignmentId: id },
      orderBy: { recordedAt: 'desc' },
      select: { recordedAt: true },
    });
    const recorded = !last || now.getTime() - last.recordedAt.getTime() >= MIN_PING_INTERVAL_MS;
    await this.prisma.$transaction([
      ...(recorded ? [this.prisma.deliveryLocation.create({
        data: {
          id: randomUUID(),
          assignmentId: id,
          latitude: dto.latitude,
          longitude: dto.longitude,
          accuracyM: dto.accuracy === undefined ? null : Math.round(dto.accuracy * 10) / 10,
          headingDeg: dto.heading === undefined ? null : Math.round(dto.heading * 10) / 10,
          speedMps: dto.speed === undefined ? null : Math.round(dto.speed * 100) / 100,
          recordedAt: now,
        },
      })] : []),
      this.prisma.riderAvailability.upsert({
        where: { riderId: profile.userId },
        create: { riderId: profile.userId, online: true, latitude: dto.latitude, longitude: dto.longitude, updatedAt: now },
        update: { latitude: dto.latitude, longitude: dto.longitude, updatedAt: now },
      }),
    ]);
    return { data: { recorded, recordedAt: now } };
  }

  @Get('me/earnings')
  @UseGuards(AuthGuard('jwt'))
  async earnings(@Req() request: AuthenticatedRequest) {
    const profile = await this.profileFor(request);
    const settlements = await this.prisma.settlement.findMany({
      where: { riderId: profile.userId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const payouts = settlements.filter((item) => item.kind !== 'CASH_REMITTANCE');
    const sum = (items: typeof settlements) => Math.round(items.reduce((total, item) => total + Number(item.amount), 0) * 100) / 100;
    // "Today" and "this week" follow Sri Lanka time (UTC+5:30).
    const offsetMs = 5.5 * 3600 * 1000;
    const localNow = new Date(Date.now() + offsetMs);
    const startOfToday = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) - offsetMs;
    const startOfWeek = startOfToday - 6 * 24 * 3600 * 1000;
    return {
      data: {
        earned: sum(payouts),
        today: sum(payouts.filter((item) => item.createdAt.getTime() >= startOfToday)),
        week: sum(payouts.filter((item) => item.createdAt.getTime() >= startOfWeek)),
        pending: sum(payouts.filter((item) => item.status === 'PENDING')),
        // Cash collected from customers on delivery that the rider still has to hand over.
        cashToRemit: sum(settlements.filter((item) => item.kind === 'CASH_REMITTANCE' && item.status === 'PENDING')),
        settlements: payouts,
        remittances: settlements.filter((item) => item.kind === 'CASH_REMITTANCE'),
      },
    };
  }
}
