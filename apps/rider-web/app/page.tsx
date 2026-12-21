'use client';

import { BiometricOffer, BiometricSetting } from './biometric';
import { PasswordInput } from './password-input';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ThemeToggle } from './theme';
import { LiveMap, type MapMarker } from './live-map';
import { reverseGeocode } from './geocode';
import { biometricEnabled, biometricSignIn, currentPosition, registerForPush, startGoogleSignIn, unregisterPush, watchPosition } from './native';
import { startLive } from './live';
import { confirmDialog, Segmented, toast } from './ui';
import { Bell, Bike, Fingerprint, Check, ChevronRight, Clock, MessageCircle, ClipboardList, FileCheck2, Home, LayoutGrid, LogOut, MapPin, Navigation, Power, Route, ShieldCheck, Star, Timer, User, Wallet, Zap, type LucideIcon } from 'lucide-react';
import { useThemeChoice, type ThemeChoice } from './theme';

type RiderView = 'dashboard' | 'requests' | 'active' | 'history' | 'earnings' | 'profile';
type RiderProfile = {
  status: string;
  phone: string | null;
  vehicleType: string | null;
  registration: string | null;
  licenseNumber?: string | null;
  photoUrl?: string | null;
  RiderAvailability?: { online: boolean } | null;
};
type RiderAssignment = {
  id: string;
  earnings: number | string;
  assignedAt: string;
  Order: {
    id: string;
    reference: string;
    status: string;
    deliveryAddress: unknown;
    instructions?: string | null;
    total?: number | string;
    currency?: string;
    Payment?: { method: string; status: string; amount: number | string } | null;
    Shop?: { name: string; address: string; phone: string; latitude: number | string; longitude: number | string } | null;
    customer?: { name: string; CustomerProfile?: { phone?: string | null } | null } | null;
  };
  DeliveryStatusHistory: { id: string; status: string; reason: string | null; createdAt: string }[];
};
type RiderOffer = {
  id: string;
  distanceKm: number | string;
  earnings: number | string;
  createdAt: string;
  Order: { reference: string; deliveryDistanceKm?: number | string; deliverySpeed?: string; Shop: { name: string; address: string; latitude?: number | string; longitude?: number | string } };
};

type Position = { latitude: number; longitude: number; accuracy?: number; heading?: number | null; speed?: number | null; at: number };
/** Vehicle types a rider can register with. */
const VEHICLE_OPTIONS = [
  { value: 'BICYCLE', label: 'Bicycle' },
  { value: 'BIKE', label: 'Motorbike' },
  { value: 'TUK', label: 'Tuk' },
  { value: 'CAR', label: 'Car' },
];
const VEHICLE_LABELS: Record<string, string> = Object.fromEntries(VEHICLE_OPTIONS.map((option) => [option.value, option.label]));
const ACTIVE_STATUSES = ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'];

function addressPoint(address: unknown): { latitude: number; longitude: number } | null {
  if (!address || typeof address !== 'object') return null;
  const { latitude, longitude } = address as { latitude?: unknown; longitude?: unknown };
  return typeof latitude === 'number' && typeof longitude === 'number' ? { latitude, longitude } : null;
}

function toPoint(latitude: unknown, longitude: unknown) {
  const lat = Number(latitude); const lng = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) ? { latitude: lat, longitude: lng } : null;
}

function kmBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (value: number) => value * Math.PI / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
type RiderNotification = { id: string; title: string; body: string; readAt: string | null; createdAt: string };

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1').replace(/\/+$/, '');

async function riderResponseError(response: Response, fallback: string) {
  try {
    const body = await response.json() as { message?: string | string[]; error?: string };
    const detail = body.message ?? body.error;
    if (Array.isArray(detail)) return detail.join('. ');
    if (typeof detail === 'string' && detail.trim()) return detail;
  } catch {
    return fallback;
  }
  return fallback;
}

async function riderRequest<T>(path: string, options: RequestInit & { bodyData?: unknown } = {}): Promise<T> {
  const token = window.sessionStorage.getItem('rider-access-token');
  if (!token && !window.localStorage.getItem('rider-refresh-token')) throw new Error('Your rider session has expired. Sign in again.');
  const headers = new Headers(options.headers);
  // An empty bearer lets the session interceptor renew the token from the stored refresh token.
  headers.set('Authorization', `Bearer ${token ?? ''}`);
  if (options.bodyData !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    body: options.bodyData === undefined ? options.body : JSON.stringify(options.bodyData),
  });
  const result = await response.json().catch(() => null) as { data?: T; message?: string | string[] } | null;
  if (!response.ok) {
    const message = Array.isArray(result?.message) ? result.message.join(', ') : result?.message;
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return result?.data as T;
}

function getCurrentLocation(): Promise<{ latitude: number; longitude: number }> {
  return currentPosition().catch((error: unknown) => {
    throw new Error(error instanceof Error && /Settings|blocked/.test(error.message) ? error.message : 'Enable location access to receive nearby delivery requests.');
  });
}

function addressText(address: unknown) {
  if (typeof address === 'string') return address;
  if (!address || typeof address !== 'object') return 'Address unavailable';
  const line = (address as { line?: unknown }).line;
  return typeof line === 'string' && line.trim() ? line : 'Address unavailable';
}

/** Someone other than the customer may receive the order; the rider hands over to them. */
function recipientOf(address: unknown): { name?: string; phone?: string } {
  if (!address || typeof address !== 'object') return {};
  const { recipientName, recipientPhone } = address as { recipientName?: unknown; recipientPhone?: unknown };
  return {
    name: typeof recipientName === 'string' && recipientName.trim() ? recipientName : undefined,
    phone: typeof recipientPhone === 'string' && recipientPhone.trim() ? recipientPhone : undefined,
  };
}

const nav: { id: RiderView; label: string; icon: string }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'grid' },
  { id: 'requests', label: 'Delivery requests', icon: 'orders' },
  { id: 'active', label: 'Active delivery', icon: 'route' },
  { id: 'history', label: 'Delivery history', icon: 'history' },
  { id: 'earnings', label: 'Earnings', icon: 'wallet' },
];

const icons: Record<string, LucideIcon> = {
  grid: LayoutGrid, orders: ClipboardList, route: Route, history: Timer, wallet: Wallet, pin: MapPin,
  bell: Bell, home: Home, user: User, logout: LogOut, chevron: ChevronRight,
};
function Icon({ name }: { name: string }) {
  const Glyph = icons[name] ?? LayoutGrid;
  return <Glyph className="nav-icon" strokeWidth={2.2} aria-hidden="true" />;
}

