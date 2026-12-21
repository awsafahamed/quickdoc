import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, constants, type ClientHttp2Session } from 'node:http2';
import type { PushMessage } from './push.service';

type ApnsConfig = { key: KeyObject; keyId: string; teamId: string; host: string; bundlePrefix: string };

const b64url = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/**
 * Sends iPhone push notifications straight to Apple (APNs, HTTP/2) with a .p8 auth key, with no
 * extra dependency. The iOS apps hand the server an APNs device token (Firebase is Android only).
 * Without APNS_KEY_P8, APNS_KEY_ID and APNS_TEAM_ID it does nothing.
 */
@Injectable()
export class ApnsService implements OnApplicationShutdown {
  private readonly logger = new Logger(ApnsService.name);
  private config: ApnsConfig | null | undefined;
  private jwt: { token: string; issuedAt: number } | null = null;
  private session: ClientHttp2Session | null = null;

  isConfigured(): boolean {
    return this.load() !== null;
  }

  private load(): ApnsConfig | null {
    if (this.config !== undefined) return this.config;
    this.config = null;
    const raw = process.env.APNS_KEY_P8?.trim();
    const keyId = process.env.APNS_KEY_ID?.trim();
    const teamId = process.env.APNS_TEAM_ID?.trim();
    if (!raw || !keyId || !teamId) return null;
    try {
      const pem = raw.includes('BEGIN PRIVATE KEY') ? raw.replace(/\\n/g, '\n') : Buffer.from(raw, 'base64').toString('utf8');
      const sandbox = process.env.APNS_ENVIRONMENT?.trim().toLowerCase() === 'sandbox';
      this.config = {
        key: createPrivateKey(pem),
        keyId,
        teamId,
        host: process.env.APNS_HOST?.trim() || (sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com'),
        bundlePrefix: process.env.APNS_BUNDLE_PREFIX?.trim() || 'lk.tabibi',
      };
    } catch (error) {
      this.logger.error(`APNS_KEY_P8 could not be read: ${error instanceof Error ? error.message : 'invalid'}`);
    }
    return this.config;
  }

  /** Apple accepts a provider token for up to an hour and rejects refreshing it more than every 20 minutes. */
  private providerToken(config: ApnsConfig): string {
    const now = Math.floor(Date.now() / 1000);
    if (this.jwt && now - this.jwt.issuedAt < 45 * 60) return this.jwt.token;
    const unsigned = `${b64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }))}.${b64url(JSON.stringify({ iss: config.teamId, iat: now }))}`;
    const signature = sign('sha256', Buffer.from(unsigned), { key: config.key, dsaEncoding: 'ieee-p1363' });
    this.jwt = { token: `${unsigned}.${b64url(signature)}`, issuedAt: now };
    return this.jwt.token;
  }

  private connection(config: ApnsConfig): ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session;
    const session = connect(config.host);
    session.on('error', (error) => this.logger.warn(`APNs connection error: ${error.message}`));
    session.on('close', () => { if (this.session === session) this.session = null; });
    // Do not keep the process alive just for an idle connection to Apple.
    session.unref();
    session.setTimeout(10 * 60_000, () => session.close());
    this.session = session;
    return session;
  }

  private post(config: ApnsConfig, token: string, app: string, body: string): Promise<{ status: number; reason?: string }> {
    return new Promise((resolve, reject) => {
      const request = this.connection(config).request({
        [constants.HTTP2_HEADER_METHOD]: 'POST',
        [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
        authorization: `bearer ${this.providerToken(config)}`,
        'apns-topic': `${config.bundlePrefix}.${app}`,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
        'content-type': 'application/json',
      });
      let status = 0;
      let text = '';
      request.setTimeout(10_000, () => request.close(constants.NGHTTP2_CANCEL));
      request.on('response', (headers) => { status = Number(headers[constants.HTTP2_HEADER_STATUS]); });
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => { text += chunk; });
      request.on('end', () => {
        let reason: string | undefined;
        try { reason = text ? (JSON.parse(text) as { reason?: string }).reason : undefined; } catch { /* not JSON */ }
        if (!status) reject(new Error('no response from APNs'));
        else resolve({ status, reason });
      });
      request.on('error', reject);
      request.end(body);
    });
  }

  /** Sends one message to each iPhone. Returns the tokens Apple says are no longer valid. */
  async send(devices: { token: string; app: string }[], message: PushMessage): Promise<string[]> {
    const config = this.load();
    if (!config || !devices.length) return [];
    const body = JSON.stringify({
      aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
      ...(message.data ?? {}),
    });
    const invalid: string[] = [];
    const sendOne = async ({ token, app }: { token: string; app: string }) => {
      if (!/^[0-9a-f]{32,200}$/i.test(token)) { invalid.push(token); return; }
      const result = await this.post(config, token, app, body);
      if (result.status === 200) return;
      if (result.status === 410 || result.reason === 'BadDeviceToken' || result.reason === 'Unregistered' || result.reason === 'DeviceTokenNotForTopic') invalid.push(token);
      else {
        if (result.reason === 'ExpiredProviderToken' || result.reason === 'InvalidProviderToken') this.jwt = null;
        this.logger.warn(`iPhone push was not accepted (${result.status} ${result.reason ?? 'unknown'})`);
      }
    };
    for (let index = 0; index < devices.length; index += 10) {
      await Promise.all(devices.slice(index, index + 10).map((device) => sendOne(device).catch((error: unknown) => this.logger.warn(`iPhone push failed: ${error instanceof Error ? error.message : 'unknown error'}`))));
    }
    return invalid;
  }

  onApplicationShutdown(): void {
    this.session?.close();
  }
}
