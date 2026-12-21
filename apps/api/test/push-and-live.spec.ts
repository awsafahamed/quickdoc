import { generateKeyPairSync } from 'node:crypto';
import { setRulesForTesting } from '../src/common/platform-rules';
import { offerToNearbyRiders } from '../src/orders/dispatch';
import { LiveHubService } from '../src/notifications/live-hub.service';
import { NotificationDispatcherService, type ClaimedNotification } from '../src/notifications/notification-dispatcher.service';
import { PushService } from '../src/notifications/push.service';
import { ApnsService } from '../src/notifications/apns.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('offers reach riders whose app is closed', () => {
  const shop = { latitude: 0 as never, longitude: 0 as never };
  const order = { id: 'order-1', reference: 'PR-1', deliveryFee: 200 as never, deliveryDistanceKm: 2 as never };
  afterEach(() => setRulesForTesting({}));

  function tx(riders: unknown[]) {
    return {
      riderProfile: { findMany: jest.fn().mockResolvedValue(riders) },
      order: { findUnique: jest.fn().mockResolvedValue({ deliveryDistanceKm: 2 }) },
      deliveryOffer: { createMany: jest.fn() },
      notification: { createMany: jest.fn() },
    };
  }

  it('looks back hours, not five minutes, for the rider’s last known position', async () => {
    const transaction = tx([{ userId: 'rider', vehicleType: 'BIKE', RiderAvailability: { latitude: 0.01, longitude: 0 } }]);
    await offerToNearbyRiders(transaction as never, order, shop);
    const filter = transaction.riderProfile.findMany.mock.calls[0][0].where.RiderAvailability.is.updatedAt.gte as Date;
    const ageHours = (Date.now() - filter.getTime()) / 3_600_000;
    expect(ageHours).toBeGreaterThan(11.9);
    expect(ageHours).toBeLessThan(12.1);
  });

  it('marks the alert for the rider app so a customer app on the same account does not show it', async () => {
    const transaction = tx([{ userId: 'rider', vehicleType: 'BIKE', RiderAvailability: { latitude: 0.01, longitude: 0 } }]);
    await offerToNearbyRiders(transaction as never, order, shop);
    expect(transaction.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ userId: 'rider', audience: 'RIDER' })] });
  });

  it('only offers a bicycle rider jobs within the bicycle distance limit', async () => {
    // rider→shop ≈1.1 km plus a 2 km trip = 3.1 km fits the default 5 km; ≈4.4 km + 2 km does not.
    const transaction = tx([
      { userId: 'near-bicycle', vehicleType: 'BICYCLE', RiderAvailability: { latitude: 0.01, longitude: 0 } },
      { userId: 'far-bicycle', vehicleType: 'BICYCLE', RiderAvailability: { latitude: 0.04, longitude: 0 } },
      { userId: 'far-motorbike', vehicleType: 'BIKE', RiderAvailability: { latitude: 0.04, longitude: 0 } },
    ]);
    const count = await offerToNearbyRiders(transaction as never, order, shop);
    const offered = transaction.deliveryOffer.createMany.mock.calls[0][0].data.map((offer: { riderId: string }) => offer.riderId);
    expect(offered).toEqual(['near-bicycle', 'far-motorbike']);
    expect(count).toBe(2);
  });

  it('reads the trip length from the order when the caller did not pass it', async () => {
    const transaction = tx([{ userId: 'bicycle', vehicleType: 'BICYCLE', RiderAvailability: { latitude: 0.01, longitude: 0 } }]);
    await offerToNearbyRiders(transaction as never, { id: 'order-1', reference: 'PR-1', deliveryFee: 200 as never }, shop);
    expect(transaction.order.findUnique).toHaveBeenCalledWith({ where: { id: 'order-1' }, select: { deliveryDistanceKm: true } });
  });
});

describe('LiveHubService', () => {
  it('delivers a signal only to that person’s open streams and stops after unsubscribe', () => {
    const hub = new LiveHubService();
    const mine = jest.fn();
    const other = jest.fn();
    const stop = hub.subscribe('me', mine);
    hub.subscribe('someone-else', other);
    expect(hub.publish(['me'], 'notify', { count: 1 })).toBe(1);
    expect(mine).toHaveBeenCalledWith('notify', { count: 1 });
    expect(other).not.toHaveBeenCalled();
    stop();
    expect(hub.publish(['me'], 'notify', {})).toBe(0);
    expect(hub.openStreams()).toBe(1);
  });

  it('closes the oldest stream when a person opens too many', () => {
    const hub = new LiveHubService();
    const first = jest.fn();
    hub.subscribe('me', first);
    for (let i = 0; i < LiveHubService.MAX_STREAMS_PER_USER; i += 1) hub.subscribe('me', jest.fn());
    expect(first).toHaveBeenCalledWith('close', null);
    expect(hub.openStreams()).toBe(LiveHubService.MAX_STREAMS_PER_USER);
  });
});

