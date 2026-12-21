/**
 * Error monitoring (Sentry). Off unless SENTRY_DSN is set: then nothing is loaded and nothing is sent.
 *
 * Privacy: request bodies, cookies, auth headers and query strings (which can carry tokens) are
 * stripped before an event leaves the server, and only the account id is attached, never email,
 * phone, IP address, documents, pickup codes or delivery PINs.
 */
type SentryNode = typeof import('@sentry/node');

let sentry: SentryNode | null = null;

const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key', 'proxy-authorization']);

export function monitoringEnabled(): boolean {
  return sentry !== null;
}

type MonitoringEvent = {
  request?: { data?: unknown; cookies?: unknown; query_string?: unknown; url?: string; headers?: Record<string, string> };
  user?: { id?: string | number; [key: string]: unknown };
};

/** Strips anything personal or secret from an event before it is sent. Exported for tests. */
export function scrubEvent<T extends MonitoringEvent>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split('?')[0];
    if (event.request.headers) {
      for (const name of Object.keys(event.request.headers)) {
        if (SENSITIVE_HEADERS.has(name.toLowerCase())) delete event.request.headers[name];
      }
    }
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  return event;
}

/** Call once, before the Nest app is created. Safe to call when SENTRY_DSN is unset. */
export function initMonitoring(): void {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn || sentry) return;
  // Loaded lazily so deployments without a DSN pay nothing for it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Sentry = require('@sentry/node') as SentryNode;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
    release: process.env.SENTRY_RELEASE ?? process.env.RENDER_GIT_COMMIT,
    sendDefaultPii: false,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0),
    initialScope: { tags: { service: 'api' } },
    beforeSend: scrubEvent,
  });
  sentry = Sentry;
}

/** Report an unexpected error. A no-op when monitoring is off. */
export function captureError(error: unknown, context: { userId?: string; method?: string; route?: string; extra?: Record<string, unknown> } = {}): string | undefined {
  if (!sentry) return undefined;
  const Sentry = sentry;
  return Sentry.withScope((scope) => {
    if (context.userId) scope.setUser({ id: context.userId });
    if (context.method) scope.setTag('http.method', context.method);
    if (context.route) scope.setTag('route', context.route);
    if (context.extra) scope.setExtras(context.extra);
    return Sentry.captureException(error);
  });
}

/** Send anything queued before the process exits. */
export async function flushMonitoring(timeoutMs = 2000): Promise<void> {
  if (sentry) await sentry.flush(timeoutMs).catch(() => undefined);
}
