import type { AttestationJob, CourierTask, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { distanceInKm } from '../common/geo';
import { rule } from '../common/platform-rules';
import { riderLocationMaxAgeMs } from '../orders/dispatch';
import { decryptHandoverCode, encryptHandoverCode, generateHandoverCode, hashHandoverCode } from '../orders/handover-codes';
import { notifyUsers } from '../orders/order-lifecycle';

type Tx = Prisma.TransactionClient;
export type CourierKind = 'ATTESTATION_PICKUP' | 'ATTESTATION_RETURN';
type Place = { line?: string; latitude?: number; longitude?: number; contactName?: string; contactPhone?: string; name?: string; phone?: string };
type Agent = { id: string; userId: string; businessName: string; address: string; phone: string; latitude: unknown; longitude: unknown };

const money = (value: number) => Math.round(value * 100) / 100;
export const ACTIVE_COURIER_STATUSES = ['ASSIGNED', 'PICKED_UP'] as const;

function agentPlace(agent: Agent): Place {
  return {
    line: agent.address,
    name: agent.businessName,
    phone: agent.phone,
    ...(agent.latitude != null && agent.longitude != null ? { latitude: Number(agent.latitude), longitude: Number(agent.longitude) } : {}),
  };
}

/** Rider share of a leg's delivery fee (Admin → Business rules → rider share). */
export function riderEarnings(task: Pick<CourierTask, 'fee'>): number {
  return money(Number(task.fee) * rule('RIDER_DELIVERY_SHARE'));
}

/**
 * Opens a rider leg for an attestation booking and tells nearby online riders.
 * Pickup: customer → agent. Return: agent → customer. The customer holds the code for each leg:
 * they give it to the rider when handing the originals over (pickup) or receiving them (return).
 */
export async function openCourierTask(tx: Tx, job: AttestationJob, agent: Agent, kind: CourierKind): Promise<CourierTask | null> {
  const existing = await tx.courierTask.findUnique({ where: { attestationJobId_kind: { attestationJobId: job.id, kind } } });
  if (existing && existing.status !== 'CANCELLED') return existing;
  const snapshot = (job.pricingSnapshot ?? {}) as { pickupDelivery?: number; returnDelivery?: number };
  const customerPlace = (kind === 'ATTESTATION_PICKUP' ? job.pickupAddress : job.returnAddress) as Place;
  const fromAddress = kind === 'ATTESTATION_PICKUP' ? customerPlace : agentPlace(agent);
  const toAddress = kind === 'ATTESTATION_PICKUP' ? agentPlace(agent) : customerPlace;
  const fee = money(Number((kind === 'ATTESTATION_PICKUP' ? snapshot.pickupDelivery : snapshot.returnDelivery) ?? 0));
  const code = generateHandoverCode();
  const data = {
    status: 'OPEN', riderId: null, fromAddress, toAddress, fee,
    codeHash: hashHandoverCode(code), codeEncrypted: encryptHandoverCode(code), codeAttempts: 0,
    assignedAt: null, pickedUpAt: null, deliveredAt: null,
  };
  const task = existing
    ? await tx.courierTask.update({ where: { id: existing.id }, data })
    : await tx.courierTask.create({ data: { id: randomUUID(), kind, attestationJobId: job.id, ...data } });
  await notifyNearbyRiders(tx, task, job.reference);
  return task;
}

async function notifyNearbyRiders(tx: Tx, task: CourierTask, reference: string) {
  const from = task.fromAddress as Place;
  const riders = await tx.riderProfile.findMany({
    where: {
      status: 'APPROVED',
      RiderAvailability: { is: { online: true, latitude: { not: null }, longitude: { not: null }, updatedAt: { gte: new Date(Date.now() - riderLocationMaxAgeMs()) } } },
    },
    select: { userId: true, RiderAvailability: { select: { latitude: true, longitude: true } } },
  });
  const radius = rule('RIDER_DISPATCH_RADIUS_KM') * 2;
  const nearby = riders.filter((rider) => {
    if (from.latitude == null || from.longitude == null) return true;
    const location = rider.RiderAvailability;
    return location?.latitude != null && location.longitude != null
      && distanceInKm(from.latitude, from.longitude, Number(location.latitude), Number(location.longitude)) <= radius;
  });
  const label = task.kind === 'ATTESTATION_PICKUP' ? 'Document pickup available' : 'Document return available';
  await notifyUsers(tx, nearby.map((rider) => rider.userId), label, `Attestation ${reference}: collect originals and earn LKR ${riderEarnings(task).toFixed(2)}. Open delivery requests to accept.`, 'RIDER');
}

export async function cancelCourierTasks(tx: Tx, jobId: string) {
  const active = await tx.courierTask.findMany({ where: { attestationJobId: jobId, status: { in: ['OPEN', 'ASSIGNED'] } }, select: { riderId: true } });
  await tx.courierTask.updateMany({ where: { attestationJobId: jobId, status: { in: ['OPEN', 'ASSIGNED'] } }, data: { status: 'CANCELLED' } });
  await notifyUsers(tx, active.map((task) => task.riderId), 'Pickup cancelled', 'An attestation pickup you accepted was cancelled by the customer.');
}

/** Pays the rider for a finished leg (idempotent). */
export async function payRider(tx: Tx, task: CourierTask & { job: Pick<AttestationJob, 'id' | 'reference'> }) {
  const amount = riderEarnings(task);
  if (!task.riderId || amount <= 0) return;
  await tx.settlement.createMany({
    data: [{
      id: randomUUID(), riderId: task.riderId, attestationJobId: task.job.id, kind: 'PAYOUT', amount,
      idempotencyKey: `courier:${task.id}:rider-payout`,
      note: `${task.kind === 'ATTESTATION_PICKUP' ? 'Pickup' : 'Return'} for attestation ${task.job.reference}`,
      updatedAt: new Date(),
    }],
    skipDuplicates: true,
  });
}

/** The agent's fee for a completed booking; same key as the agent-recorded return, so it is created once. */
export async function payAgent(tx: Tx, job: Pick<AttestationJob, 'id' | 'reference' | 'agentId' | 'pricingSnapshot'>) {
  const snapshot = (job.pricingSnapshot ?? {}) as { serviceFee?: number };
  const amount = money(Number(snapshot.serviceFee ?? 0));
  if (amount <= 0) return;
  await tx.settlement.createMany({
    data: [{ id: randomUUID(), agentId: job.agentId, attestationJobId: job.id, kind: 'PAYOUT', amount, idempotencyKey: `attestation:${job.id}:agent-payout`, note: `Attestation fee for ${job.reference}`, updatedAt: new Date() }],
    skipDuplicates: true,
  });
}

/** What the customer sees for each leg: status, rider, and their code while it is still needed. */
export function customerCourierView(task: CourierTask & { rider?: { phone: string | null; User: { name: string } } | null }) {
  return {
    id: task.id,
    kind: task.kind,
    status: task.status,
    rider: task.rider ? { name: task.rider.User.name, phone: task.rider.phone } : null,
    code: ['OPEN', 'ASSIGNED', 'PICKED_UP'].includes(task.status) ? decryptHandoverCode(task.codeEncrypted) : null,
    pickedUpAt: task.pickedUpAt,
    deliveredAt: task.deliveredAt,
  };
}
