import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { payAgent, payRider, riderEarnings } from '../attestation/courier';
import { distanceInKm } from '../common/geo';
import { MAX_HANDOVER_ATTEMPTS, handoverCodeMatches } from '../orders/handover-codes';
import { notifyUsers } from '../orders/order-lifecycle';
import { PrismaService } from '../prisma/prisma.service';

class CodeDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9]{4,12}$/, { message: 'Enter the code exactly as the customer shows it' })
  code?: string;
}

type AuthRequest = { user: { id: string; roles: string[] } };
type Place = { line?: string; latitude?: number; longitude?: number; contactName?: string; contactPhone?: string; name?: string; phone?: string };

/**
 * Riders also carry attestation originals: from the customer to the agent (pickup leg) and back
 * (return leg). The customer's code proves the handover at their end of each leg.
 */
@Controller('riders/courier-tasks')
@UseGuards(AuthGuard('jwt'))
export class RiderCourierController {
  constructor(private readonly prisma: PrismaService) {}

  private async rider(request: AuthRequest) {
    const profile = await this.prisma.riderProfile.findUnique({ where: { userId: request.user.id }, include: { RiderAvailability: true } });
    if (!profile) throw new ForbiddenException('Complete your rider application first');
    if (profile.status !== 'APPROVED') throw new ForbiddenException('Rider approval is required for this action');
    return profile;
  }

  private view(task: Awaited<ReturnType<RiderCourierController['load']>>, mine: boolean, from?: { latitude: number; longitude: number } | null) {
    const origin = task.fromAddress as Place;
    const destination = task.toAddress as Place;
    const customer = task.job.customer;
    return {
      id: task.id,
      kind: task.kind,
      status: task.status,
      reference: task.job.reference,
      serviceName: task.job.serviceName,
      earnings: riderEarnings(task),
      from: origin,
      to: destination,
      distanceKm: from && origin.latitude != null && origin.longitude != null ? Number(distanceInKm(from.latitude, from.longitude, origin.latitude, origin.longitude).toFixed(1)) : null,
      // Contact details only once the rider has accepted the leg.
      customer: mine ? { name: customer?.name ?? 'Customer', phone: (task.job.pickupAddress as Place).contactPhone ?? customer?.CustomerProfile?.phone ?? null, contactName: (task.job.pickupAddress as Place).contactName ?? null } : null,
      pickupSlot: task.job.pickupSlot,
      pickupScheduledAt: task.job.pickupScheduledAt,
      needsCodeToCollect: task.kind === 'ATTESTATION_PICKUP',
      needsCodeToDeliver: task.kind === 'ATTESTATION_RETURN',
      assignedAt: task.assignedAt,
      pickedUpAt: task.pickedUpAt,
      deliveredAt: task.deliveredAt,
    };
  }

  private async load(id: string) {
    const task = await this.prisma.courierTask.findUniqueOrThrow({
      where: { id },
      include: { job: { select: { id: true, reference: true, serviceName: true, agentId: true, customerId: true, status: true, pricingSnapshot: true, pickupAddress: true, pickupSlot: true, pickupScheduledAt: true, agent: { select: { userId: true } } } } },
    });
    const customer = await this.prisma.user.findUnique({ where: { id: task.job.customerId }, select: { name: true, CustomerProfile: { select: { phone: true } } } });
    return { ...task, job: { ...task.job, customer } };
  }

