import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LiveHubService } from './live-hub.service';
import { PushService } from './push.service';

export type ClaimedNotification = { id: string; userId: string; title: string; body: string; audience: string | null };

const TICK_MS = 1500;
/** Notifications older than this are never pushed (a long outage should not replay old alerts). */
const MAX_AGE_MINUTES = 15;
const BATCH_SIZE = 100;
/** People whose phones are contacted at the same time. */
const PUSH_CONCURRENCY = 10;
/** More than this many alerts for one person in one tick are folded into a single summary. */
const SUMMARY_AFTER = 3;

/**
 * Every notification row is the source of truth. This loop picks up rows that have not been sent
 * yet (a few times a second) and (1) tells the person's open apps to refresh and (2) sends a phone
 * push to their devices. Doing this from the table, rather than at each place a notification is
 * created, means every current and future notification is covered and nothing fires before its
 * transaction has committed. Rows are claimed atomically, so several instances never double-send.
 */
@Injectable()
export class NotificationDispatcherService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastRetire = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveHubService,
    private readonly push: PushService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_NOTIFICATION_DISPATCH === 'true') return;
    if (!this.push.isConfigured()) this.logger.warn('Phone push is off (FCM_SERVICE_ACCOUNT_JSON is not set); apps still update live while open.');
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass of the loop. Returns how many notifications were sent. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      if (Date.now() - this.lastRetire > 60_000) {
        this.lastRetire = Date.now();
        await this.prisma.$executeRaw`UPDATE "Notification" SET "pushedAt" = (now() AT TIME ZONE 'UTC') WHERE "pushedAt" IS NULL AND "createdAt" < (now() AT TIME ZONE 'UTC') - make_interval(mins => ${MAX_AGE_MINUTES}::int)`;
      }
      const claimed = await this.prisma.$queryRaw<ClaimedNotification[]>`
        UPDATE "Notification" SET "pushedAt" = (now() AT TIME ZONE 'UTC')
        WHERE id IN (
          SELECT id FROM "Notification"
          WHERE "pushedAt" IS NULL AND "createdAt" >= (now() AT TIME ZONE 'UTC') - make_interval(mins => ${MAX_AGE_MINUTES}::int)
          ORDER BY bulk ASC, "createdAt" LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED)
        RETURNING id, "userId", title, body, audience`;
      if (!claimed.length) return 0;
      await this.deliver(claimed);
      return claimed.length;
    } catch (error) {
      this.logger.error(`Notification delivery failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  async deliver(rows: ClaimedNotification[]): Promise<void> {
    const byUser = new Map<string, ClaimedNotification[]>();
    for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row]);

    // 1) Apps that are open right now refresh immediately.
    for (const [userId, list] of byUser) this.live.publish([userId], 'notify', { count: list.length });

    // 2) Phones: the app may be closed or in the background.
    if (!this.push.isConfigured()) return;
    const devices = await this.prisma.deviceToken.findMany({ where: { userId: { in: [...byUser.keys()] } }, select: { userId: true, token: true, app: true } });
    if (!devices.length) return;
    const dead = new Set<string>();
    const sendToUser = async (userId: string, list: ClaimedNotification[]) => {
      const mine = devices.filter((device) => device.userId === userId);
      if (!mine.length) return;
      const messages = list.length > SUMMARY_AFTER
        ? [{ title: 'QuickDoc', body: `You have ${list.length} new updates.`, audience: null as string | null }]
        : list.map((row) => ({ title: row.title, body: row.body, audience: row.audience }));
      for (const message of messages) {
        const tokens = mine.filter((device) => !message.audience || device.app === message.audience.toLowerCase()).map((device) => device.token);
        for (const token of await this.push.send(tokens, { title: message.title, body: message.body })) dead.add(token);
      }
    };
    // Several people at a time, so a large announcement does not hold up urgent delivery requests.
    const entries = [...byUser];
    for (let index = 0; index < entries.length; index += PUSH_CONCURRENCY) {
      await Promise.all(entries.slice(index, index + PUSH_CONCURRENCY).map(([userId, list]) => sendToUser(userId, list)));
    }
    if (dead.size) await this.prisma.deviceToken.deleteMany({ where: { token: { in: [...dead] } } });
  }
}