export default function RiderPortal() {
  const [profile, setProfile] = useState<RiderProfile | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [view, setView] = useState<RiderView>('dashboard');
  const [online, setOnline] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [updatingAvailability, setUpdatingAvailability] = useState(false);
  const [assignments, setAssignments] = useState<RiderAssignment[]>([]);
  const [offers, setOffers] = useState<RiderOffer[]>([]);
  const [confirmOffline, setConfirmOffline] = useState(false);
  const [notifications, setNotifications] = useState<RiderNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const loadedOnce = useRef(false);
  const seenOfferIds = useRef<Set<string> | null>(null);
  const seenNotificationIds = useRef<Set<string> | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const lastLocationUpdate = useRef(0);

  useEffect(() => {
    const token = window.sessionStorage.getItem('rider-access-token');
    if (!token && !window.localStorage.getItem('rider-refresh-token')) {
      setCheckingSession(false);
      return;
    }
    fetch(`${API_URL}/riders/me`, { headers: { Authorization: `Bearer ${token ?? ''}` } })
      .then(async (response) => {
        if (!response.ok) throw new Error('Rider session could not be verified.');
        return response.json() as Promise<{ data: RiderProfile }>;
      })
      .then((result) => {
        setProfile(result.data);
        setOnline(result.data.RiderAvailability?.online ?? false);
      })
      .catch(() => {
        window.sessionStorage.removeItem('rider-access-token');
        window.localStorage.removeItem('rider-refresh-token');
        setSessionError('Could not verify your rider account. Please sign in again.');
      })
      .finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    const loadWorkspace = async () => {
      // Background refreshes keep the current numbers on screen (no flicker back to "loading").
      if (!loadedOnce.current) setWorkspaceLoading(true);
      setWorkspaceError('');
      try {
        const [nextNotifications, nextAssignments, nextOffers] = await Promise.all([
          riderRequest<RiderNotification[]>('/riders/me/notifications'),
          profile.status === 'APPROVED'
            ? riderRequest<RiderAssignment[]>('/riders/me/assignments')
            : Promise.resolve([]),
          profile.status === 'APPROVED'
            ? riderRequest<RiderOffer[]>('/riders/me/offers')
            : Promise.resolve([]),
        ]);
        if (!active) return;
        // Announce what arrived since the last refresh: new delivery requests first, then notifications.
        const seenOffers = seenOfferIds.current;
        const newOffers = seenOffers ? nextOffers.filter((offer) => !seenOffers.has(offer.id)) : [];
        seenOfferIds.current = new Set(nextOffers.map((offer) => offer.id));
        const seenNotes = seenNotificationIds.current;
        const newNotes = seenNotes ? nextNotifications.filter((item) => !item.readAt && !seenNotes.has(item.id)) : [];
        seenNotificationIds.current = new Set(nextNotifications.map((item) => item.id));
        if (newOffers.length) {
          const best = newOffers[0];
          toast({ title: newOffers.length === 1 ? `New request · LKR ${Number(best.earnings).toFixed(0)}` : `${newOffers.length} new delivery requests`, body: `Pickup at ${best.Order.Shop.name}`, action: { label: 'View', onClick: () => setView('requests') } });
          navigator.vibrate?.([180, 90, 180]);
          playChime();
        } else if (newNotes.length) {
          toast({ title: newNotes[0].title, body: newNotes[0].body, action: { label: 'View', onClick: () => setNotificationsOpen(true) } });
          navigator.vibrate?.(120);
        }
        loadedOnce.current = true;
        setNotifications(nextNotifications);
        setAssignments(nextAssignments);
        setOffers(nextOffers);
      } catch (caught) {
        if (active) setWorkspaceError(caught instanceof Error ? caught.message : 'Rider workspace could not be loaded.');
      } finally {
        if (active) setWorkspaceLoading(false);
      }
    };
    void loadWorkspace();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadWorkspace();
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [profile, reloadKey]);

  // Instant updates: a new delivery request or order change refreshes the workspace within a second,
  // and the phone gets a push alert even when the app is closed.
  const signedIn = Boolean(profile);
  useEffect(() => {
    if (!signedIn) return;
    const getToken = () => window.sessionStorage.getItem('rider-access-token');
    // Tapping an alert opens the screen it is about: a new delivery request, or the current delivery.
    void registerForPush(API_URL, 'rider', getToken, (data) => {
      setNotificationsOpen(false);
      setView(/delivery available|delivery request/i.test(data.title ?? '') ? 'requests' : 'active');
    });
    return startLive({ apiBase: API_URL, getToken, onSignal: () => setReloadKey((key) => key + 1) });
  }, [signedIn]);

  const [position, setPosition] = useState<Position | null>(null);
  // Street address at the rider's position, refreshed when they move ~300 m or every 3 minutes.
  const [hereAddress, setHereAddress] = useState('');
  const lastLookup = useRef<{ at: number; latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    if (!position) return;
    const previous = lastLookup.current;
    if (previous && kmBetween(previous, position) < 0.3 && Date.now() - previous.at < 180000) return;
    lastLookup.current = { at: Date.now(), latitude: position.latitude, longitude: position.longitude };
    reverseGeocode(position.latitude, position.longitude).then((found) => setHereAddress(found.formattedAddress)).catch(() => undefined);
  }, [position]);
  const [sharing, setSharing] = useState<'off' | 'live' | 'error'>('off');
  const activeAssignment = assignments.find((item) => ACTIVE_STATUSES.includes(item.Order.status));
  const lastSent = useRef<{ at: number; latitude: number; longitude: number } | null>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeAssignment?.id ?? null;

  // One GPS watcher: keeps the rider's availability fresh while online and streams live
  // location for the active delivery so the customer, shop and Tabibi can follow it.
  useEffect(() => {
    if (!profile || (!online && !activeAssignment)) { setSharing('off'); return; }
    // In the app this keeps working with the screen off while a delivery is active.
    const stopWatching = watchPosition((coords) => {
      const now = Date.now();
      const next: Position = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy ?? undefined, heading: coords.heading, speed: coords.speed, at: now };
      setPosition(next);
      setAvailabilityError('');
      const assignmentId = activeIdRef.current;
      if (assignmentId) {
        const previous = lastSent.current;
        const moved = previous ? kmBetween(previous, next) * 1000 : Infinity;
        if (!previous || now - previous.at >= 8000 || moved >= 20) {
          lastSent.current = { at: now, latitude: next.latitude, longitude: next.longitude };
          void riderRequest(`/riders/assignments/${encodeURIComponent(assignmentId)}/location`, {
            method: 'POST',
            bodyData: {
              latitude: next.latitude,
              longitude: next.longitude,
              ...(Number.isFinite(coords.accuracy) ? { accuracy: coords.accuracy } : {}),
              ...(typeof coords.heading === 'number' && Number.isFinite(coords.heading) ? { heading: coords.heading } : {}),
              ...(typeof coords.speed === 'number' && Number.isFinite(coords.speed) ? { speed: coords.speed } : {}),
            },
          }).then(() => setSharing('live')).catch(() => setSharing('error'));
        }
      } else {
        setSharing('off');
      }
      if (online && now - lastLocationUpdate.current >= 60000) {
        lastLocationUpdate.current = now;
        void riderRequest('/riders/availability', {
          method: 'POST',
          bodyData: { online: true, latitude: next.latitude, longitude: next.longitude },
        }).catch(() => {
          setAvailabilityError('Your location could not be refreshed. New nearby requests may not reach you until location is available.');
        });
      }
    }, (message) => {
      setSharing('error');
      setAvailabilityError(message);
    }, {
      background: true,
      notificationTitle: activeAssignment ? 'Delivery in progress' : 'You are online',
      notificationText: activeAssignment ? 'Sharing your location with the customer.' : 'Sharing your location so nearby deliveries reach you.',
    });
    return stopWatching;
  }, [online, profile, Boolean(activeAssignment)]);

  const toggleAvailability = async () => {
    if (updatingAvailability) return;
    if (online && activeAssignment && !confirmOffline) { setConfirmOffline(true); return; }
    setConfirmOffline(false);
    setAvailabilityError('');
    setUpdatingAvailability(true);
    try {
      const location = online ? undefined : await getCurrentLocation();
      const availability = await riderRequest<{ online: boolean }>('/riders/availability', {
        method: 'POST',
        bodyData: { online: !online, ...location },
      });
      setOnline(availability.online);
      setProfile((current) => current ? {
        ...current,
        RiderAvailability: { online: availability.online },
      } : current);
    } catch (caught) {
      setAvailabilityError(caught instanceof Error ? caught.message : 'Availability could not be updated.');
    } finally {
      setUpdatingAvailability(false);
    }
  };

  const markNotificationRead = async (notificationId: string) => {
    try {
      await riderRequest(`/riders/me/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'PATCH' });
      setNotifications((current) => current.map((item) =>
        item.id === notificationId ? { ...item, readAt: new Date().toISOString() } : item,
      ));
    } catch (caught) {
      setWorkspaceError(caught instanceof Error ? caught.message : 'Notification could not be updated.');
    }
  };

  const signOut = async () => {
    const refreshToken = window.localStorage.getItem('rider-refresh-token');
    let signOutError = '';
    // Stop alerts for this phone before the sign-in is removed.
    await unregisterPush(API_URL, window.sessionStorage.getItem('rider-access-token'));
    try {
      if (refreshToken) {
        await riderRequest('/auth/logout', { method: 'POST', bodyData: { refreshToken } });
      }
    } catch (caught) {
      signOutError = caught instanceof Error ? `Signed out here, but the server session could not be revoked: ${caught.message}` : 'Signed out here, but the server session could not be revoked.';
    } finally {
      window.sessionStorage.removeItem('rider-access-token');
      window.localStorage.removeItem('rider-refresh-token');
      setProfile(null);
      setAssignments([]);
      setOffers([]);
      setSessionError(signOutError);
    }
  };

  if (checkingSession) {
    return <main className="rider-registration"><p>Checking your rider account…</p></main>;
  }

  if (!profile) {
    return <RiderRegistration initialError={sessionError} onRegistered={(nextProfile) => {
      setProfile(nextProfile);
      setOnline(nextProfile.RiderAvailability?.online ?? false);
      setSessionError('');
    }} />;
  }

  return (
    <div className="rider-shell">
      <BiometricOffer />
      {mobileOpen && <button className="mobile-backdrop" aria-label="Close navigation" type="button" onClick={() => setMobileOpen(false)} />}
      <aside className={`rider-sidebar ${mobileOpen ? 'rider-sidebar--open' : ''}`}>
        <div className="brand"><img src="/logo/tabibi-logo.svg" alt="tabibi" /></div>
        <div className="sidebar__label">Rider workspace</div>
        <nav>{nav.map((item) => <button className={view === item.id ? 'active' : ''} key={item.id} type="button" onClick={() => { setView(item.id); setMobileOpen(false); }}><Icon name={item.icon} /><span>{item.label}</span></button>)}</nav>
        <button className="rider-profile" type="button" onClick={() => setView('profile')}><span className="rider-avatar">{profile.phone?.slice(-2) ?? 'RD'}</span><span><strong>Rider account</strong><small>{profile.phone ?? 'Update your contact details'}</small></span></button>
      </aside>
      <main className="rider-main">
        <header className="topbar"><button className="rider-menu" type="button" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><span /><span /><span /></button><div className="breadcrumb"><span>Rider workspace</span><b>›</b><strong>{nav.find((item) => item.id === view)?.label ?? 'My profile'}</strong></div><div className="app-title">{view === 'dashboard' ? <><img className="app-title__lockup" src="/logo/tabibi-logo.svg" alt="Tabibi" /><b className="app-title__tag">Rider</b></> : <><img src="/logo/tabibi-mark.svg" alt="" aria-hidden="true" /><strong>{nav.find((item) => item.id === view)?.label ?? 'Account'}</strong></>}</div><div className="topbar__actions"><ThemeToggle /><div className="rider-notifications"><button className="notification-button" type="button" aria-label={`Notifications${notifications.some((item) => !item.readAt) ? ', unread' : ''}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}><Icon name="bell" />{notifications.some((item) => !item.readAt) && <span />}</button>{notificationsOpen && <div className="rider-notification-panel" role="region" aria-label="Notifications"><strong>Notifications</strong>{notifications.length ? notifications.map((item) => <button key={item.id} type="button" className={item.readAt ? 'read' : ''} onClick={() => { if (!item.readAt) void markNotificationRead(item.id); }}><span>{item.title}<time>{new Date(item.createdAt).toLocaleString()}</time></span><small>{item.body}</small></button>) : <p>You’re all caught up.</p>}</div>}</div><button className="availability-button" type="button" aria-pressed={online} disabled={updatingAvailability || (profile.status !== 'APPROVED' && !online)} onClick={toggleAvailability}><i className={online ? 'online' : ''} />{updatingAvailability ? 'Updating…' : online ? 'Online' : profile.status === 'APPROVED' ? 'Offline' : 'Pending approval'}</button><button className="rider-sign-out" type="button" onClick={() => void signOut()}>Sign out</button></div></header>
        {workspaceError && <p className="registration-error rider-workspace-error" role="alert">{workspaceError}<button type="button" onClick={() => setReloadKey((key) => key + 1)}>Retry</button></p>}
        {availabilityError && <p className="registration-error" role="alert">{availabilityError}</p>}
        {view === 'dashboard' && <Dashboard position={position} online={online} hereAddress={hereAddress} status={profile.status} assignments={assignments} offers={offers} loading={workspaceLoading} onToggleOnline={toggleAvailability} onNavigate={setView} />}
        {view === 'requests' && <RequestsPage offers={offers} assignments={assignments} loading={workspaceLoading} position={position} onUpdated={() => setReloadKey((key) => key + 1)} onOpenActive={() => setView('active')} />}
        {view === 'active' && <ActiveDeliveryPage assignments={assignments} position={position} sharing={sharing} onUpdated={() => setReloadKey((key) => key + 1)} />}
        {view === 'history' && <HistoryPage assignments={assignments} loading={workspaceLoading} />}
        {view === 'earnings' && <EarningsPage />}
        {view === 'profile' && <ProfilePage profile={profile} onSaved={(updated) => setProfile((current) => current ? { ...updated, RiderAvailability: current.RiderAvailability } : updated)} onSignOut={() => void signOut()} onHistory={() => setView('history')} />}
      </main>
      {confirmOffline && <div className="confirm-layer" role="presentation" onClick={() => setConfirmOffline(false)}>
        <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="offline-title" onClick={(event) => event.stopPropagation()}>
          <h2 id="offline-title">Go offline?</h2>
          <p>You have a delivery in progress. Going offline stops new requests and customers may lose your live location.</p>
          <div><button type="button" className="confirm-card__stay" autoFocus onClick={() => setConfirmOffline(false)}>Stay online</button><button type="button" className="confirm-card__leave" onClick={() => void toggleAvailability()}>Go offline</button></div>
        </div>
      </div>}
      <nav className="bottom-nav" aria-label="Primary">
        {([
          { id: 'dashboard', label: 'Home', icon: 'home', badge: 0 },
          { id: 'requests', label: 'Requests', icon: 'orders', badge: offers.length },
          { id: 'active', label: 'Active', icon: 'route', badge: assignments.filter((item) => ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(item.Order.status)).length },
          { id: 'earnings', label: 'Earnings', icon: 'wallet', badge: 0 },
          { id: 'profile', label: 'Account', icon: 'user', badge: 0 },
        ] as { id: RiderView; label: string; icon: string; badge: number }[]).map((item) => (
          <button key={item.id} type="button" className={`bottom-nav__item ${view === item.id || (item.id === 'profile' && view === 'history') ? 'bottom-nav__item--active' : ''}`} aria-current={view === item.id ? 'page' : undefined} onClick={() => { setView(item.id); window.scrollTo({ top: 0 }); }}>
            <span className="bottom-nav__icon"><Icon name={item.icon} />{item.badge > 0 && <span className="bottom-nav__badge">{item.badge}</span>}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function GoogleMark() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.7-4.9H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.9l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z"/></svg>;
}

function RiderRegistration({ initialError, onRegistered }: { initialError: string; onRegistered: (profile: RiderProfile) => void }) {
  const [mode, setMode] = useState<'register' | 'login' | 'complete' | 'forgot'>('login');
  const [resetSent, setResetSent] = useState(false);
  const googleHandled = useRef(false);
  const [phone, setPhone] = useState('+94');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [vehicle, setVehicle] = useState('BIKE');
  const [plate, setPlate] = useState('');
  const [licence, setLicence] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  // New riders sign up in two steps: account details, then phone and vehicle.
  const [regStep, setRegStep] = useState<1 | 2>(1);
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);
  const [pendingSession, setPendingSession] = useState<{ accessToken: string; refreshToken: string } | null>(null);

  useEffect(() => setError(initialError), [initialError]);

  const saveRiderProfile = async (session: { accessToken: string; refreshToken: string }) => {
    const response = await fetch(`${API_URL}/riders/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.accessToken}`,
      },
      body: JSON.stringify({ phone: phone.trim(), vehicleType: vehicle, ...(vehicle === 'BICYCLE' ? {} : { registration: plate.trim(), licenseNumber: licence.trim() }) }),
    });
    if (!response.ok) {
      throw new Error(await riderResponseError(response, 'The rider application could not be saved.'));
    }
    const result = await response.json() as { data: RiderProfile };
    // The application may have just added rider access; refresh so the new role is in the session.
    let tokens = session;
    const refreshed = await fetch(`${API_URL}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) }).catch(() => null);
    if (refreshed?.ok) tokens = ((await refreshed.json()) as { data: { accessToken: string; refreshToken: string } }).data;
    window.sessionStorage.setItem('rider-access-token', tokens.accessToken);
    window.localStorage.setItem('rider-refresh-token', tokens.refreshToken);
    if (photo) {
      const uploaded = await fetch(`${API_URL}/riders/me/photo`, { method: 'PUT', headers: { 'Content-Type': photo.type || 'image/jpeg', Authorization: `Bearer ${tokens.accessToken}` }, body: photo }).catch(() => null);
      if (!uploaded?.ok) throw new Error('Your details were saved, but the profile picture could not be uploaded. Try again.');
    }
    setPendingSession(null);
    onRegistered(result.data);
  };

  /** Signed in (password or Google): open the workspace, or finish the rider application first. */
  const finishSignIn = async (session: { accessToken: string; refreshToken: string; user: { email: string; roles: string[] } }) => {
    if (!session.user.roles.includes('RIDER')) {
      setEmail(session.user.email);
      setPendingSession(session);
      setMode('complete');
      setError('');
      return;
    }
    const profileResponse = await fetch(`${API_URL}/riders/me`, { headers: { Authorization: `Bearer ${session.accessToken}` } });
    if (profileResponse.status === 404) {
      setEmail(session.user.email);
      setPendingSession(session);
      setMode('complete');
      setError('Your account is signed in, but the rider application is incomplete. Add your details below to continue.');
      return;
    }
    if (!profileResponse.ok) throw new Error(await riderResponseError(profileResponse, 'Your rider profile could not be verified.'));
    const profileResult = await profileResponse.json() as { data: RiderProfile };
    window.sessionStorage.setItem('rider-access-token', session.accessToken);
    window.localStorage.setItem('rider-refresh-token', session.refreshToken);
    onRegistered(profileResult.data);
  };

  // Fingerprint / face sign-in (phone app only, once it has been turned on in Account).
  const [bioReady, setBioReady] = useState(false);
  const bioTried = useRef(false);
  const signInWithBiometrics = async () => {
    setError('');
    setSubmitting(true);
    try {
      const result = await biometricSignIn('rider', API_URL);
      if (!result) { setError('Fingerprint sign-in did not complete. Sign in with your password.'); return; }
      if (!result.user.roles.includes('RIDER')) { setError('This account is not a rider account.'); return; }
      await finishSignIn(result);
    } finally { setSubmitting(false); }
  };
  useEffect(() => {
    void biometricEnabled('rider').then((enabled) => {
      setBioReady(enabled);
      if (enabled && !bioTried.current && !new URL(window.location.href).searchParams.get('google_code')) { bioTried.current = true; void signInWithBiometrics(); }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Returning from Google (?google_code=… on the web, or via the app's deep link).
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('google_code');
    const failed = url.searchParams.get('google_error');
    if (!code && !failed) return;
    url.searchParams.delete('google_code'); url.searchParams.delete('google_error');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    if (failed) { setError('Google sign-in could not be completed. Please try again.'); return; }
    if (googleHandled.current) return;
    googleHandled.current = true;
    setSubmitting(true);
    void (async () => {
      try {
        const response = await fetch(`${API_URL}/auth/oauth/google/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
        if (!response.ok) throw new Error(await riderResponseError(response, 'Google sign-in expired. Please try again.'));
        const result = await response.json() as { data: { accessToken: string; refreshToken: string; user: { email: string; roles: string[] } } };
        await finishSignIn(result.data);
      } catch (caught) {
        setError(caught instanceof TypeError ? 'Could not reach Tabibi. Check your connection and try again.' : caught instanceof Error ? caught.message : 'Google sign-in could not be completed.');
      } finally { setSubmitting(false); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const requestReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter the email address you sign in with.'); return; }
    setSubmitting(true); setError('');
    try {
      const response = await fetch(`${API_URL}/auth/password/reset-request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), app: 'rider' }) });
      if (!response.ok) throw new Error(await riderResponseError(response, 'The reset email could not be sent. Try again in a moment.'));
      setResetSent(true);
    } catch (caught) {
      setError(caught instanceof TypeError ? 'Could not reach Tabibi. Check your connection and try again.' : caught instanceof Error ? caught.message : 'The reset email could not be sent.');
    } finally { setSubmitting(false); }
  };

  /** Profile picture is always required; a vehicle number and driving licence are required except for a bicycle. */
  const riderDetailsError = () => {
    if (!photo) return 'Add a clear profile picture of your face.';
    if (vehicle !== 'BICYCLE' && plate.trim().length < 2) return 'Enter your vehicle number.';
    if (vehicle !== 'BICYCLE' && licence.trim().length < 5) return 'Enter your driving licence number.';
    return '';
  };

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Choose a photo (JPEG or PNG).'); return; }
    try {
      const resized = await resizePhoto(file);
      setPhoto(resized);
      setPhotoPreview((previous) => { if (previous) URL.revokeObjectURL(previous); return URL.createObjectURL(resized); });
      setError('');
    } catch { setError('That photo could not be read. Try another one.'); }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (mode === 'complete') {
      if (!pendingSession) {
        setMode('login');
        setError('Sign in again to finish your rider application.');
        return;
      }
      if (!/^\+94[0-9]{9}$/.test(phone)) {
        setError('Enter a valid Sri Lanka mobile number.');
        return;
      }
      const detailsError = riderDetailsError();
      if (detailsError) { setError(detailsError); return; }
      setSubmitting(true);
      try {
        await saveRiderProfile(pendingSession);
      } catch (caught) {
        setError(caught instanceof TypeError
          ? 'Could not reach Tabibi. Check your connection and try again.'
          : caught instanceof Error ? caught.message : 'The rider application could not be saved.');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (mode === 'register' && regStep === 1) {
      if (!name.trim()) { setError('Enter your full name.'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter a valid email address.'); return; }
      if (password.length < 8) { setError('Choose a password with at least 8 characters.'); return; }
      setRegStep(2);
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }
    if (mode === 'register' && password.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }
    if (mode === 'register' && !name.trim()) {
      setError('Enter your full name.');
      return;
    }
    if (mode === 'register' && !/^\+94[0-9]{9}$/.test(phone)) {
      setError('Enter a valid Sri Lanka mobile number.');
      return;
    }
    if (mode === 'register') {
      const detailsError = riderDetailsError();
      if (detailsError) { setError(detailsError); return; }
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const response = await fetch(`${API_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        if (!response.ok) {
          const message = response.status === 401
            ? 'Email or password is incorrect.'
            : await riderResponseError(response, 'Sign-in could not be completed.');
          throw new Error(message);
        }
        const result = await response.json() as {
          data: { accessToken: string; refreshToken: string; user: { email: string; roles: string[] } };
        };
        if (!result.data.user.roles.includes('RIDER')) {
          throw new Error('This email isn’t registered as a rider yet. Choose Create account and use the same email and password to add rider access to your Tabibi account.');
        }
        await finishSignIn(result.data);
        return;
      }

      const response = await fetch(`${API_URL}/auth/register/rider`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password, phone: phone.trim() }),
      });
      if (!response.ok) {
        throw new Error(await riderResponseError(response, 'Registration could not be completed.'));
      }
      const result = await response.json() as { data: { accessToken: string; refreshToken: string } };
      setPendingSession(result.data);
      try {
        await saveRiderProfile(result.data);
      } catch (caught) {
        setMode('complete');
        const detail = caught instanceof Error
          ? caught.message
          : 'The rider application could not be saved.';
        throw new Error(`Your account was created, but the rider application could not be saved: ${detail}`);
      }
    } catch (caught) {
      setError(caught instanceof TypeError
        ? 'Could not reach Tabibi. Check your connection and try again.'
        : caught instanceof Error ? caught.message : 'The rider account could not be verified.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="rider-registration">
      <ThemeToggle className="theme-toggle--corner" />
      <section className="rider-registration-copy"><span className="registration-mark"><img src="/logo/tabibi-logo.svg" alt="tabibi" /></span><p>RIDER PORTAL</p><h1>Make every delivery count.</h1><p>Complete verification to receive print and attestation delivery requests.</p></section>
      <section className="rider-registration-panel">
        {mode !== 'complete' && mode !== 'forgot' && <div className="rider-auth-tabs">
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setRegStep(1); setError(''); }}>Create account</button>
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>Log in</button>
        </div>}
        <p className="step-label">{mode === 'register' ? `Rider registration · Step ${regStep} of 2` : mode === 'complete' ? 'Finish rider application' : mode === 'forgot' ? 'Password help' : 'Rider account access'}</p>
        <h2>{mode === 'register' ? (regStep === 1 ? 'Create your rider account' : 'Your phone and vehicle') : mode === 'complete' ? 'Complete your application' : mode === 'forgot' ? 'Reset your password' : 'Welcome back'}</h2>
        {mode === 'complete' && <p className="registration-note">Your account is signed in. Add the rider details below to continue.</p>}
        {mode === 'forgot' ? <form onSubmit={(event) => void requestReset(event)}>
          {resetSent
            ? <p className="rider-success" role="status">If <strong>{email.trim()}</strong> has a Tabibi account, a link to choose a new password is on its way. It expires in 30 minutes.</p>
            : <><p className="registration-note rider-note-left">Enter the email you sign in with and we’ll send a link to choose a new password.</p>
              <label>Email address<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="rider@example.com" /></label></>}
          {error && <p className="registration-error" role="alert">{error}</p>}
          {!resetSent && <button type="submit" disabled={submitting}>{submitting ? 'Sending…' : 'Send reset link'}</button>}
          <button className="rider-auth-back" type="button" onClick={() => { setMode('login'); setResetSent(false); setError(''); }}>← Back to sign in</button>
        </form> : <form onSubmit={(event) => void submit(event)}>
          {mode === 'login' && bioReady && <button type="button" className="bio-signin" disabled={submitting} onClick={() => void signInWithBiometrics()}><Fingerprint aria-hidden="true" />Sign in with fingerprint / face</button>}
          {(mode === 'login' || (mode === 'register' && regStep === 1)) && <><button type="button" className="rider-google" disabled={submitting} onClick={() => startGoogleSignIn(API_URL, 'rider', '/')}><GoogleMark />Continue with Google</button><div className="rider-or" aria-hidden="true"><span>or with email</span></div></>}
          {mode === 'register' && <div className="wizard-progress" aria-hidden="true"><span className="done"><i>{regStep > 1 ? '✓' : 1}</i>Account</span><span className={regStep === 2 ? 'current' : ''}><i>2</i>Phone & vehicle</span></div>}
          {mode === 'register' && regStep === 1 && <label>Full name<input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Your full name" /></label>}
          {(mode === 'login' || (mode === 'register' && regStep === 1)) && <label>Email address<input type="email" autoComplete="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="rider@example.com" /></label>}
          {(mode === 'login' || (mode === 'register' && regStep === 1)) && <label>Password<PasswordInput  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'} /></label>}
          {mode === 'complete' && <p>Signed in as <strong>{email}</strong></p>}
          {((mode === 'register' && regStep === 2) || mode === 'complete') && <><label>Phone number<div className="phone-field"><span>🇱🇰 +94</span><input type="tel" autoComplete="tel" required value={phone.replace(/^\+94/, '')} onChange={(event) => setPhone('+94' + event.target.value.replace(/\D/g, '').slice(0, 9))} placeholder="70 123 4567" /></div></label><div className="field-group">Vehicle<Segmented ariaLabel="Vehicle" value={vehicle} onChange={setVehicle} options={VEHICLE_OPTIONS} /></div>
            {vehicle === 'BICYCLE'
              ? <p className="registration-note rider-note-left">No vehicle number or driving licence is needed for a bicycle.</p>
              : <><label>Vehicle number<input required maxLength={20} autoCapitalize="characters" value={plate} onChange={(event) => setPlate(event.target.value.toUpperCase())} placeholder="e.g. WP BAB-1234" /></label>
                <label>Driving licence number<input required maxLength={20} autoCapitalize="characters" value={licence} onChange={(event) => setLicence(event.target.value.toUpperCase())} placeholder="e.g. B1234567" /></label></>}
            <div className="field-group">Profile picture
              <label className="photo-picker">
                <span className="photo-picker__preview">{photoPreview ? <img src={photoPreview} alt="Your profile picture" /> : <User aria-hidden="true" />}</span>
                <span><strong>{photo ? 'Change photo' : 'Add a photo'}</strong><small>A clear photo of your face. Customers see it during deliveries.</small></span>
                <input type="file" accept="image/*" capture="user" onChange={(event) => void choosePhoto(event.target.files?.[0])} />
              </label>
            </div></>}
          {error && <p className="registration-error" role="alert">{error}</p>}
          {mode === 'register' && regStep === 2 && <button className="rider-auth-back" type="button" disabled={submitting} onClick={() => { setRegStep(1); setError(''); }}>← Back to account details</button>}
          <button type="submit" disabled={submitting}>{submitting ? 'Please wait…' : mode === 'register' ? (regStep === 1 ? 'Next →' : 'Create rider account') : mode === 'complete' ? 'Save rider application' : 'Sign in'}</button>
          {mode === 'login' && <button className="rider-forgot" type="button" onClick={() => { setMode('forgot'); setError(''); setResetSent(false); }}>Forgot password?</button>}
          {mode !== 'complete' && <p className="registration-note">Applications require review before a rider can go online or receive work.</p>}
        </form>}
        {mode === 'complete' && <button className="rider-auth-back" type="button" onClick={() => { setPendingSession(null); setMode('login'); setError(''); }}>Back to sign in</button>}
      </section>
    </main>
  );
}

/** Square-crops and shrinks a photo to 512px JPEG so uploads stay small on mobile data. */
async function resizePhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = url; });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(512, side);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Encode failed'))), 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}

/** Short two-note chime for a new delivery request. Silent if the browser blocks audio before any tap. */
function playChime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1175].forEach((frequency, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      const start = ctx.currentTime + index * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.25);
    });
    window.setTimeout(() => void ctx.close(), 800);
  } catch {
    // audio is optional
  }
}

