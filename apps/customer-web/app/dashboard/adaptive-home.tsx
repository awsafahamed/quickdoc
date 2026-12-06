'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Bike, ChevronDown, ChevronRight, CheckCircle2, ClipboardCheck, KeyRound, MapPin, PackageCheck, Printer, Search, ShieldCheck, Sparkles, Store, Timer, WifiOff } from 'lucide-react';
import { LiveMap, type MapMarker } from '../live-map';
import { currentPosition } from '../native';

type HomeOrder = {
  id: string; backendId?: string; type: string; detail: string; status: string;
  codes?: { label: string; code: string; note: string }[];
};
type NearbyShop = { id: string; name: string; latitude?: number; longitude?: number; isOpen: boolean; rating: number; reviewCount: number; distanceKm: number | null; productCount: number };
type View = 'dashboard' | 'print' | 'shops' | 'attest' | 'orders' | 'documents' | 'addresses' | 'payments' | 'support' | 'profile';

const apiBase = () => (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1').replace(/\/+$/, '');
const COLOMBO = { latitude: 6.9271, longitude: 79.8612 };

type ContextCard = { key: string; tone: 'live' | 'action' | 'info' | 'warn'; icon: ReactNode; title: string; body: string; cta?: { label: string; view: View } };

/**
 * Adaptive home. The screen is generated from the customer's context — what is moving right now,
 * what needs their action, the time of day and where they are — so the most useful thing is
 * always first. A live map of nearby shops is the canvas; controls float on glass above it.
 */
export function AdaptiveHome({ goTo, customerName, orders, apiState, documentsCount }: {
  goTo: (view: View) => void;
  customerName: string;
  orders: HomeOrder[];
  apiState: 'loading' | 'connected' | 'unavailable';
  documentsCount: number;
}) {
  const [now, setNow] = useState<Date | null>(null);
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [shops, setShops] = useState<NearbyShop[]>([]);
  useEffect(() => setNow(new Date()), []);

  // Use location only if already allowed; the home screen never prompts on its own.
  useEffect(() => {
    const permissions = (navigator as Navigator & { permissions?: { query: (d: { name: string }) => Promise<{ state: string }> } }).permissions;
    permissions?.query({ name: 'geolocation' }).then((status) => { if (status.state === 'granted') void currentPosition({ highAccuracy: false }).then(setHere).catch(() => undefined); }).catch(() => undefined);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const query = here ? `?lat=${here.latitude}&lng=${here.longitude}` : '';
    fetch(`${apiBase()}/shops/directory${query}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((result: { data?: NearbyShop[] } | null) => setShops(result?.data ?? []))
      .catch(() => undefined);
    return () => controller.abort();
  }, [here]);

  const hour = now?.getHours();
  const greeting = hour === undefined ? 'Welcome' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const openShops = shops.filter((shop) => shop.isOpen);

  // Context cards, most urgent first.
  const cards = useMemo<ContextCard[]>(() => {
    const list: ContextCard[] = [];
    if (apiState === 'unavailable') list.push({ key: 'offline', tone: 'warn', icon: <WifiOff />, title: 'You’re offline', body: 'We’ll show your orders as soon as the connection is back.' });
    const waiting = orders.filter((order) => order.status === 'PENDING_ACCEPTANCE');
    const preparing = orders.filter((order) => ['ACCEPTED', 'PRINTING', 'READY_FOR_PICKUP'].includes(order.status));
    const shopOf = (order: HomeOrder) => order.detail.split(' · ')[0];
    for (const order of orders.filter((item) => ['RIDER_ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(item.status)).slice(0, 2)) {
      list.push({ key: `live-${order.id}`, tone: 'live', icon: <Bike />, title: order.status === 'RIDER_ASSIGNED' ? 'Rider heading to the shop' : 'On the way to you', body: `${order.id} from ${shopOf(order)}. Keep your delivery PIN ready.`, cta: { label: 'Track', view: 'orders' } });
    }
    for (const order of orders) for (const code of order.codes ?? []) list.push({ key: `code-${order.id}-${code.label}`, tone: 'action', icon: <KeyRound />, title: `${code.label} ${code.code}`, body: code.note, cta: { label: 'Open', view: 'orders' } });
    for (const order of orders.filter((item) => item.status === 'DELIVERED')) list.push({ key: `confirm-${order.id}`, tone: 'action', icon: <PackageCheck />, title: 'Did everything arrive?', body: `Confirm ${order.id} so the shop and rider get paid.`, cta: { label: 'Confirm', view: 'orders' } });
    // Similar orders collapse into one card so the feed stays short.
    if (preparing.length) list.push({ key: 'preparing', tone: 'info', icon: <Printer />, title: preparing.length === 1 ? (preparing[0].status === 'READY_FOR_PICKUP' ? 'Ready — finding a rider' : 'Being printed') : `${preparing.length} orders being prepared`, body: preparing.length === 1 ? `${preparing[0].id} at ${shopOf(preparing[0])}.` : preparing.map((order) => order.id).join(' · '), cta: { label: 'View', view: 'orders' } });
    if (waiting.length) list.push({ key: 'waiting', tone: 'info', icon: <Timer />, title: waiting.length === 1 ? 'Waiting for the shop to accept' : `${waiting.length} orders waiting for shops`, body: waiting.length === 1 ? `${shopOf(waiting[0])} is reviewing ${waiting[0].id}.` : 'Shops usually reply within minutes. We’ll notify you.', cta: { label: 'View', view: 'orders' } });
    if (!orders.length) list.push({ key: 'first', tone: 'info', icon: <Sparkles />, title: 'Your first print in three taps', body: 'Upload any document or photo, choose a nearby shop, pay the rider in cash.', cta: { label: 'Start', view: 'print' } });
    if (hour !== undefined && hour >= 18 && openShops.length) list.push({ key: 'evening', tone: 'info', icon: <Store />, title: `${openShops.length} shop${openShops.length === 1 ? '' : 's'} still open`, body: 'Order now and it can still arrive this evening.', cta: { label: 'Shops', view: 'shops' } });
    return list.slice(0, 4);
  }, [apiState, orders, hour, openShops.length]);

  const markers: MapMarker[] = [
    ...shops.filter((shop) => shop.latitude != null && shop.longitude != null).slice(0, 30).map((shop) => ({ id: shop.id, kind: 'shop' as const, label: `${shop.name}${shop.isOpen ? '' : ' (closed)'}`, latitude: Number(shop.latitude), longitude: Number(shop.longitude), stale: !shop.isOpen })),
    ...(here ? [{ id: 'me', kind: 'destination' as const, label: 'You are here', ...here }] : []),
  ];
  if (!markers.length) markers.push({ id: 'city', kind: 'destination', label: 'Colombo', ...COLOMBO });

  const nearest = openShops[0] ?? shops[0];
  const locate = () => { void currentPosition({ highAccuracy: false }).then(setHere).catch(() => undefined); };

  return <div className="home">
    <header className="home-greet">
      <h1>{greeting}, {customerName}.</h1>
      <p>Find what you need, nearby</p>
    </header>
    <button className="home-search" type="button" onClick={() => goTo('shops')}><Search aria-hidden="true" /><span>Search for a shop, stationery or a form</span></button>
    <section className="home-hero">
      <LiveMap className="home-hero__map" markers={markers} fitKey={markers.map((marker) => marker.id).join("|")} ariaLabel="Print shops near you" labels={markers.length <= 8} minimal padding={{ top: 70, bottom: 70 }} />
      <button type="button" className="home-hero__loc glass" onClick={locate}><MapPin aria-hidden="true" />{here ? 'Current location' : 'Use my location'}<ChevronDown aria-hidden="true" /></button>
      {nearest && <button type="button" className="home-hero__shop glass" onClick={() => goTo('shops')}><Store aria-hidden="true" /><span>{nearest.name}</span><ChevronRight aria-hidden="true" /></button>}
    </section>
    <section className="quick-strip" aria-label="Quick actions">
      <button type="button" onClick={() => goTo('print')}><Printer aria-hidden="true" /><span><strong>Print</strong><small>PDF, Word, photos</small></span></button>
      <button type="button" onClick={() => goTo('shops')}><Store aria-hidden="true" /><span><strong>{openShops.length ? `${openShops.length} open nearby` : 'Shops'}</strong><small>Find shops</small></span></button>
      <button type="button" onClick={() => goTo('attest')}><ShieldCheck aria-hidden="true" /><span><strong>Attest</strong><small>View details</small></span></button>
    </section>

    {cards.length > 0 && <section className="now-feed" aria-label="Right now">
      {cards.map((card) => <article key={card.key} className={`now-card glass now-card--${card.tone}`}>
        <span className="now-card__icon" aria-hidden="true">{card.icon}</span>
        <div><strong>{card.title}</strong><p>{card.body}</p></div>
        {card.cta && <button type="button" className="now-card__cta" onClick={() => goTo(card.cta!.view)}>{card.cta.label}<ArrowRight aria-hidden="true" /></button>}
      </article>)}
    </section>}

    <section className="service-tiles" aria-label="Services">
      <ServiceTile icon={<Printer />} title="Print & Deliver" body="PDF, Word, photos" onClick={() => goTo('print')} accent="blue" />
      <ServiceTile icon={<Store />} title="Shops & Stationery" body="Pens, folders, paper" onClick={() => goTo('shops')} accent="violet" />
      <ServiceTile icon={<ClipboardCheck />} title="Attest & Return" body="Rider collects originals" onClick={() => goTo('attest')} accent="teal" />
      <ServiceTile icon={<PackageCheck />} title="Orders" body={documentsCount ? `Track & manage · ${documentsCount} docs` : 'Track & manage'} onClick={() => goTo('orders')} accent="amber" />
    </section>

    <section className="trust-strip" aria-label="Why Tabibi">
      <span><CheckCircle2 aria-hidden="true" />Pay cash on delivery</span>
      <span><MapPin aria-hidden="true" />Live rider tracking</span>
      <span><ShieldCheck aria-hidden="true" />Private files</span>
    </section>
  </div>;
}

function ServiceTile({ icon, title, body, onClick, accent }: { icon: ReactNode; title: string; body: string; onClick: () => void; accent: 'blue' | 'violet' | 'teal' | 'amber' }) {
  return <button type="button" className={`service-tile glass service-tile--${accent}`} onClick={onClick}>
    <span className="service-tile__icon" aria-hidden="true">{icon}</span>
    <strong>{title}</strong>
    <small>{body}</small>
    <span className="service-tile__go" aria-hidden="true"><ChevronRight /></span>
  </button>;
}
