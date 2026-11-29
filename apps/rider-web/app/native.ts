/**
 * Bridge to the QuickDoc iOS/Android apps (Capacitor). In a normal browser every function
 * falls back to the web APIs, so the same code serves the website and the apps.
 * The native bridge is injected by the app shell; no Capacitor packages are bundled here.
 */
type NativeBridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  PluginHeaders?: { name: string }[];
  nativePromise?: <T>(plugin: string, method: string, options?: unknown) => Promise<T>;
  nativeCallback?: <T>(plugin: string, method: string, options: unknown, callback: (result: T | null, error?: { message?: string; code?: string }) => void) => string;
};

export type Position = { latitude: number; longitude: number; accuracy?: number | null; heading?: number | null; speed?: number | null };

function bridge(): NativeBridge | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: NativeBridge }).Capacitor;
  return cap?.isNativePlatform?.() ? cap : null;
}

export function isNativeApp(): boolean {
  return Boolean(bridge());
}

export function nativePlatform(): 'ios' | 'android' | 'web' {
  const platform = bridge()?.getPlatform?.();
  return platform === 'ios' || platform === 'android' ? platform : 'web';
}

function hasPlugin(name: string): boolean {
  const cap = bridge();
  return Boolean(cap?.nativePromise && (cap.PluginHeaders ?? []).some((plugin) => plugin.name === name));
}

const DENIED = 'Location access is off for QuickDoc. Turn it on in your phone’s Settings → QuickDoc → Location.';

/** One location fix, using the phone's GPS in the app and the browser API on the web. */
export async function currentPosition(options: { highAccuracy?: boolean; timeoutMs?: number } = {}): Promise<Position> {
  const cap = bridge();
  if (cap && hasPlugin('Geolocation')) {
    try {
      const permission = await cap.nativePromise!<{ location: string }>('Geolocation', 'checkPermissions');
      if (permission.location !== 'granted') {
        const asked = await cap.nativePromise!<{ location: string }>('Geolocation', 'requestPermissions', { permissions: ['location'] });
        if (asked.location !== 'granted') throw new Error(DENIED);
      }
      const result = await cap.nativePromise!<{ coords: Position }>('Geolocation', 'getCurrentPosition', { enableHighAccuracy: options.highAccuracy ?? true, timeout: options.timeoutMs ?? 15000, maximumAge: 30000 });
      return { latitude: result.coords.latitude, longitude: result.coords.longitude, accuracy: result.coords.accuracy, heading: result.coords.heading, speed: result.coords.speed };
    } catch (error) {
      throw error instanceof Error && error.message === DENIED ? error : new Error('Your location could not be found. Check that location is on, then try again.');
    }
  }
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Location is not available in this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, heading: coords.heading, speed: coords.speed }),
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED
        ? 'Location access is blocked. Allow location for this site in your browser settings.'
        : 'Your location could not be found. Try again.')),
      { enableHighAccuracy: options.highAccuracy ?? true, timeout: options.timeoutMs ?? 12000, maximumAge: 60000 },
    );
  });
}

/**
 * Continuous location updates. In the app with `background: true` (riders on a delivery),
 * updates keep coming with the screen off, and Android shows a persistent notification while
 * sharing is on. Returns a function that stops the updates.
 */
export function watchPosition(onPosition: (position: Position) => void, onError: (message: string) => void, options: { background?: boolean; notificationTitle?: string; notificationText?: string } = {}): () => void {
  const cap = bridge();
  if (cap?.nativeCallback && options.background && hasPlugin('BackgroundGeolocation')) {
    let id: string | null = null;
    let stopped = false;
    id = cap.nativeCallback<{ latitude: number; longitude: number; accuracy?: number; bearing?: number | null; speed?: number | null }>('BackgroundGeolocation', 'addWatcher', {
      backgroundTitle: options.notificationTitle ?? 'Sharing your location',
      backgroundMessage: options.notificationText ?? 'QuickDoc is sharing your location for an active delivery.',
      requestPermissions: true,
      stale: false,
      distanceFilter: 10,
    }, (location, error) => {
      if (stopped) return;
      if (error) { onError(error.code === 'NOT_AUTHORIZED' ? DENIED : 'Your location could not be read.'); return; }
      if (location) onPosition({ latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy, heading: location.bearing, speed: location.speed });
    });
    return () => { stopped = true; if (id) void cap.nativePromise!('BackgroundGeolocation', 'removeWatcher', { id }).catch(() => undefined); };
  }
  if (cap?.nativeCallback && hasPlugin('Geolocation')) {
    let stopped = false;
    const id = cap.nativeCallback<{ coords: Position }>('Geolocation', 'watchPosition', { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }, (result, error) => {
      if (stopped) return;
      if (error || !result) { onError(error?.message?.includes('denied') ? DENIED : 'Your location could not be read.'); return; }
      onPosition({ latitude: result.coords.latitude, longitude: result.coords.longitude, accuracy: result.coords.accuracy, heading: result.coords.heading, speed: result.coords.speed });
    });
    return () => { stopped = true; void cap.nativePromise!('Geolocation', 'clearWatch', { id }).catch(() => undefined); };
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError('Location is not available in this browser.');
    return () => undefined;
  }
  const watchId = navigator.geolocation.watchPosition(
    ({ coords }) => onPosition({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, heading: coords.heading, speed: coords.speed }),
    () => onError('Location access is off. Allow location so customers can track deliveries and nearby requests reach you.'),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  );
  return () => navigator.geolocation.clearWatch(watchId);
}

/**
 * Google refuses sign-in inside embedded web views, so in the mobile app the Google page opens in
 * the system browser (Custom Tab / SFSafariViewController) and returns through the app's deep link
 * (lk.quickdoc.<app>://auth?google_code=…). On the web it is a normal redirect.
 * `returnPath` is the page that already knows how to finish sign-in from ?google_code=.
 */
let deepLinkListening = false;
export function startGoogleSignIn(apiBase: string, app: 'customer' | 'rider', returnPath: string) {
  const cap = bridge();
  const base = `${apiBase.replace(/\/+$/, '')}/auth/oauth/google?app=${app}`;
  if (cap?.nativePromise && cap.nativeCallback && hasPlugin('Browser') && hasPlugin('App')) {
    if (!deepLinkListening) {
      deepLinkListening = true;
      cap.nativeCallback<{ url: string }>('App', 'addListener', { eventName: 'appUrlOpen' }, (event) => {
        if (!event?.url) return;
        let link: URL;
        try { link = new URL(event.url); } catch { return; }
        const code = link.searchParams.get('google_code');
        const error = link.searchParams.get('google_error');
        if (!code && !error) return;
        void cap.nativePromise!('Browser', 'close').catch(() => undefined);
        const target = new URL(returnPath, window.location.origin);
        if (code) target.searchParams.set('google_code', code);
        if (error) target.searchParams.set('google_error', error);
        window.location.assign(target.toString());
      });
    }
    void cap.nativePromise('Browser', 'open', { url: `${base}&native=1`, presentationStyle: 'popover' });
    return;
  }
  window.location.assign(base);
}