function Dashboard({ position, online, hereAddress, status, assignments, offers, loading, onToggleOnline, onNavigate }: {
  position: Position | null;
  online: boolean;
  hereAddress: string;
  status: string;
  assignments: RiderAssignment[];
  offers: RiderOffer[];
  loading: boolean;
  onToggleOnline: () => void;
  onNavigate: (view: RiderView) => void;
}) {
  const statusLabel = status === 'APPROVED' ? 'Approved' : status === 'REJECTED' ? 'Not approved' : status === 'SUSPENDED' ? 'Suspended' : 'Pending review';
  const active = assignments.filter((item) => ACTIVE_STATUSES.includes(item.Order.status));
  const today = new Date().toDateString();
  const doneToday = assignments.filter((item) => ['DELIVERED', 'COMPLETED'].includes(item.Order.status) && new Date(item.assignedAt).toDateString() === today);
  const [earned, setEarned] = useState<{ today: number; week: number; total: number } | null>(null);
  useEffect(() => { riderRequest<{ earned: number; today?: number; week?: number }>('/riders/me/earnings').then((result) => setEarned({ today: Number(result.today ?? 0), week: Number(result.week ?? 0), total: Number(result.earned) })).catch(() => setEarned(null)); }, []);
  const bestOffer = offers.reduce<RiderOffer | null>((best, offer) => (!best || Number(offer.earnings) > Number(best.earnings) ? offer : best), null);
  const markers: MapMarker[] = [
    ...(position ? [{ id: 'me', kind: 'rider' as const, label: 'You', latitude: position.latitude, longitude: position.longitude, heading: position.heading }] : []),
    ...offers.flatMap((offer) => { const shop = toPoint(offer.Order.Shop.latitude, offer.Order.Shop.longitude); return shop ? [{ id: offer.id, kind: 'shop' as const, label: `LKR ${Number(offer.earnings).toFixed(0)}`, ...shop }] : []; }),
  ];
  const canToggle = status === 'APPROVED' || online;
  const money = (value: number | null) => value === null ? '—' : value >= 10000 ? `${(value / 1000).toFixed(1)}k` : value.toFixed(0);
  return <section className="rider-content rgrid-page">
    <div className="rgrid">
      <button type="button" className={`rtile rtile--power ${online ? 'is-on' : ''}`} aria-pressed={online} disabled={!canToggle} onClick={onToggleOnline}>
        <span className="rtile__icon"><Power aria-hidden="true" /></span>
        <span className="rtile__kicker">{status === 'APPROVED' ? 'Status' : statusLabel}</span>
        <strong className="rtile__huge">{online ? 'ONLINE' : 'OFFLINE'}</strong>
        <small>{online ? 'Ready to receive requests' : status === 'APPROVED' ? 'Tap to start receiving work' : 'Approval needed before you can go online'}</small>
      </button>

      {active.length > 0 && <button type="button" className="rtile rtile--wide rtile--alert" onClick={() => onNavigate('active')}>
        <span className="rtile__icon"><Navigation aria-hidden="true" /></span>
        <span className="rtile__kicker">In progress · {active[0].Order.status.replaceAll('_', ' ')}</span>
        <strong className="rtile__title">{active[0].Order.reference}</strong>
        <small>{active[0].Order.status === 'RIDER_ASSIGNED' ? `Pick up at ${active[0].Order.Shop?.name ?? 'the shop'}` : `Deliver to ${active[0].Order.customer?.name ?? 'the customer'}`}</small>
        <span className="rtile__go">Continue <ChevronRight aria-hidden="true" /></span>
      </button>}

      <button type="button" className={`rtile ${offers.length ? 'rtile--lime' : ''}`} onClick={() => onNavigate('requests')}>
        <span className="rtile__icon rtile__icon--navy"><Zap aria-hidden="true" />{offers.length > 0 && <i className="rtile__badge" aria-label={`${offers.length} new`}>{offers.length}</i>}</span>
        <strong className="rtile__num">{loading ? '—' : offers.length}</strong>
        <span className="rtile__label">Open offers</span>
        <ChevronRight className="rtile__chev" aria-hidden="true" />
      </button>
      <button type="button" className="rtile" onClick={() => onNavigate('active')}>
        <span className="rtile__icon rtile__icon--amber"><Bike aria-hidden="true" /></span>
        <strong className="rtile__num">{loading ? '—' : active.length}</strong>
        <span className="rtile__label">Active</span>
        <ChevronRight className="rtile__chev" aria-hidden="true" />
      </button>
      <button type="button" className="rtile" onClick={() => onNavigate('history')}>
        <span className="rtile__icon rtile__icon--navy"><Check aria-hidden="true" /></span>
        <strong className="rtile__num">{loading ? '—' : doneToday.length}</strong>
        <span className="rtile__label">Done today</span>
        <ChevronRight className="rtile__chev" aria-hidden="true" />
      </button>
      <button type="button" className="rtile" onClick={() => onNavigate('earnings')}>
        <span className="rtile__icon rtile__icon--amber"><Wallet aria-hidden="true" /></span>
        <strong className="rtile__num"><sup>LKR</sup>{money(earned?.today ?? null)}</strong>
        <span className="rtile__label">Earned today</span>
        <small className="rtile__sub">Week LKR {money(earned?.week ?? null)} · Total {money(earned?.total ?? null)}</small>
        <ChevronRight className="rtile__chev" aria-hidden="true" />
      </button>

      <div className="rtile rtile--wide rtile--map">
        <LiveMap className="rtile-map" markers={markers.length ? markers : [{ id: 'city', kind: 'destination', label: 'Colombo', latitude: 6.9271, longitude: 79.8612 }]} fitKey={markers.map((marker) => marker.id).join('|')} ariaLabel="You and nearby pickups" labels minimal />
        <div className="rtile-map__loc"><MapPin aria-hidden="true" /><span>{hereAddress || (position ? 'Your location' : 'Locating you…')}</span></div>
        <div className="rtile-map__bar">
          <span><Clock aria-hidden="true" />{bestOffer ? <>Best offer <b>LKR {Number(bestOffer.earnings).toFixed(0)}</b> · {bestOffer.Order.Shop.name}</> : online ? 'Waiting for nearby requests' : 'Go online to see requests'}</span>
          {offers.length > 0 && <button type="button" onClick={() => onNavigate('requests')}>View <ChevronRight aria-hidden="true" /></button>}
        </div>
      </div>

      <button type="button" className="rtile rtile--wide rtile--row" onClick={() => onNavigate('requests')}>
        <span className="rtile__icon"><FileCheck2 aria-hidden="true" /></span>
        <span><strong>Document runs</strong><small>Attestation pickups and returns pay per leg</small></span>
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  </section>;
}