  @Get('open')
  async open(@Req() request: AuthRequest) {
    const profile = await this.rider(request);
    const here = profile.RiderAvailability?.latitude != null && profile.RiderAvailability.longitude != null
      ? { latitude: Number(profile.RiderAvailability.latitude), longitude: Number(profile.RiderAvailability.longitude) }
      : null;
    // Newest first so fresh jobs are never pushed out by older ones; then sorted by distance below.
    const tasks = await this.prisma.courierTask.findMany({ where: { status: 'OPEN', job: { status: { notIn: ['CANCELLED', 'COMPLETED'] } } }, select: { id: true }, orderBy: { createdAt: 'desc' }, take: 100 });
    const views = await Promise.all(tasks.map(async (task) => this.view(await this.load(task.id), false, here)));
    return { data: views.sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999)) };
  }

  @Get('mine')
  async mine(@Req() request: AuthRequest) {
    await this.rider(request);
    const tasks = await this.prisma.courierTask.findMany({
      where: { riderId: request.user.id, OR: [{ status: { in: ['ASSIGNED', 'PICKED_UP'] } }, { deliveredAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }] },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
    });
    return { data: await Promise.all(tasks.map(async (task) => this.view(await this.load(task.id), true))) };
  }

  @Post(':id/accept')
  async accept(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    await this.rider(request);
    const accepted = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.courierTask.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'ASSIGNED', riderId: request.user.id, assignedAt: new Date() } });
      if (changed.count !== 1) return null;
      const task = await tx.courierTask.findUniqueOrThrow({ where: { id }, include: { job: { select: { reference: true, customerId: true, agent: { select: { userId: true } } } } } });
      const rider = await tx.user.findUniqueOrThrow({ where: { id: request.user.id }, select: { name: true } });
      const leg = task.kind === 'ATTESTATION_PICKUP' ? 'collect your original documents' : 'return your original documents';
      await notifyUsers(tx, [task.job.customerId], 'Rider assigned', `${rider.name} will ${leg} for booking ${task.job.reference}. Have your code ready.`);
      await notifyUsers(tx, [task.job.agent.userId], 'Rider assigned', `${rider.name} is handling the ${task.kind === 'ATTESTATION_PICKUP' ? 'pickup' : 'return'} for booking ${task.job.reference}.`);
      return task;
    });
    if (!accepted) throw new ConflictException('Another rider already accepted this job');
    return { data: this.view(await this.load(id), true) };
  }

  @Post(':id/release')
  async release(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: AuthRequest) {
    await this.rider(request);
    const changed = await this.prisma.courierTask.updateMany({ where: { id, riderId: request.user.id, status: 'ASSIGNED' }, data: { status: 'OPEN', riderId: null, assignedAt: null } });
    if (changed.count !== 1) throw new ConflictException('Only a job you accepted and have not collected yet can be released');
    return { data: { id, status: 'OPEN' } };
  }

  private async checkCode(id: string, codeHash: string, attempts: number, code?: string) {
    if (attempts >= MAX_HANDOVER_ATTEMPTS) throw new ForbiddenException('Too many wrong codes. Ask QuickDoc support to unlock this handover.');
    if (!code) throw new BadRequestException('Enter the code the customer shows you');
    if (!handoverCodeMatches(code, codeHash)) {
      await this.prisma.courierTask.update({ where: { id }, data: { codeAttempts: { increment: 1 } } });
      throw new BadRequestException(`That code is not correct. ${Math.max(0, MAX_HANDOVER_ATTEMPTS - attempts - 1)} attempts left.`);
    }
  }

  /** Pickup leg: the customer's code confirms they handed the originals over. Return leg: collected at the agent. */
  @Post(':id/collect')
  async collect(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CodeDto, @Req() request: AuthRequest) {
    await this.rider(request);
    const task = await this.load(id);
    if (task.riderId !== request.user.id || task.status !== 'ASSIGNED') throw new NotFoundException('This job is not waiting for you to collect it');
    if (task.kind === 'ATTESTATION_PICKUP') await this.checkCode(id, task.codeHash, task.codeAttempts, dto.code);
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.courierTask.updateMany({ where: { id, status: 'ASSIGNED', riderId: request.user.id }, data: { status: 'PICKED_UP', pickedUpAt: new Date() } });
      if (changed.count !== 1) throw new ConflictException('This job changed; refresh and try again');
      if (task.kind === 'ATTESTATION_PICKUP') {
        await tx.attestationJob.updateMany({ where: { id: task.job.id, status: 'PICKUP_SCHEDULED' }, data: { status: 'COLLECTED' } });
        await tx.custodyEvent.create({ data: { id: randomUUID(), jobId: task.job.id, eventType: 'COLLECTED', actorId: request.user.id, note: 'Collected from the customer by the rider' } });
        await notifyUsers(tx, [task.job.customerId], 'Documents collected', `The rider collected your originals for booking ${task.job.reference} and is taking them to the agent.`);
        await notifyUsers(tx, [task.job.agent.userId], 'Documents on the way', `The rider collected the originals for booking ${task.job.reference} and is on the way to you.`);
      } else {
        await tx.custodyEvent.create({ data: { id: randomUUID(), jobId: task.job.id, eventType: 'OUT_FOR_RETURN', actorId: request.user.id, note: 'Collected from the agent by the rider for return' } });
        await notifyUsers(tx, [task.job.customerId], 'Documents on the way back', `The rider is bringing your attested documents for booking ${task.job.reference}. Have your return code ready.`);
      }
    });
    return { data: this.view(await this.load(id), true) };
  }

  /** Pickup leg: handed to the agent. Return leg: the customer's code confirms they received the originals. */
  @Post(':id/deliver')
  async deliver(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CodeDto, @Req() request: AuthRequest) {
    await this.rider(request);
    const task = await this.load(id);
    if (task.riderId !== request.user.id || task.status !== 'PICKED_UP') throw new NotFoundException('This job is not waiting for you to deliver it');
    if (task.kind === 'ATTESTATION_RETURN') await this.checkCode(id, task.codeHash, task.codeAttempts, dto.code);
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.courierTask.updateMany({ where: { id, status: 'PICKED_UP', riderId: request.user.id }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
      if (changed.count !== 1) throw new ConflictException('This job changed; refresh and try again');
      const finished = await tx.courierTask.findUniqueOrThrow({ where: { id }, include: { job: true } });
      await payRider(tx, finished);
      if (task.kind === 'ATTESTATION_PICKUP') {
        await tx.custodyEvent.create({ data: { id: randomUUID(), jobId: task.job.id, eventType: 'HANDED_TO_AGENT', actorId: request.user.id, note: 'The rider handed the originals to the agent' } });
        await notifyUsers(tx, [task.job.agent.userId], 'Documents delivered to you', `The rider handed over the originals for booking ${task.job.reference}. Record them as received.`);
      } else {
        const completed = await tx.attestationJob.updateMany({ where: { id: task.job.id, status: { in: ['RETURN_READY', 'ATTESTED'] } }, data: { status: 'COMPLETED', completedAt: new Date() } });
        if (completed.count === 1) await payAgent(tx, finished.job);
        await tx.custodyEvent.create({ data: { id: randomUUID(), jobId: task.job.id, eventType: 'RETURNED', actorId: request.user.id, note: 'Returned to the customer by the rider' } });
        await notifyUsers(tx, [task.job.customerId, task.job.agent.userId], 'Documents returned', `The originals for booking ${task.job.reference} were returned to the customer.`);
      }
    });
    return { data: this.view(await this.load(id), true) };
  }
}
