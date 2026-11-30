/**
 * Instant updates. Holds one long-lived connection to the API that says "something changed, refresh
 * now" the moment a notification is created (new offer, order status, chat message…). It carries no
 * data itself, so apps just re-run their normal refresh. If the stream is unavailable the apps' own
 * timers still refresh, only a little later.
 *
 * Uses fetch streaming so the access token travels in a header (never in the URL). Reconnects with a
 * short back-off, pauses while the app is in the background, and refreshes straight away on return.
 */
export type LiveOptions = {
  apiBase: string;
  getToken: () => string | null;
  onSignal: () => void;
};

export function startLive({ apiBase, getToken, onSignal }: LiveOptions): () => void {
  const base = apiBase.replace(/\/+$/, '');
  let stopped = false;
  let controller: AbortController | null = null;
  let timer: number | undefined;
  let failures = 0;

  const signal = () => {
    try { onSignal(); } catch { /* a failing refresh must not break the stream */ }
    window.dispatchEvent(new Event('quickdoc-live'));
  };

  const schedule = () => {
    if (stopped) return;
    failures += 1;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void connect(), Math.min(15_000, 1000 * 2 ** Math.min(failures - 1, 4)));
  };

  async function connect() {
    if (stopped || document.visibilityState === 'hidden') return;
    controller?.abort();
    const token = getToken();
    if (!token) { schedule(); return; }
    const mine = new AbortController();
    controller = mine;
    let lastByte = Date.now();
    // The server sends a keep-alive every 20 s; silence for 50 s means a dead connection.
    const watchdog = window.setInterval(() => { if (Date.now() - lastByte > 50_000) mine.abort(); }, 10_000);
    try {
      const response = await fetch(`${base}/live`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, cache: 'no-store', signal: mine.signal });
      if (!response.ok || !response.body) throw new Error(`live ${response.status}`);
      failures = 0;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        lastByte = Date.now();
        buffer += decoder.decode(value, { stream: true });
        let end = buffer.indexOf('\n\n');
        while (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.+)$/m.exec(block)?.[1];
          if (event === 'notify' || event === 'ready') signal();
          end = buffer.indexOf('\n\n');
        }
      }
    } catch { /* reconnect below */ } finally { window.clearInterval(watchdog); }
    if (controller === mine) controller = null;
    if (!stopped && !mine.signal.aborted) schedule();
    else if (!stopped && document.visibilityState === 'visible' && controller === null) schedule();
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      // Back from the background: catch up now and reopen the stream.
      failures = 0;
      window.clearTimeout(timer);
      signal();
      void connect();
    } else {
      controller?.abort();
      controller = null;
      window.clearTimeout(timer);
    }
  };
  const onOnline = () => { failures = 0; window.clearTimeout(timer); void connect(); };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  void connect();

  return () => {
    stopped = true;
    controller?.abort();
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
  };
}