function RequestsPage({ offers, assignments, loading, position, onUpdated, onOpenActive }: {
  offers: RiderOffer[];
  assignments: RiderAssignment[];
  loading: boolean;
  position: Position | null;
  onUpdated: () => void;
  onOpenActive: () => void;
}) {
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const activeAssignments = assignments.filter((item) => ACTIVE_STATUSES.includes(item.Order.status));
  const respond = async (offer: RiderOffer, accepted: boolean) => {
    setBusyId(offer.id);
    setError('');
    try {
      await riderRequest(`/riders/me/offers/${encodeURIComponent(offer.id)}/${accepted ? 'accept' : 'reject'}`, { method: 'POST' });
      onUpdated();
      if (accepted) onOpenActive();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This delivery request could not be updated.');
    } finally {
      setBusyId('');
    }
  };
  const markers: MapMarker[] = [
    ...(position ? [{ id: 'me', kind: 'rider' as const, label: 'You', latitude: position.latitude, longitude: position.longitude, heading: position.heading }] : []),
    ...offers.flatMap((offer) => {
      const shop = toPoint(offer.Order.Shop.latitude, offer.Order.Shop.longitude);
      return shop ? [{ id: offer.id, kind: 'shop' as const, label: `${offer.Order.Shop.name} · LKR ${Number(offer.earnings).toFixed(2)}`, ...shop }] : [];
    }),
  ];
  return <section className="rider-content"><div className="shop-heading"><div><p>Available work</p><h1>Delivery requests</h1></div><button className="rider-refresh" type="button" onClick={onUpdated} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
    {error && <p className="registration-error" role="alert">{error}</p>}
    {activeAssignments.length > 0 && <button type="button" className="active-banner" onClick={onOpenActive}><span className="active-banner__dot" /><span><strong>Delivery in progress · {activeAssignments[0].Order.reference}</strong><small>Finish it before taking another request</small></span><span aria-hidden="true">›</span></button>}
    {markers.length > 0 && <LiveMap className="requests-map" markers={markers} ariaLabel="Nearby pickups" labels minimal fitKey={markers.map((marker) => marker.id).join('|')} />}
    {loading && offers.length === 0 ? <div className="empty-workspace" role="status">Loading nearby requests…</div> : offers.length ? <div className="offer-list">{offers.map((offer) => {
      const shop = toPoint(offer.Order.Shop.latitude, offer.Order.Shop.longitude);
      const toPickup = position && shop ? kmBetween(position, shop) * 1.3 : Number(offer.distanceKm);
      const trip = Number(offer.Order.deliveryDistanceKm ?? 0);
      return <article className="offer-card" key={offer.id}>
        <header><div><span className="offer-card__earn">LKR {Number(offer.earnings).toFixed(2)}</span><small>Delivery earnings{offer.Order.deliverySpeed === 'EXPRESS' ? ' · Express' : ''}</small></div><span className="offer-card__ref">{offer.Order.reference}</span></header>
        <ol className="offer-route">
          <li><i className="offer-route__dot offer-route__dot--pickup" /><span><strong>{offer.Order.Shop.name}</strong><small>{offer.Order.Shop.address}</small></span><em>{toPickup.toFixed(1)} km away</em></li>
          <li><i className="offer-route__dot offer-route__dot--drop" /><span><strong>Customer drop-off</strong><small>Address shown after you accept</small></span><em>{trip ? `${trip.toFixed(1)} km trip` : 'Trip'}</em></li>
        </ol>
        <div className="offer-card__actions"><button type="button" className="decline" disabled={busyId === offer.id} onClick={() => void respond(offer, false)}>Decline</button><button type="button" disabled={busyId === offer.id || activeAssignments.length > 0} onClick={() => void respond(offer, true)}>{busyId === offer.id ? 'Saving…' : 'Accept ride'}</button></div>
      </article>;
    })}</div> : null}
    <DocumentJobs mode="open" onAccepted={onOpenActive} />
    {offers.length || loading ? null : <div className="empty-workspace"><h2>No nearby requests</h2><p>{activeAssignments.length ? 'You already have an active delivery. Complete it before taking another request.' : 'New delivery requests within 8 km will appear here when you are online and your location is current.'}</p></div>}
  </section>;
}

