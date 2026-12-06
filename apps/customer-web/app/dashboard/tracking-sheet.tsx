'use client';

import { useEffect, useRef, useState } from 'react';
import { LiveMap, type MapMarker } from '../live-map';
import { OrderChatSheet } from './shops';

type Tracking = {
  orderId: string;
  reference: string;
  status: string;
  trackable: boolean;
  stage: 'TO_SHOP' | 'TO_CUSTOMER' | null;
  shop: { name: string; address: string; phone: string; latitude?: number; longitude?: number };
  destination: { line: string | null; latitude?: number; longitude?: number };
  rider: { name: string; phone: string | null; vehicleType: string | null; registration: string | null; photoUrl?: string | null } | null;
  location: { latitude: number; longitude: number; headingDeg: number | null; recordedAt: string; stale: boolean } | null;
  trail: [number, number][];
  distanceRemainingKm: number | null;
  etaMinutes: number | null;
};

const POLL_MS = 5000;
const vehicles: Record<string, string> = { BICYCLE: 'Bicycle', BIKE: 'Motorbike', TUK: 'Three-wheeler', CAR: 'Car' };

function minutesAgo(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

/** Live map of the customer's delivery, refreshed every few seconds while open. */
const apiOrigin = () => process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';

export function TrackingSheet({ orderId, deliveryPin, onClose }: { orderId: string; deliveryPin?: string | null; onClose: () => void }) {
  const [tracking, setTracking] = useState<Tracking | null>(null);
  const [error, setError] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let active = true;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const token = window.sessionStorage.getItem('print-attest-access-token');
        const response = await fetch(`${apiUrl}/customer/orders/${encodeURIComponent(orderId)}/tracking`, { headers: { Authorization: `Bearer ${token ?? ''}` }, cache: 'no-store' });
        const result = await response.json().catch(() => null) as { data?: Tracking; message?: string } | null;
        if (!response.ok || !result?.data) throw new Error(result?.message ?? 'Tracking is unavailable right now.');
        if (active) { setTracking(result.data); setError(''); }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : 'Tracking is unavailable right now.');
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('keydown', onKey); };
  }, [orderId]);

  const markers: MapMarker[] = [];
  if (tracking?.shop.latitude !== undefined && tracking.shop.longitude !== undefined) markers.push({ id: 'shop', kind: 'shop', label: tracking.shop.name, latitude: tracking.shop.latitude, longitude: tracking.shop.longitude });
  if (tracking?.destination.latitude !== undefined && tracking.destination.longitude !== undefined) markers.push({ id: 'home', kind: 'destination', label: 'Your address', latitude: tracking.destination.latitude, longitude: tracking.destination.longitude });
  if (tracking?.location) markers.push({ id: 'rider', kind: 'rider', label: tracking.rider?.name ?? 'Rider', latitude: tracking.location.latitude, longitude: tracking.location.longitude, heading: tracking.location.headingDeg, stale: tracking.location.stale });
  const route: [number, number][] = [];
  if (tracking?.location) {
    route.push([tracking.location.latitude, tracking.location.longitude]);
    if (tracking.stage === 'TO_SHOP' && tracking.shop.latitude !== undefined && tracking.shop.longitude !== undefined) route.push([tracking.shop.latitude, tracking.shop.longitude]);
    if (tracking.destination.latitude !== undefined && tracking.destination.longitude !== undefined) route.push([tracking.destination.latitude, tracking.destination.longitude]);
  }
  const steps = [
    { label: 'Rider assigned', done: Boolean(tracking?.trackable) },
    { label: 'Picked up', done: tracking?.stage === 'TO_CUSTOMER' || tracking?.status === 'DELIVERED' },
    { label: 'On the way', done: tracking?.status === 'OUT_FOR_DELIVERY' || tracking?.status === 'DELIVERED' },
    { label: 'Delivered', done: tracking?.status === 'DELIVERED' || tracking?.status === 'COMPLETED' },
  ];
  const headline = !tracking ? 'Loading live tracking…'
    : !tracking.trackable ? (tracking.status === 'DELIVERED' || tracking.status === 'COMPLETED' ? 'Delivered' : 'Tracking starts when a rider is assigned')
      : tracking.etaMinutes !== null ? `Arriving in about ${tracking.etaMinutes} min`
        : tracking.stage === 'TO_SHOP' ? 'Rider is heading to the shop' : 'Rider is on the way';

  return (
    <div className="tracking-layer" role="dialog" aria-modal="true" aria-label={`Track order ${tracking?.reference ?? ''}`}>
      <button className="tracking-backdrop" type="button" aria-label="Close tracking" onClick={onClose} />
      <section className="tracking-sheet">
        <header className="tracking-sheet__header">
          <button type="button" className="tracking-close" aria-label="Close tracking" onClick={onClose}>‹</button>
          <div><strong>{tracking?.reference ?? 'Your order'}</strong><small>{tracking?.location ? `Updated ${minutesAgo(tracking.location.recordedAt)}` : 'Live delivery'}</small></div>
        </header>
        <LiveMap className="tracking-map" markers={markers} trail={tracking?.trail ?? []} route={route} ariaLabel="Live delivery map" fitKey={`${tracking?.stage ?? ''}:${markers.map((marker) => marker.id).join('|')}`} />
        <div className="tracking-panel">
          <h2>{headline}</h2>
          {tracking?.distanceRemainingKm !== null && tracking?.distanceRemainingKm !== undefined && <p className="tracking-sub">{tracking.distanceRemainingKm} km away · {tracking.stage === 'TO_SHOP' ? `collecting from ${tracking.shop.name}` : 'heading to you'}</p>}
          {tracking?.location?.stale && <p className="tracking-warning">The rider’s phone hasn’t updated their location recently. Their last position is shown.</p>}
          {error && <p className="tracking-warning" role="alert">{error}</p>}
          <ol className="tracking-steps">{steps.map((step) => <li key={step.label} className={step.done ? 'done' : ''}><i />{step.label}</li>)}</ol>
          {tracking?.rider && <div className="tracking-rider">
            <span className="tracking-rider__avatar">{tracking.rider.photoUrl ? <img src={`${apiOrigin()}${tracking.rider.photoUrl}`} alt="" /> : tracking.rider.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()}</span>
            <span><strong>{tracking.rider.name}</strong><small>{[tracking.rider.vehicleType ? vehicles[tracking.rider.vehicleType] ?? tracking.rider.vehicleType : null, tracking.rider.registration].filter(Boolean).join(' · ') || 'Tabibi rider'}</small></span>
            <span className="tracking-actions">
              <button type="button" className="tracking-call tracking-call--chat" onClick={() => setChatOpen(true)}>Message</button>
              {tracking.rider.phone && <a className="tracking-call" href={`tel:${tracking.rider.phone}`}>Call</a>}
            </span>
          </div>}
          {chatOpen && tracking?.rider && <OrderChatSheet orderId={orderId} reference={tracking.reference} shopName={tracking.rider.name} path="rider-messages" emptyText="Message your rider — gate codes, landmarks or where to meet. Your number stays private." onClose={() => setChatOpen(false)} />}
          {deliveryPin && tracking?.trackable && <div className="tracking-pin"><span>Delivery PIN</span><strong>{deliveryPin}</strong><small>Share only when your documents are in your hands.</small></div>}
        </div>
      </section>
    </div>
  );
}
