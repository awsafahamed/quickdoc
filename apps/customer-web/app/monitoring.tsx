'use client';

/**
 * Error monitoring for this portal (Sentry). Off unless NEXT_PUBLIC_SENTRY_DSN is set at build time:
 * then the Sentry code is never downloaded and nothing is sent. When on, it loads after the page is
 * interactive, so it never slows the first paint. Inside the iOS/Android apps the same code runs, and
 * events are tagged shell=app so app and website problems can be told apart.
 *
 * Privacy: no email, phone, IP, cookies, request bodies or query strings are sent; URLs are trimmed
 * to their path.
 */
import { useEffect } from 'react';

type SentryBrowser = typeof import('@sentry/browser');

const PORTAL = 'customer';
let loading: Promise<SentryBrowser | null> | null = null;

const stripQuery = (url?: string) => (url ? url.split('?')[0].split('#')[0] : url);

function load(): Promise<SentryBrowser | null> {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || typeof window === 'undefined') return Promise.resolve(null);
  loading ??= import('@sentry/browser').then((Sentry) => {
    Sentry.init({
      dsn,
      environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
      release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
      sendDefaultPii: false,
      // Errors only; no performance tracing or session replay.
      tracesSampleRate: 0,
      // Noise from browser extensions and harmless browser quirks.
      denyUrls: [/^chrome-extension:\/\//i, /^moz-extension:\/\//i, /^safari-(web-)?extension:\/\//i],
      ignoreErrors: ['ResizeObserver loop limit exceeded', 'ResizeObserver loop completed with undelivered notifications', 'AbortError', 'The user aborted a request'],
      initialScope: { tags: { portal: PORTAL, shell: document.documentElement.dataset.shell ?? 'web', platform: document.documentElement.dataset.platform ?? 'browser' } },
      beforeSend(event) {
        if (event.request) {
          event.request.url = stripQuery(event.request.url);
          delete event.request.query_string;
          delete event.request.cookies;
          delete event.request.headers;
        }
        delete event.user;
        return event;
      },
      beforeBreadcrumb(crumb) {
        if (crumb.data && typeof crumb.data.url === 'string') crumb.data.url = stripQuery(crumb.data.url);
        if (crumb.category === 'navigation' && crumb.data) {
          if (typeof crumb.data.from === 'string') crumb.data.from = stripQuery(crumb.data.from);
          if (typeof crumb.data.to === 'string') crumb.data.to = stripQuery(crumb.data.to);
        }
        // Typed text never leaves the device.
        if (crumb.category === 'ui.input') return null;
        return crumb;
      },
    });
    return Sentry;
  }).catch(() => null);
  return loading;
}

/** Report an error that was caught (and shown to the person) but should still be investigated. */
export function reportError(error: unknown, extra?: Record<string, unknown>) {
  void load().then((Sentry) => Sentry?.captureException(error, extra ? { extra } : undefined));
}

/** Mount once in the root layout. Renders nothing. */
export function Monitoring() {
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
    const start = () => void load();
    // After the page settles, so monitoring never competes with the first render.
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(start, { timeout: 4000 });
    else setTimeout(start, 1500);
  }, []);
  return null;
}