describe('NotificationDispatcherService', () => {
  const row = (over: Partial<ClaimedNotification> = {}): ClaimedNotification => ({ id: 'n', userId: 'rider-1', title: 'Nearby delivery available', body: 'Order PR-1 is ready', audience: 'RIDER', ...over });

  function setup(configured: boolean, devices: { userId: string; token: string; app: string; platform?: string }[] = [], iosConfigured = false) {
    const hub = new LiveHubService();
    const signal = jest.fn();
    hub.subscribe('rider-1', signal);
    const push = { isConfigured: () => configured, send: jest.fn().mockResolvedValue([]) };
    const apns = { isConfigured: () => iosConfigured, send: jest.fn().mockResolvedValue([]) };
    const prisma = {
      deviceToken: { findMany: jest.fn().mockResolvedValue(devices), deleteMany: jest.fn() },
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
    };
    const dispatcher = new NotificationDispatcherService(prisma as unknown as PrismaService, hub, push as unknown as PushService, apns as unknown as ApnsService);
    return { dispatcher, prisma, push, apns, signal };
  }

  it('refreshes the open app right away even when phone push is not set up', async () => {
    const { dispatcher, push, signal } = setup(false);
    await dispatcher.deliver([row()]);
    expect(signal).toHaveBeenCalledWith('notify', { count: 1 });
    expect(push.send).not.toHaveBeenCalled();
  });

  it('pushes to the rider’s phone for a rider alert but not to their customer-app install', async () => {
    const { dispatcher, push } = setup(true, [
      { userId: 'rider-1', token: 'rider-phone-token-aaaaaaaa', app: 'rider' },
      { userId: 'rider-1', token: 'customer-phone-token-bbbbbbb', app: 'customer' },
    ]);
    await dispatcher.deliver([row()]);
    expect(push.send).toHaveBeenCalledTimes(1);
    expect(push.send).toHaveBeenCalledWith(['rider-phone-token-aaaaaaaa'], { title: 'Nearby delivery available', body: 'Order PR-1 is ready', data: { notificationId: 'n' } });
  });

  it('sends general notifications to every app the person uses', async () => {
    const { dispatcher, push } = setup(true, [
      { userId: 'rider-1', token: 'rider-phone-token-aaaaaaaa', app: 'rider' },
      { userId: 'rider-1', token: 'customer-phone-token-bbbbbbb', app: 'customer' },
    ]);
    await dispatcher.deliver([row({ audience: null, title: 'Order accepted' })]);
    expect(push.send).toHaveBeenCalledWith(['rider-phone-token-aaaaaaaa', 'customer-phone-token-bbbbbbb'], expect.objectContaining({ title: 'Order accepted' }));
  });

  it('folds a burst into one summary and forgets tokens the push service rejects', async () => {
    const { dispatcher, prisma, push } = setup(true, [{ userId: 'rider-1', token: 'dead-phone-token-ccccccccc', app: 'rider' }]);
    push.send.mockResolvedValue(['dead-phone-token-ccccccccc']);
    await dispatcher.deliver([row({ id: '1' }), row({ id: '2' }), row({ id: '3' }), row({ id: '4' })]);
    expect(push.send).toHaveBeenCalledTimes(1);
    expect(push.send).toHaveBeenCalledWith(['dead-phone-token-ccccccccc'], { title: 'Tabibi', body: 'You have 4 new updates.', data: {} });
    expect(prisma.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { token: { in: ['dead-phone-token-ccccccccc'] } } });
  });

  it('sends iPhones through Apple and Android phones through Firebase', async () => {
    const { dispatcher, push, apns, prisma } = setup(true, [
      { userId: 'rider-1', token: 'android-phone-token-aaaaaaaa', app: 'rider', platform: 'android' },
      { userId: 'rider-1', token: 'ab'.repeat(32), app: 'rider', platform: 'ios' },
    ], true);
    apns.send.mockResolvedValue(['ab'.repeat(32)]);
    await dispatcher.deliver([row()]);
    expect(push.send).toHaveBeenCalledWith(['android-phone-token-aaaaaaaa'], expect.objectContaining({ data: { notificationId: 'n' } }));
    expect(apns.send).toHaveBeenCalledWith([expect.objectContaining({ token: 'ab'.repeat(32), app: 'rider' })], expect.objectContaining({ title: 'Nearby delivery available' }));
    expect(prisma.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { token: { in: ['ab'.repeat(32)] } } });
  });

  it('pushes to iPhones when only Apple is set up', async () => {
    const { dispatcher, apns } = setup(false, [{ userId: 'rider-1', token: 'cd'.repeat(32), app: 'rider', platform: 'ios' }], true);
    await dispatcher.deliver([row()]);
    expect(apns.send).toHaveBeenCalledTimes(1);
  });

  it('claims new notifications on each tick and sends them', async () => {
    const { dispatcher, prisma, signal } = setup(false);
    prisma.$queryRaw.mockResolvedValue([row()]);
    expect(await dispatcher.tick()).toBe(1);
    expect(signal).toHaveBeenCalled();
    prisma.$queryRaw.mockResolvedValue([]);
    expect(await dispatcher.tick()).toBe(0);
  });
});

