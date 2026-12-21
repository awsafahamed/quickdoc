/**
 * Bridge to the Tabibi iOS/Android apps (Capacitor). In a normal browser every function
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

const DENIED = 'Location access is off for Tabibi. Turn it on in your phone’s Settings → Tabibi → Location.';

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
      backgroundMessage: options.notificationText ?? 'Tabibi is sharing your location for an active delivery.',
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
 * (lk.tabibi.<app>://auth?google_code=…). On the web it is a normal redirect.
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

/**
 * Phone push notifications (Firebase Cloud Messaging), so alerts arrive even when the app is closed.
 * The push plugin is only part of builds made with Firebase configured; without it this returns
 * 'unavailable' and the app keeps updating live while it is open.
 */
const PUSH_TOKEN_KEY = 'tabibi-push-token';
let pushListening = false;

let openHandler: ((data: Record<string, string>) => void) | null = null;

/** `onOpen` runs when the person taps an alert (also when the tap launched the app). */
export async function registerForPush(apiBase: string, app: 'customer' | 'rider', getAccessToken: () => string | null, onOpen?: (data: Record<string, string>) => void): Promise<'registered' | 'denied' | 'unavailable'> {
  if (onOpen) openHandler = onOpen;
  const cap = bridge();
  if (!cap?.nativePromise || !cap.nativeCallback || !hasPlugin('PushNotifications')) return 'unavailable';
  const platform = nativePlatform();
  if (platform === 'web') return 'unavailable';
  const base = apiBase.replace(/\/+$/, '');
  const send = (path: string, body: unknown) => {
    const token = getAccessToken();
    if (!token) return Promise.resolve();
    return fetch(`${base}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(() => undefined).catch(() => undefined);
  };
  try {
    if (!pushListening) {
      pushListening = true;
      cap.nativeCallback<{ value: string }>('PushNotifications', 'addListener', { eventName: 'registration' }, (event) => {
        if (!event?.value) return;
        try { window.localStorage.setItem(PUSH_TOKEN_KEY, event.value); } catch { /* storage unavailable */ }
        void send('/devices', { token: event.value, platform, app });
      });
      // A push that arrives while the app is open just triggers an immediate refresh.
      cap.nativeCallback('PushNotifications', 'addListener', { eventName: 'pushNotificationReceived' }, () => window.dispatchEvent(new Event('tabibi-live')));
      cap.nativeCallback('PushNotifications', 'addListener', { eventName: 'registrationError' }, () => undefined);
      // Tapping an alert opens the matching screen (the plugin keeps the tap that launched the app until this listens).
      cap.nativeCallback<{ notification?: { title?: string; data?: Record<string, string> } }>('PushNotifications', 'addListener', { eventName: 'pushNotificationActionPerformed' }, (event) => {
        window.dispatchEvent(new Event('tabibi-live'));
        const data = event?.notification?.data ?? {};
        openHandler?.({ ...data, title: data.title ?? event?.notification?.title ?? '' });
      });
    }
    let permission = await cap.nativePromise<{ receive: string }>('PushNotifications', 'checkPermissions');
    if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
      permission = await cap.nativePromise<{ receive: string }>('PushNotifications', 'requestPermissions');
    }
    if (permission.receive !== 'granted') return 'denied';
    if (platform === 'android') {
      // High importance = sound and a pop-up banner. Matches the channel the server sends to.
      await cap.nativePromise('PushNotifications', 'createChannel', { id: 'tabibi-alerts', name: 'Orders and deliveries', description: 'New delivery requests, order updates and messages', importance: 5, visibility: 1, vibration: true, lights: true }).catch(() => undefined);
    }
    await cap.nativePromise('PushNotifications', 'register');
    return 'registered';
  } catch {
    return 'unavailable';
  }
}

/** Stop alerts for the person who is signing out of this phone. */
export async function unregisterPush(apiBase: string, accessToken: string | null): Promise<void> {
  let token: string | null = null;
  try { token = window.localStorage.getItem(PUSH_TOKEN_KEY); } catch { /* storage unavailable */ }
  if (!token) return;
  try {
    if (accessToken) await fetch(`${apiBase.replace(/\/+$/, '')}/devices/unregister`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    window.localStorage.removeItem(PUSH_TOKEN_KEY);
  } catch { /* offline: the server drops dead tokens by itself */ }
}

/* ── Fingerprint / face sign-in ──────────────────────────────────────────
 * The app keeps a long-lived "device token" in the phone's secure storage (Android Keystore /
 * iOS Keychain). It is released only after a biometric check and exchanged for a normal session. */
const BIOMETRIC_SERVER = (app: 'customer' | 'rider') => `lk.tabibi.${app}`;
const BIOMETRY_ANY = 2;

/** True when this is the phone app and the phone has a fingerprint or face enrolled. */
export async function biometricSupported(): Promise<boolean> {
  const cap = bridge();
  if (!cap || !hasPlugin('NativeBiometric')) return false;
  try { return Boolean((await cap.nativePromise!<{ isAvailable: boolean }>('NativeBiometric', 'isAvailable', { useFallback: false })).isAvailable); } catch { return false; }
}

export async function biometricEnabled(app: 'customer' | 'rider'): Promise<boolean> {
  const cap = bridge();
  if (!cap || !hasPlugin('NativeBiometric')) return false;
  try { return Boolean((await cap.nativePromise!<{ isSaved: boolean }>('NativeBiometric', 'isCredentialsSaved', { server: BIOMETRIC_SERVER(app) })).isSaved); } catch { return false; }
}

/** Asks the server for a device token and stores it behind the phone's biometric lock. */
export async function enableBiometricSignIn(app: 'customer' | 'rider', apiBase: string, accessToken: string): Promise<boolean> {
  const cap = bridge();
  if (!cap || !hasPlugin('NativeBiometric')) return false;
  try {
    const response = await fetch(`${apiBase.replace(/\/+$/, '')}/auth/biometric/enroll`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } });
    if (!response.ok) return false;
    const { data } = await response.json() as { data: { deviceToken: string } };
    await cap.nativePromise!('NativeBiometric', 'setCredentials', { username: 'tabibi', password: data.deviceToken, server: BIOMETRIC_SERVER(app), accessControl: BIOMETRY_ANY });
    return true;
  } catch { return false; }
}

export async function disableBiometricSignIn(app: 'customer' | 'rider', apiBase: string): Promise<void> {
  const cap = bridge();
  if (!cap || !hasPlugin('NativeBiometric')) return;
  try {
    const saved = await cap.nativePromise!<{ password?: string }>('NativeBiometric', 'getCredentials', { server: BIOMETRIC_SERVER(app) }).catch(() => null);
    if (saved?.password) void fetch(`${apiBase.replace(/\/+$/, '')}/auth/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: saved.password }) }).catch(() => undefined);
    await cap.nativePromise!('NativeBiometric', 'deleteCredentials', { server: BIOMETRIC_SERVER(app) });
  } catch { /* nothing stored */ }
}