type ChatMessage = { id: string; body: string; mine: boolean; createdAt: string };

/** In-app chat with the customer for one delivery, so neither side needs to share a phone number. */
function RiderChatSheet({ orderId, reference, customerName, onClose }: { orderId: string; reference: string; customerName: string; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [open, setOpen] = useState(true);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const load = useCallback(async () => {
    try {
      const token = window.sessionStorage.getItem('rider-access-token') ?? '';
      const response = await fetch(`${API_URL}/riders/orders/${orderId}/messages`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error(await riderResponseError(response, 'Messages could not be loaded.'));
      const result = await response.json() as { data: ChatMessage[]; meta?: { open?: boolean } };
      setMessages(result.data); setOpen(result.meta?.open !== false); setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Messages could not be loaded.'); }
  }, [orderId]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 4000); return () => window.clearInterval(timer); }, [load]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages.length]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      await riderRequest(`/riders/orders/${orderId}/messages`, { method: 'POST', bodyData: { body } });
      setText(''); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The message could not be sent.'); }
    finally { setSending(false); }
  };
  const quick = ['I’m on my way', 'I’ve arrived', 'Please come to the gate', 'Running 5 minutes late'];
  return <div className="confirm-layer chat-layer" role="presentation" onClick={onClose}>
    <div className="chat-card" role="dialog" aria-modal="true" aria-label={`Chat with ${customerName}`} onClick={(event) => event.stopPropagation()}>
      <header><div><strong>{customerName}</strong><small>Order {reference}</small></div><button type="button" onClick={onClose} aria-label="Close chat">✕</button></header>
      <div className="chat-card__list" ref={listRef}>
        {messages.length ? messages.map((message) => <div key={message.id} className={`chat-msg ${message.mine ? 'chat-msg--mine' : ''}`}><p>{message.body}</p><small>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>)
          : <p className="chat-card__empty">Send a quick update to the customer. Your phone number stays private.</p>}
      </div>
      {error && <p className="registration-error" role="alert">{error}</p>}
      {open ? <>
        <div className="chat-card__quick">{quick.map((item) => <button key={item} type="button" onClick={() => setText(item)}>{item}</button>)}</div>
        <form className="chat-card__form" onSubmit={(event) => void send(event)}><input aria-label="Message" maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} placeholder="Write a message…" /><button type="submit" disabled={sending || !text.trim()}>Send</button></form>
      </> : <p className="chat-card__empty">This delivery has finished, so the chat is closed.</p>}
    </div>
  </div>;
}