describe('PushService (Firebase Cloud Messaging)', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const account = JSON.stringify({ project_id: 'quickdoc-test', client_email: 'push@quickdoc-test.iam.gserviceaccount.com', private_key: privateKey });
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; delete process.env.FCM_SERVICE_ACCOUNT_JSON; });

  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it('does nothing without credentials', async () => {
    const push = new PushService();
    expect(push.isConfigured()).toBe(false);
    global.fetch = jest.fn() as never;
    expect(await push.send(['token-aaaaaaaaaaaaaaaaaaaa'], { title: 'a', body: 'b' })).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('accepts the service account as JSON or base64, signs in once, and sends a high-priority message', async () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = Buffer.from(account).toString('base64');
    const push = new PushService();
    expect(push.isConfigured()).toBe(true);
    const fetchMock = jest.fn((url: string, _init?: { body?: string }) => (url.includes('oauth2') ? json({ access_token: 'access-1', expires_in: 3600 }) : json({ name: 'ok' })));
    global.fetch = fetchMock as never;
    await push.send(['token-one-aaaaaaaaaaaaaaaaaaa', 'token-two-aaaaaaaaaaaaaaaaaaa'], { title: 'Nearby delivery available', body: 'Order PR-1' });
    const urls = fetchMock.mock.calls.map((call) => call[0] as string);
    expect(urls.filter((url) => url.includes('oauth2'))).toHaveLength(1); // access token is cached
    expect(urls.filter((url) => url.includes('/projects/quickdoc-test/messages:send'))).toHaveLength(2);
    const sendCall = fetchMock.mock.calls.find((call) => call[0].includes('messages:send'))!;
    const sent = JSON.parse(sendCall[1]?.body ?? '{}').message;
    expect(sent.android.priority).toBe('HIGH');
    expect(sent.android.notification.channel_id).toBe('tabibi-alerts');
    expect(sent.notification).toEqual({ title: 'Nearby delivery available', body: 'Order PR-1' });
  });

  it('reports tokens that are no longer registered so they can be removed', async () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = account;
    const push = new PushService();
    global.fetch = jest.fn((url: string) => (url.includes('oauth2')
      ? json({ access_token: 'a', expires_in: 3600 })
      : json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, 404))) as never;
    expect(await push.send(['gone-token-aaaaaaaaaaaaaaaaaa'], { title: 'a', body: 'b' })).toEqual(['gone-token-aaaaaaaaaaaaaaaaaa']);
  });

  it('refreshes the access token once if Google rejects it as expired', async () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = account;
    const push = new PushService();
    let sends = 0;
    global.fetch = jest.fn((url: string) => {
      if (url.includes('oauth2')) return json({ access_token: `a${Math.random()}`, expires_in: 3600 });
      sends += 1;
      return sends === 1 ? json({ error: { status: 'UNAUTHENTICATED' } }, 401) : json({ name: 'ok' });
    }) as never;
    expect(await push.send(['token-aaaaaaaaaaaaaaaaaaaaaa'], { title: 'a', body: 'b' })).toEqual([]);
    expect(sends).toBe(2);
  });
});