export type BiometricSession = { accessToken: string; refreshToken: string; user: { email: string; roles: string[] } };

/** Shows the fingerprint / face prompt and, if it passes, signs in. Returns null if cancelled or expired. */
export async function biometricSignIn(app: 'customer' | 'rider', apiBase: string): Promise<BiometricSession | null> {
  const cap = bridge();
  if (!cap || !hasPlugin('NativeBiometric')) return null;
  try {
    const stored = await cap.nativePromise!<{ password: string }>('NativeBiometric', 'getSecureCredentials', { server: BIOMETRIC_SERVER(app), reason: 'Sign in to Tabibi', title: 'Sign in to Tabibi', subtitle: 'Use your fingerprint or face' });
    const response = await fetch(`${apiBase.replace(/\/+$/, '')}/auth/biometric/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceToken: stored.password }) });
    if (!response.ok) {
      if (response.status === 401) await cap.nativePromise!('NativeBiometric', 'deleteCredentials', { server: BIOMETRIC_SERVER(app) }).catch(() => undefined);
      return null;
    }
    const { data } = await response.json() as { data: BiometricSession & { deviceToken: string } };
    await cap.nativePromise!('NativeBiometric', 'setCredentials', { username: 'tabibi', password: data.deviceToken, server: BIOMETRIC_SERVER(app), accessControl: BIOMETRY_ANY });
    return data;
  } catch { return null; }
}
