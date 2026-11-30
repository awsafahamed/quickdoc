import { Injectable, Logger } from '@nestjs/common';
import { createSign } from 'node:crypto';

export type PushMessage = { title: string; body: string; data?: Record<string, string> };

type ServiceAccount = { projectId: string; clientEmail: string; privateKey: string };

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Android notification channel the apps create (high importance: sound and a heads-up banner). */
export const ALERT_CHANNEL_ID = 'quickdoc-alerts';

const b64url = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/**
 * Sends phone push notifications through Firebase Cloud Messaging (HTTP v1) using a service
 * account, with no extra dependency. Without FCM_SERVICE_ACCOUNT_JSON it does nothing, so the
 * rest of the platform works unchanged (apps still update live while they are open).
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private account: ServiceAccount | null | undefined;
  private cached: { token: string; expiresAt: number } | null = null;

  isConfigured(): boolean {
    return this.load() !== null;
  }

  private load(): ServiceAccount | null {
    if (this.account !== undefined) return this.account;
    const raw = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
    this.account = null;
    if (!raw) return null;
    try {
      const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
      const parsed = JSON.parse(text) as { project_id?: string; client_email?: string; private_key?: string };
      if (!parsed.project_id || !parsed.client_email || !parsed.private_key) throw new Error('project_id, client_email or private_key is missing');
      this.account = { projectId: parsed.project_id, clientEmail: parsed.client_email, privateKey: parsed.private_key.replace(/\\n/g, '\n') };
    } catch (error) {
      this.logger.error(`FCM_SERVICE_ACCOUNT_JSON could not be read: ${error instanceof Error ? error.message : 'invalid'}`);
    }
    return this.account;
  }

  /** One Google sign-in at a time: devices notified together share the same request. */
  private pendingToken: Promise<string> | null = null;

  private accessToken(account: ServiceAccount, forceRefresh = false): Promise<string> {
    const now = Date.now();
    if (!forceRefresh && this.cached && this.cached.expiresAt - 60_000 > now) return Promise.resolve(this.cached.token);
    if (this.pendingToken) return this.pendingToken;
    const request = this.requestAccessToken(account, now).finally(() => { this.pendingToken = null; });
    this.pendingToken = request;
    return request;
  }

  private async requestAccessToken(account: ServiceAccount, now: number): Promise<string> {
    const issuedAt = Math.floor(now / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: account.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + 3600 }))}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(account.privateKey).toString('base64url');
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Google token request failed (${response.status})`);
    const result = await response.json() as { access_token: string; expires_in: number };
    this.cached = { token: result.access_token, expiresAt: now + result.expires_in * 1000 };
    return result.access_token;
  }

  /** Sends one message to each device token. Returns the tokens FCM says are no longer valid. */
  async send(tokens: string[], message: PushMessage): Promise<string[]> {
    const account = this.load();
    if (!account || !tokens.length) return [];
    const invalid: string[] = [];
    const url = `https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`;
    const payload = (token: string) => JSON.stringify({
      message: {
        token,
        notification: { title: message.title, body: message.body },
        data: { ...(message.data ?? {}), title: message.title, body: message.body },
        android: { priority: 'HIGH', ttl: '3600s', notification: { channel_id: ALERT_CHANNEL_ID, sound: 'default', default_vibrate_timings: true } },
        apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } },
      },
    });
    const sendOne = async (token: string) => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const bearer = await this.accessToken(account, attempt > 0);
        const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: payload(token), signal: AbortSignal.timeout(10_000) });
        if (response.ok) return;
        if (response.status === 401 && attempt === 0) continue; // access token expired early: refresh once
        const detail = await response.json().catch(() => null) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } } | null;
        const code = detail?.error?.details?.find((item) => item.errorCode)?.errorCode ?? detail?.error?.status;
        if (code === 'UNREGISTERED' || code === 'NOT_FOUND' || (code === 'INVALID_ARGUMENT' && /registration token/i.test(detail?.error?.message ?? ''))) invalid.push(token);
        else this.logger.warn(`Push was not accepted (${response.status} ${code ?? 'unknown'})`);
        return;
      }
    };
    for (let index = 0; index < tokens.length; index += 10) {
      await Promise.all(tokens.slice(index, index + 10).map((token) => sendOne(token).catch((error: unknown) => this.logger.warn(`Push failed: ${error instanceof Error ? error.message : 'unknown error'}`))));
    }
    return invalid;
  }
}