function ActiveDeliveryPage({ assignments, position, sharing, onUpdated }: { assignments: RiderAssignment[]; position: Position | null; sharing: 'off' | 'live' | 'error'; onUpdated: () => void }) {
  const activeAssignments = assignments.filter((item) => ACTIVE_STATUSES.includes(item.Order.status));
  const [selectedId, setSelectedId] = useState('');
  const [handoverCode, setHandoverCode] = useState('');
  const [failureReason, setFailureReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const selected = activeAssignments.find((item) => item.id === selectedId) ?? activeAssignments[0];
  const release = async () => {
    if (!selected) return;
    if (!(await confirmDialog({ title: `Release ${selected.Order.reference}?`, body: 'It goes back to other nearby riders. Only release it before you collect the documents.', confirmLabel: 'Release delivery', cancelLabel: 'Keep it', tone: 'danger' }))) return;
    setBusy(true);
    setError('');
    try {
      await riderRequest(`/riders/assignments/${encodeURIComponent(selected.id)}/release`, {
        method: 'POST',
        bodyData: failureReason.trim() ? { reason: failureReason.trim() } : {},
      });
      setFailureReason('');
      onUpdated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The delivery could not be released.');
    } finally {
      setBusy(false);
    }
  };
  const updateStatus = async (status: string, extra: { handoverCode?: string; reason?: string } = {}) => {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      await riderRequest(`/riders/assignments/${encodeURIComponent(selected.id)}/status`, {
        method: 'POST',
        bodyData: { status, ...extra },
      });
      setHandoverCode('');
      setFailureReason('');
      onUpdated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Delivery status could not be updated.');
    } finally {
      setBusy(false);
    }
  };
  return <section className="rider-content"><div className="shop-heading"><div><p>Current task</p><h1>Active delivery</h1></div></div>
    <DocumentJobs mode="mine" />
    {error && <p className="registration-error" role="alert">{error}</p>}
    {!selected ? <div className="empty-workspace"><h2>No active delivery</h2><p>Accept a nearby request to start a delivery.</p></div> : <>{(() => {
      const shop = toPoint(selected.Order.Shop?.latitude, selected.Order.Shop?.longitude);
      const drop = addressPoint(selected.Order.deliveryAddress);
      const toShop = selected.Order.status === 'RIDER_ASSIGNED';
      const target = toShop ? shop : drop;
      const markers: MapMarker[] = [
        ...(shop ? [{ id: 'shop', kind: 'shop' as const, label: selected.Order.Shop?.name ?? 'Shop', ...shop }] : []),
        ...(drop ? [{ id: 'drop', kind: 'destination' as const, label: selected.Order.customer?.name ?? 'Customer', ...drop }] : []),
        ...(position ? [{ id: 'me', kind: 'rider' as const, label: 'You', latitude: position.latitude, longitude: position.longitude, heading: position.heading }] : []),
      ];
      const route: [number, number][] = [
        ...(position ? [[position.latitude, position.longitude] as [number, number]] : []),
        ...(toShop && shop ? [[shop.latitude, shop.longitude] as [number, number]] : []),
        ...(drop ? [[drop.latitude, drop.longitude] as [number, number]] : []),
      ];
      const remainingKm = position && target ? kmBetween(position, target) * 1.3 : null;
      const steps = [
        { label: 'Accepted', done: true },
        { label: 'Picked up', done: !toShop },
        { label: 'On the way', done: selected.Order.status === 'OUT_FOR_DELIVERY' },
        { label: 'Delivered', done: false },
      ];
      const navigateUrl = toShop
        ? (shop ? `https://www.google.com/maps/dir/?api=1&destination=${shop.latitude},${shop.longitude}&travelmode=driving` : null)
        : mapsLink(selected.Order.deliveryAddress);
      return <section className="trip-card">
        <LiveMap className="trip-map" markers={markers} route={route} ariaLabel="Live delivery map" fitKey={`${selected.id}:${selected.Order.status}`} labels minimal padding={{ top: 10, bottom: 40 }} />
        <div className="trip-card__body">
          <div className="trip-card__top">
            <div><span className="trip-card__label">{toShop ? 'Head to pickup' : 'Deliver to customer'}</span><strong>{toShop ? selected.Order.Shop?.name : selected.Order.customer?.name ?? 'Customer'}</strong>{remainingKm !== null && <small>{remainingKm.toFixed(1)} km · about {Math.max(2, Math.round(remainingKm / 22 * 60))} min</small>}</div>
            <span className={`share-chip share-chip--${sharing}`}>{sharing === 'live' ? 'Sharing live location' : sharing === 'error' ? 'Location off' : 'Starting GPS…'}</span>
          </div>
          <ol className="trip-steps" aria-label="Delivery progress">{steps.map((step) => <li key={step.label} className={step.done ? 'done' : ''}><i />{step.label}</li>)}</ol>
          {navigateUrl && <a className="trip-navigate" href={navigateUrl} target="_blank" rel="noreferrer">Navigate to {toShop ? 'shop' : 'customer'}</a>}
        </div>
      </section>;
    })()}<div className="active-layout">
      <section className="delivery-detail-card"><div className="delivery-detail-heading"><div><span>Order reference</span><h2>{selected.Order.reference}</h2></div><strong>{selected.Order.status.replaceAll('_', ' ')}</strong></div>{selected.Order.Shop && <div className="delivery-address"><span>Pick up from</span><p><strong>{selected.Order.Shop.name}</strong><br />{selected.Order.Shop.address}</p><p className="delivery-contact"><a href={`tel:${selected.Order.Shop.phone}`}>Call shop</a> · <a href={`https://www.google.com/maps/dir/?api=1&destination=${selected.Order.Shop.latitude},${selected.Order.Shop.longitude}`} target="_blank" rel="noreferrer">Directions</a></p></div>}
        <div className="delivery-address"><span>Deliver to</span><p>{recipientOf(selected.Order.deliveryAddress).name ? <><strong>{recipientOf(selected.Order.deliveryAddress).name}</strong><br /><small>Receiving for {selected.Order.customer?.name ?? 'the customer'}</small><br /></> : selected.Order.customer?.name && <><strong>{selected.Order.customer.name}</strong><br /></>}{addressText(selected.Order.deliveryAddress)}</p>{selected.Order.instructions && <p><small>Note: {selected.Order.instructions}</small></p>}<p className="delivery-contact">{[
          recipientOf(selected.Order.deliveryAddress).phone ? <a key="recipient" href={`tel:${recipientOf(selected.Order.deliveryAddress).phone}`}>Call recipient</a> : null,
          selected.Order.customer?.CustomerProfile?.phone ? <a key="call" href={`tel:${selected.Order.customer.CustomerProfile.phone}`}>Call customer</a> : null,
          mapsLink(selected.Order.deliveryAddress) ? <a key="map" href={mapsLink(selected.Order.deliveryAddress)!} target="_blank" rel="noreferrer">Directions</a> : null,
        ].filter(Boolean).flatMap((link, index) => index ? [<span key={`sep-${index}`} aria-hidden="true">·</span>, link] : [link])}</p></div>
        <button type="button" className="chat-open" onClick={() => setChatOpen(true)}><MessageCircle aria-hidden="true" />Message {selected.Order.customer?.name?.split(' ')[0] ?? 'customer'}</button>
        {chatOpen && <RiderChatSheet orderId={selected.Order.id} reference={selected.Order.reference} customerName={selected.Order.customer?.name ?? 'Customer'} onClose={() => setChatOpen(false)} />}
        {selected.Order.Payment?.method === 'CASH_ON_DELIVERY' && <div className="cash-collect"><span>Collect in cash</span><strong>{selected.Order.currency ?? 'LKR'} {Number(selected.Order.Payment.amount).toFixed(2)}</strong><small>{selected.Order.Payment.status === 'PAID' ? 'Recorded as collected' : 'Collect before entering the delivery PIN.'}</small></div>}
        <h3>Delivery progress</h3><div className="delivery-history">{selected.DeliveryStatusHistory.map((event) => <div key={event.id}><i /><span><strong>{deliveryStepLabels[event.status] ?? event.status.replaceAll('_', ' ').toLowerCase()}</strong><small>{new Date(event.createdAt).toLocaleString()}{event.reason ? ` · ${event.reason}` : ''}</small></span></div>)}</div>
      </section>
      <aside className="handover-panel"><h2>Update delivery</h2>{selected.Order.status === 'RIDER_ASSIGNED' && <form onSubmit={(event) => { event.preventDefault(); void updateStatus('PICKED_UP', { handoverCode: handoverCode.trim() }); }}><label>Shop pickup code<input value={handoverCode} onChange={(event) => setHandoverCode(event.target.value.toUpperCase())} inputMode="text" autoComplete="one-time-code" maxLength={6} pattern="[A-Fa-f0-9]{6}" required /></label><small>Ask the shop to provide the pickup code in person.</small><button type="submit" disabled={busy || !/^[A-Fa-f0-9]{6}$/.test(handoverCode)}>{busy ? 'Verifying…' : 'Confirm pickup'}</button></form>}
        {selected.Order.status === 'PICKED_UP' && <><p>Confirm that you are starting the trip to the customer.</p><button type="button" disabled={busy} onClick={() => void updateStatus('ARRIVED_DROPOFF')}>{busy ? 'Updating…' : 'Start delivery'}</button></>}
        {selected.Order.status === 'OUT_FOR_DELIVERY' && <form onSubmit={(event) => { event.preventDefault(); void updateStatus('DELIVERED', { handoverCode: handoverCode.trim() }); }}><label>Customer delivery PIN<input value={handoverCode} onChange={(event) => setHandoverCode(event.target.value.toUpperCase())} inputMode="text" autoComplete="one-time-code" maxLength={6} pattern="[A-Fa-f0-9]{6}" required /></label><small>Ask the customer for their PIN at handover.</small><button type="submit" disabled={busy || !/^[A-Fa-f0-9]{6}$/.test(handoverCode)}>{busy ? 'Verifying…' : 'Confirm delivery'}</button></form>}
        {selected.Order.status === 'RIDER_ASSIGNED'
          ? <form className="delivery-failure-form" onSubmit={(event) => { event.preventDefault(); void release(); }}><label>Can’t make this pickup?<textarea value={failureReason} onChange={(event) => setFailureReason(event.target.value)} maxLength={500} placeholder="Optional: tell the shop why" /></label><small>The order goes back to other nearby riders. Only release it before you collect the documents.</small><button type="submit" className="failure-action" disabled={busy}>{busy ? 'Releasing…' : 'Release this delivery'}</button></form>
          : <form className="delivery-failure-form" onSubmit={(event) => { event.preventDefault(); void updateStatus('FAILED', { reason: failureReason.trim() }); }}><label>Report a failed delivery<textarea value={failureReason} onChange={(event) => setFailureReason(event.target.value)} maxLength={500} required placeholder="Explain what prevented delivery" /></label><button type="submit" className="failure-action" disabled={busy || failureReason.trim().length < 3}>{busy ? 'Saving…' : 'Report issue'}</button></form>}
      </aside>
    </div></>}
  </section>;
}

