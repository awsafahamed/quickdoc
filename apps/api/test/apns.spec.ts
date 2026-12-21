import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type Http2Server, type IncomingHttpHeaders } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { ApnsService } from '../src/notifications/apns.service';

describe('ApnsService (Apple push for iPhones)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  let server: Http2Server;
  const received: { headers: IncomingHttpHeaders; body: string }[] = [];
  const saved = { ...process.env };

  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => { body += chunk; });
      request.on('end', () => {
        received.push({ headers: request.headers, body });
        const token = String(request.headers[':path']).split('/').pop();
        if (token?.startsWith('dead')) { response.writeHead(410, { 'content-type': 'application/json' }); response.end(JSON.stringify({ reason: 'Unregistered' })); return; }
        response.writeHead(200); response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterAll(async () => {
    process.env = saved;
    await new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => { received.length = 0; });

  function service() {
    process.env.APNS_KEY_P8 = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).toString('base64');
    process.env.APNS_KEY_ID = 'KEY1234567';
    process.env.APNS_TEAM_ID = 'TEAM123456';
    process.env.APNS_HOST = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return new ApnsService();
  }

  it('does nothing without an Apple key', async () => {
    delete process.env.APNS_KEY_P8;
    const apns = new ApnsService();
    expect(apns.isConfigured()).toBe(false);
    expect(await apns.send([{ token: 'ab'.repeat(32), app: 'customer' }], { title: 't', body: 'b' })).toEqual([]);
  });

  it('sends a signed alert to the right app and reports tokens Apple rejects', async () => {
    const apns = service();
    const good = 'ab'.repeat(32);
    const dead = `dead${'0'.repeat(60)}`;
    const invalid = await apns.send([{ token: good, app: 'rider' }, { token: dead, app: 'customer' }, { token: 'not-an-apple-token', app: 'customer' }], { title: 'Nearby delivery available', body: 'Order PR-1', data: { notificationId: 'n1' } });
    expect(invalid.sort()).toEqual([dead, 'not-an-apple-token'].sort());
    expect(received).toHaveLength(2);
    const toRider = received.find((item) => String(item.headers[':path']).endsWith(good))!;
    expect(toRider.headers['apns-topic']).toBe('lk.tabibi.rider');
    expect(toRider.headers['apns-push-type']).toBe('alert');
    expect(JSON.parse(toRider.body)).toEqual({ aps: { alert: { title: 'Nearby delivery available', body: 'Order PR-1' }, sound: 'default' }, notificationId: 'n1' });
    // ES256 provider token signed with the .p8 key, naming the key and team.
    const [header, claims, signature] = String(toRider.headers.authorization).replace('bearer ', '').split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString()).iss).toBe('TEAM123456');
    expect(verify('sha256', Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
    apns.onApplicationShutdown();
  });
});
