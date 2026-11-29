import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PrivateObjectStorageService } from '../storage/private-object-storage.service';
import { randomUUID } from 'node:crypto';
import { acceptanceTimeoutMs, autoCompleteAfterMs, completeDeliveredOrder, notifyUsers, voidPendingPayment } from './order-lifecycle';

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const BATCH_SIZE = 50;

/**
 * Background housekeeping that keeps the marketplace moving without manual work:
 * - completes delivered orders the customer never confirmed, so partners get settled;
 * - removes expired customer PDFs that are not attached to any order.
 *
 * Every step is idempotent and guarded by conditional updates, so running it on several
 * instances at once is safe.
 */
@Injectable()
export class OrderMaintenanceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OrderMaintenanceService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateObjectStorageService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
    // Run shortly after start-up too; free-tier hosts sleep and may miss scheduled sweeps.
    setTimeout(() => void this.sweep(), 30_000).unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const completed = await this.autoCompleteDeliveredOrders();
      const expired = await this.cancelUnacceptedOrders();
      const removed = await this.removeExpiredDocuments();
      await this.pruneLocationTrails();
      await this.removeAbandonedGuests();
      await this.billSubscriptions();
      if (completed || expired || removed) {
        this.logger.log(`Maintenance: completed ${completed} delivered order(s), cancelled ${expired} unaccepted order(s), removed ${removed} expired document(s)`);
      }
    } catch (error) {
      this.logger.error('Maintenance sweep failed', error instanceof Error ? error.stack : undefined);
    } finally {
      this.running = false;
    }
  }

  async autoCompleteDeliveredOrders(now = new Date()): Promise<number> {
    const due = await this.prisma.order.findMany({
      where: { status: 'DELIVERED', updatedAt: { lte: new Date(now.getTime() - autoCompleteAfterMs()) } },
      select: { id: true, reference: true, customerId: true },
      take: BATCH_SIZE,
    });
    let completed = 0;
    for (const order of due) {
      const done = await this.prisma.$transaction(async (transaction) => {
        // The customer is recorded as the actor because the platform completed it on their behalf.
        const changed = await completeDeliveredOrder(
          transaction,
          order.id,
          order.customerId,
          `Completed automatically ${Math.round(autoCompleteAfterMs() / 3600000)} hours after confirmed delivery`,
        );
        if (changed) {
          await notifyUsers(
            transaction,
            [order.customerId],
            'Order completed',
            `Order ${order.reference} was completed automatically after delivery. Contact support if anything is wrong.`,
          );
        }
        return changed;
      });
      if (done) completed += 1;
    }
    return completed;
  }

  /** Cancels orders a shop never responded to, so the customer can order elsewhere. */
  async cancelUnacceptedOrders(now = new Date()): Promise<number> {
    const due = await this.prisma.order.findMany({
      where: { status: 'PENDING_ACCEPTANCE', createdAt: { lte: new Date(now.getTime() - acceptanceTimeoutMs()) } },
      select: { id: true, reference: true, customerId: true, Shop: { select: { ownerId: true } } },
      take: BATCH_SIZE,
    });
    let cancelled = 0;
    for (const order of due) {
      const done = await this.prisma.$transaction(async (transaction) => {
        const changed = await transaction.order.updateMany({
          where: { id: order.id, status: 'PENDING_ACCEPTANCE' },
          data: { status: 'CANCELLED' },
        });
        if (changed.count !== 1) return false;
        await transaction.orderStatusHistory.create({
          data: { id: randomUUID(), orderId: order.id, status: 'CANCELLED', actorId: order.customerId, reason: 'The shop did not accept the order in time' },
        });
        await voidPendingPayment(transaction, order.id);
        await notifyUsers(transaction, [order.customerId], 'Order not accepted', `The shop did not accept order ${order.reference} in time, so it was cancelled. You have not been charged; you can place it with another shop.`);
        await notifyUsers(transaction, [order.Shop.ownerId], 'Order expired', `Order ${order.reference} was cancelled because it was not accepted in time.`);
        return true;
      });
      if (done) cancelled += 1;
    }
    return cancelled;
  }

  /**
   * Guest accounts that never ordered anything (or were merged into a saved account and now
   * hold nothing) are removed after 30 days.
   */
  async removeAbandonedGuests(now = new Date()): Promise<number> {
    const candidates = await this.prisma.user.findMany({
      where: {
        isGuest: true,
        createdAt: { lte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
        orders: { none: {} },
        Document: { none: {} },
        Address: { none: {} },
        SupportTickets: { none: {} },
        SupportMessages: { none: {} },
        Review: { none: {} },
        AuditLog: { none: {} },
      },
      select: { id: true },
      take: BATCH_SIZE,
    });
    if (!candidates.length) return 0;
    const withBookings = new Set((await this.prisma.attestationJob.findMany({
      where: { customerId: { in: candidates.map((user) => user.id) } },
      select: { customerId: true },
    })).map((job) => job.customerId));
    const ids = candidates.map((user) => user.id).filter((id) => !withBookings.has(id));
    if (!ids.length) return 0;
    await this.prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    const result = await this.prisma.user.deleteMany({ where: { id: { in: ids }, isGuest: true } });
    return result.count;
  }

  /**
   * Monthly fee for shops on a subscription plan: one SUBSCRIPTION_FEE settlement (owed by the
   * shop to QuickDoc) per shop per calendar month, recorded once by its idempotency key.
   */
  async billSubscriptions(now = new Date()): Promise<number> {
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const shops = await this.prisma.shop.findMany({
      where: { status: 'APPROVED', plan: { is: { kind: 'SUBSCRIPTION', active: true, monthlyFee: { gt: 0 } } } },
      select: { id: true, name: true, ownerId: true, plan: { select: { name: true, monthlyFee: true } } },
    });
    let billed = 0;
    for (const shop of shops) {
      const created = await this.prisma.settlement.createMany({
        data: [{ id: randomUUID(), shopId: shop.id, kind: 'SUBSCRIPTION_FEE', amount: shop.plan!.monthlyFee, idempotencyKey: `subscription:${shop.id}:${month}`, note: `${shop.plan!.name} plan for ${month}`, updatedAt: new Date() }],
        skipDuplicates: true,
      });
      if (created.count) {
        billed += 1;
        await notifyUsers(this.prisma, [shop.ownerId], 'Monthly plan fee', `Your ${shop.plan!.name} plan fee of LKR ${Number(shop.plan!.monthlyFee).toFixed(2)} for ${month} is due. See Earnings & payouts.`);
      }
    }
    return billed;
  }

  /** Location history is only needed while a delivery runs; keep it 7 days for disputes, then delete. */
  async pruneLocationTrails(now = new Date()): Promise<number> {
    const result = await this.prisma.deliveryLocation.deleteMany({
      where: {
        recordedAt: { lte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
        DeliveryAssignment: { Order: { status: { notIn: ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] } } },
      },
    });
    return result.count;
  }

  async removeExpiredDocuments(now = new Date()): Promise<number> {
    const expired = await this.prisma.document.findMany({
      where: { expiresAt: { lte: now }, OrderItem: { none: {} } },
      select: { id: true, objectKey: true },
      take: BATCH_SIZE,
    });
    let removed = 0;
    for (const document of expired) {
      try {
        await this.storage.deleteObject(document.objectKey);
        await this.prisma.document.deleteMany({ where: { id: document.id, OrderItem: { none: {} } } });
        removed += 1;
      } catch (error) {
        this.logger.warn(`Could not remove expired document ${document.id}: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
    return removed;
  }
}