const deliveryStepLabels: Record<string, string> = {
  OFFERED: 'Offered to you',
  ACCEPTED: 'You accepted',
  ARRIVED_PICKUP: 'Arrived at shop',
  PICKED_UP: 'Picked up from shop',
  ARRIVED_DROPOFF: 'On the way to customer',
  DELIVERED: 'Delivered',
  FAILED: 'Delivery failed',
  REJECTED: 'Declined',
};

function mapsLink(address: unknown): string | null {
  if (!address || typeof address !== 'object') return null;
  const { latitude, longitude, line } = address as { latitude?: unknown; longitude?: unknown; line?: unknown };
  if (typeof latitude === 'number' && typeof longitude === 'number') {
    return `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
  }
  // Older orders only stored the typed address; let Google Maps search for it.
  return typeof line === 'string' && line.trim() ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(line)}` : null;
}

function HistoryPage({ assignments, loading }: { assignments: RiderAssignment[]; loading: boolean }) {
  const history = assignments.filter((item) => !['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(item.Order.status));
  return <section className="rider-content"><div className="shop-heading"><div><p>Completed work</p><h1>Delivery history</h1></div></div>{loading && !history.length ? <div className="empty-workspace" role="status">Loading delivery history…</div> : history.length ? <div className="delivery-list">{history.map((item) => <article className="delivery-request" key={item.id}><div><strong>{item.Order.reference}</strong><p>{item.Order.status.replaceAll('_', ' ')} · {new Date(item.assignedAt).toLocaleDateString()}</p></div><span>LKR {Number(item.earnings).toFixed(2)}</span></article>)}</div> : <div className="empty-workspace"><h2>No delivery history yet</h2><p>Completed and failed deliveries will appear here.</p></div>}</section>;
}

/** Self-service deletion, required for apps on the App Store and Google Play. */
function DeleteRiderAccount({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete your rider account?', body: 'Your details are removed and you are signed out. Payout records are kept for accounting. This can’t be undone.', confirmLabel: 'Delete account', tone: 'danger' }))) return;
    setBusy(true);
    setError('');
    try {
      await riderRequest('/auth/account/delete', { method: 'POST', bodyData: { password } });
      onDeleted();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your account could not be deleted.');
    } finally {
      setBusy(false);
    }
  };
  return <div className="rider-delete-account">
    {!open ? <button type="button" className="rider-delete-account__open" onClick={() => setOpen(true)}>Delete my account</button> : <form onSubmit={(event) => { event.preventDefault(); void remove(); }}>
      <strong>Delete account</strong>
      <p>Finish any active delivery first. Your phone, vehicle details and sign-in are removed.</p>
      <label>Current password<PasswordInput  autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {error && <p className="registration-error" role="alert">{error}</p>}
      <div className="rider-delete-account__actions"><button type="submit" disabled={busy || !password}>{busy ? 'Deleting…' : 'Delete permanently'}</button><button type="button" className="rider-auth-back" onClick={() => { setOpen(false); setError(''); }}>Cancel</button></div>
    </form>}
  </div>;
}

function ProfilePage({ profile, onSaved, onSignOut, onHistory }: { profile: RiderProfile; onSaved: (profile: RiderProfile) => void; onSignOut: () => void; onHistory: () => void }) {
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [vehicleType, setVehicleType] = useState(profile.vehicleType ?? 'BIKE');
  const [registration, setRegistration] = useState(profile.registration ?? '');
  const [licence, setLicence] = useState(profile.licenseNumber ?? '');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const bicycle = vehicleType === 'BICYCLE';
  const startEdit = () => {
    setPhone(profile.phone ?? ''); setVehicleType(profile.vehicleType ?? 'BIKE'); setRegistration(profile.registration ?? ''); setLicence(profile.licenseNumber ?? '');
    setError(''); setNotice(''); setEditing(true);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\+94[0-9]{9}$/.test(phone.trim())) { setError('Enter your mobile number as +94 followed by 9 digits.'); return; }
    if (!bicycle && registration.trim().length < 2) { setError('Enter your vehicle number.'); return; }
    if (!bicycle && licence.trim().length < 5) { setError('Enter your driving licence number.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const updated = await riderRequest<RiderProfile>('/riders/me', {
        method: 'PATCH',
        bodyData: { phone: phone.trim(), vehicleType, ...(bicycle ? {} : { registration: registration.trim(), licenseNumber: licence.trim() }) },
      });
      onSaved(updated);
      setEditing(false);
      setNotice('Your details were updated.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your details could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  const changePhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true); setError(''); setNotice('');
    try {
      const blob = await resizePhoto(file);
      const token = window.sessionStorage.getItem('rider-access-token') ?? '';
      const response = await fetch(`${API_URL}/riders/me/photo`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` }, body: blob });
      if (!response.ok) throw new Error(await riderResponseError(response, 'The photo could not be uploaded.'));
      const result = await response.json() as { data: { photoUrl: string | null } };
      onSaved({ ...profile, photoUrl: result.data.photoUrl });
      setNotice('Profile picture updated.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The photo could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };
  const vehicleLabel = VEHICLE_LABELS[profile.vehicleType ?? ''] ?? 'Not set';
  const motor = profile.vehicleType !== 'BICYCLE';
  return <section className="rider-content acct">
    <RiderProfileCard profile={profile} uploading={uploading} onPhoto={(file) => void changePhoto(file)} />
    {!profile.photoUrl && <p className="acct-hint"><User aria-hidden="true" />Add a clear photo of your face. Customers see it so they know who is arriving.</p>}
    {motor && !profile.licenseNumber && <p className="acct-hint acct-hint--warn"><ShieldCheck aria-hidden="true" />Add your driving licence number to keep receiving motor vehicle deliveries.</p>}
    {error && <p className="registration-error" role="alert">{error}</p>}
    {notice && <p className="rider-success" role="status">{notice}</p>}

    <div className="acct-group">
      <div className="acct-group__head"><h2>Vehicle &amp; contact</h2>{!editing && <button type="button" onClick={startEdit}>Edit</button>}</div>
      {!editing ? <dl className="acct-list">
        <div><dt>Mobile</dt><dd>{profile.phone ?? 'Not set'}</dd></div>
        <div><dt>Vehicle</dt><dd>{vehicleLabel}</dd></div>
        {motor && <div><dt>Vehicle number</dt><dd>{profile.registration || <span className="acct-missing">Add</span>}</dd></div>}
        {motor && <div><dt>Driving licence</dt><dd>{profile.licenseNumber || <span className="acct-missing">Add</span>}</dd></div>}
        <div><dt>Application</dt><dd><span className={`acct-status acct-status--${profile.status.toLowerCase()}`}>{profile.status === 'APPROVED' ? 'Approved' : profile.status === 'PENDING' ? 'Under review' : profile.status.replaceAll('_', ' ').toLowerCase()}</span></dd></div>
      </dl> : <form className="acct-form" onSubmit={(event) => void submit(event)}>
        <label>Mobile number<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+94771234567" required /></label>
        <div className="field-group">Vehicle<Segmented ariaLabel="Vehicle type" value={vehicleType} onChange={setVehicleType} options={VEHICLE_OPTIONS} /></div>
        {bicycle ? <p className="registration-note rider-note-left">No vehicle number or driving licence is needed for a bicycle.</p> : <>
          <label>Vehicle number<input value={registration} onChange={(event) => setRegistration(event.target.value.toUpperCase())} maxLength={20} placeholder="e.g. WP BAB-1234" required /></label>
          <label>Driving licence number<input value={licence} onChange={(event) => setLicence(event.target.value.toUpperCase())} maxLength={20} placeholder="e.g. B1234567" required /></label>
        </>}
        <div className="acct-form__actions"><button type="button" className="acct-form__cancel" onClick={() => { setEditing(false); setError(''); }}>Cancel</button><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>}
    </div>

    <div className="acct-group">
      <div className="acct-group__head"><h2>Preferences</h2></div>
      <AppearanceSetting />
      <BiometricSetting />
    </div>

    <div className="acct-group">
      <div className="acct-group__head"><h2>Activity</h2></div>
      <button type="button" className="acct-row" onClick={onHistory}><span className="acct-row__icon"><Icon name="history" /></span><span>Delivery history</span><ChevronRight aria-hidden="true" /></button>
    </div>

    <button type="button" className="acct-signout" onClick={onSignOut}><LogOut aria-hidden="true" />Sign out</button>
    <DeleteRiderAccount onDeleted={onSignOut} />
  </section>;
}

type RiderStats = { name: string; email: string | null; memberSince: string | null; totalRides: number; deliveries: number; documentRuns: number; rating: number | null; ratingCount: number };

/** Profile header: photo, name, verification and the three numbers riders care about. */
function RiderProfileCard({ profile, uploading, onPhoto }: { profile: RiderProfile; uploading?: boolean; onPhoto?: (file: File | undefined) => void }) {
  const [stats, setStats] = useState<RiderStats | null>(null);
  useEffect(() => { riderRequest<RiderStats>('/riders/me/stats').then(setStats).catch(() => setStats(null)); }, []);
  const name = stats?.name ?? 'Rider';
  const initials = name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase() || 'R';
  const vehicle = VEHICLE_LABELS[profile.vehicleType ?? ''] ?? 'Vehicle';
  const since = stats?.memberSince ? new Date(stats.memberSince).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : null;
  return <section className="acct-card">
    <div className="acct-card__top">
      <label className={`acct-avatar ${uploading ? 'is-busy' : ''}`} aria-label={profile.photoUrl ? 'Change profile picture' : 'Add profile picture'}>
        {profile.photoUrl ? <img src={`${API_URL}${profile.photoUrl}`} alt="" /> : <span>{initials}</span>}
        <i aria-hidden="true">+</i>
        {onPhoto && <input type="file" accept="image/*" disabled={uploading} onChange={(event) => { onPhoto(event.target.files?.[0]); event.target.value = ''; }} />}
      </label>
      <div className="acct-card__who">
        <strong>{name}</strong>
        <span className={`rider-id__status rider-id__status--${profile.status.toLowerCase()}`}><ShieldCheck aria-hidden="true" />{profile.status === 'APPROVED' ? 'Verified rider' : profile.status === 'PENDING' ? 'Under review' : profile.status.replaceAll('_', ' ').toLowerCase()}</span>
        <small>{vehicle}{profile.vehicleType !== 'BICYCLE' && profile.registration ? ` · ${profile.registration}` : ''}{since ? ` · since ${since}` : ''}</small>
      </div>
    </div>
    <div className="acct-card__stats">
      <div><strong><Star aria-hidden="true" />{stats?.rating != null ? stats.rating.toFixed(1) : '—'}</strong><small>{stats?.ratingCount ? `${stats.ratingCount} rating${stats.ratingCount === 1 ? '' : 's'}` : 'Rating'}</small></div>
      <div><strong>{stats ? stats.totalRides : '—'}</strong><small>Rides</small></div>
      <div><strong>{stats ? stats.documentRuns : '—'}</strong><small>Document runs</small></div>
    </div>
  </section>;
}

function AppearanceSetting() {
  const [choice, setChoice] = useThemeChoice();
  return <section className="rider-setting"><div><strong>Appearance</strong><small>Dark saves battery at night; Auto follows your phone.</small></div>
    <Segmented ariaLabel="Appearance" value={choice} onChange={(value) => setChoice(value as ThemeChoice)} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Auto' }]} />
  </section>;
}

function EarningsPage() {
  const [earnings, setEarnings] = useState<{ earned: number; pending: number; cashToRemit?: number; settlements?: { id: string; amount: number | string; status: string; reference?: string | null; note?: string | null; createdAt: string }[] }>({ earned: 0, pending: 0, cashToRemit: 0, settlements: [] });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    riderRequest<typeof earnings>('/riders/me/earnings')
      .then((result) => { if (active) setEarnings(result); })
      .catch((caught: unknown) => { if (active) setError(caught instanceof Error ? caught.message : 'Settlement information could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reloadKey]);
  return <section className="rider-content"><div className="shop-heading"><div><p>Earnings</p><h1>Settlements</h1></div><button className="rider-refresh" type="button" onClick={() => setReloadKey((key) => key + 1)} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>{error && <p className="registration-error" role="alert">{error}<button type="button" onClick={() => setReloadKey((key) => key + 1)}>Retry</button></p>}
    <div className="earnings-grid"><article><span>Total earned</span><strong>{loading ? '—' : `LKR ${Number(earnings.earned).toFixed(2)}`}</strong></article><article><span>Pending settlement</span><strong>{loading ? '—' : `LKR ${Number(earnings.pending).toFixed(2)}`}</strong></article><article><span>Cash to hand over</span><strong>{loading ? '—' : `LKR ${Number(earnings.cashToRemit ?? 0).toFixed(2)}`}</strong><small>Cash collected from customers that you still owe Tabibi.</small></article></div>
    <h2 className="rider-section-title">Settlement history</h2>{loading && !earnings.settlements?.length ? <div className="empty-workspace" role="status">Loading settlements…</div> : earnings.settlements?.length ? <div className="delivery-list">{earnings.settlements.map((item) => <article className="delivery-request" key={item.id}><div><strong>{item.reference ?? `Settlement ${item.id.slice(0, 8)}`}</strong><p>{item.status.replaceAll('_', ' ')} · {new Date(item.createdAt).toLocaleDateString()}</p></div><span>LKR {Number(item.amount).toFixed(2)}</span></article>)}</div> : !error && <div className="empty-workspace"><h2>No settlements recorded</h2><p>Completed rider settlements will appear here.</p></div>}</section>;
}


type CourierPlace = { line?: string; latitude?: number; longitude?: number; contactName?: string; contactPhone?: string; name?: string; phone?: string };
type CourierJob = { id: string; kind: 'ATTESTATION_PICKUP' | 'ATTESTATION_RETURN'; status: string; reference: string; serviceName: string | null; earnings: number; from: CourierPlace; to: CourierPlace; distanceKm: number | null; customer: { name: string; phone: string | null; contactName: string | null } | null; pickupSlot: string | null; pickupScheduledAt: string | null; needsCodeToCollect: boolean; needsCodeToDeliver: boolean };

const directions = (place: CourierPlace) => place.latitude != null && place.longitude != null
  ? `https://www.google.com/maps/dir/?api=1&destination=${place.latitude},${place.longitude}`
  : place.line ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place.line)}` : null;

/**
 * Attestation document runs: collect originals from a customer and take them to the agent,
 * or bring attested documents back. The customer's code confirms each handover at their end.
 */
function DocumentJobs({ mode, onAccepted }: { mode: 'open' | 'mine'; onAccepted?: () => void }) {
  const [jobs, setJobs] = useState<CourierJob[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try { setJobs(await riderRequest<CourierJob[]>(`/riders/courier-tasks/${mode}`)); setError(''); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Document jobs could not be loaded.'); }
  }, [mode]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    const onLive = () => void load();
    window.addEventListener('tabibi-live', onLive);
    return () => { window.clearInterval(timer); window.removeEventListener('tabibi-live', onLive); };
  }, [load]);
  const act = async (job: CourierJob, action: 'accept' | 'collect' | 'deliver' | 'release', success: string) => {
    setBusyId(job.id); setError(''); setNotice('');
    try {
      const needsCode = (action === 'collect' && job.needsCodeToCollect) || (action === 'deliver' && job.needsCodeToDeliver);
      await riderRequest(`/riders/courier-tasks/${job.id}/${action}`, { method: 'POST', bodyData: needsCode ? { code: codes[job.id] ?? '' } : {} });
      setNotice(success);
      await load();
      if (action === 'accept') onAccepted?.();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'This job could not be updated.'); }
    finally { setBusyId(''); }
  };
  const visible = mode === 'mine' ? jobs.filter((job) => job.status === 'ASSIGNED' || job.status === 'PICKED_UP') : jobs;
  if (!visible.length && !error) return mode === 'open' ? null : null;
  const label = (job: CourierJob) => job.kind === 'ATTESTATION_PICKUP' ? 'Document pickup' : 'Document return';
  return <section className="doc-jobs">
    <h2>{mode === 'open' ? 'Document pickups and returns' : 'Attestation document runs'}</h2>
    {error && <p className="registration-error" role="alert">{error}</p>}
    {notice && <p className="rider-success" role="status">{notice}</p>}
    {visible.map((job) => {
      const collecting = job.status === 'ASSIGNED';
      const place = collecting || job.status === 'OPEN' ? job.from : job.to;
      const link = directions(place);
      return <article key={job.id} className="offer-card doc-job">
        <header><div><span className="offer-card__earn">LKR {job.earnings.toFixed(2)}</span><small>{label(job)} · {job.serviceName ?? 'Attestation'}</small></div><span className="offer-card__ref">{job.reference}</span></header>
        <ol className="offer-route">
          <li><i className="offer-route__dot offer-route__dot--pickup" /><span><strong>{job.kind === 'ATTESTATION_PICKUP' ? (job.from.contactName ?? job.customer?.name ?? 'Customer') : job.from.name ?? 'Agent'}</strong><small>{job.from.line}</small></span>{job.distanceKm !== null && <em>{job.distanceKm.toFixed(1)} km away</em>}</li>
          <li><i className="offer-route__dot offer-route__dot--drop" /><span><strong>{job.kind === 'ATTESTATION_PICKUP' ? job.to.name ?? 'Attestation agent' : job.customer?.name ?? 'Customer'}</strong><small>{job.to.line}</small></span></li>
        </ol>
        {job.pickupScheduledAt && job.kind === 'ATTESTATION_PICKUP' && <p className="doc-job__slot">Pickup {new Date(job.pickupScheduledAt).toLocaleDateString()} · {job.pickupSlot}</p>}
        {mode === 'open' ? <div className="offer-card__actions"><button type="button" disabled={busyId === job.id} onClick={() => void act(job, 'accept', 'Job accepted. It is in your Active tab.')}>Accept job</button></div> : <>
          <p className="delivery-contact">{link && <a href={link} target="_blank" rel="noreferrer">Directions to {collecting ? 'pickup' : 'drop-off'}</a>}{(job.kind === 'ATTESTATION_PICKUP' && collecting) || (job.kind === 'ATTESTATION_RETURN' && !collecting) ? (job.from.contactPhone ?? job.customer?.phone) && <> · <a href={`tel:${job.from.contactPhone ?? job.customer?.phone}`}>Call customer</a></> : place.phone && <> · <a href={`tel:${place.phone}`}>Call agent</a></>}</p>
          {((collecting && job.needsCodeToCollect) || (!collecting && job.needsCodeToDeliver)) && <label className="doc-job__code">Customer’s code<input inputMode="text" autoCapitalize="characters" maxLength={12} value={codes[job.id] ?? ''} onChange={(event) => setCodes({ ...codes, [job.id]: event.target.value.toUpperCase() })} placeholder="Ask the customer" /></label>}
          <div className="offer-card__actions">
            {collecting && <button type="button" className="decline" disabled={busyId === job.id} onClick={() => void confirmDialog({ title: 'Release this job?', body: 'Another rider can pick it up. Only release it before you collect anything.', confirmLabel: 'Release job', cancelLabel: 'Keep it', tone: 'danger' }).then((ok) => { if (ok) void act(job, 'release', 'Job released.'); })}>Release</button>}
            {collecting
              ? <button type="button" disabled={busyId === job.id || (job.needsCodeToCollect && !(codes[job.id] ?? '').trim())} onClick={() => void act(job, 'collect', job.kind === 'ATTESTATION_PICKUP' ? 'Collected. Take the originals to the agent.' : 'Collected. Take the documents to the customer.')}>{job.kind === 'ATTESTATION_PICKUP' ? 'Collected from customer' : 'Collected from agent'}</button>
              : <button type="button" disabled={busyId === job.id || (job.needsCodeToDeliver && !(codes[job.id] ?? '').trim())} onClick={() => void act(job, 'deliver', 'Delivered. Your earnings were added to Settlements.')}>{job.kind === 'ATTESTATION_PICKUP' ? 'Handed to agent' : 'Delivered to customer'}</button>}
          </div>
        </>}
      </article>;
    })}
  </section>;
}
