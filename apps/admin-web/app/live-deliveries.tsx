'use client';

import { useEffect, useMemo, useState } from 'react';
import { adminRequest, AdminApiError } from './admin-api';
import { LiveMap, type MapMarker } from './live-map';

type LiveDelivery = {
  orderId: string;
  reference: string;
  status: string;
  stage: 'TO_SHOP' | 'TO_CUSTOMER' | null;
  customerName: string;
  shop: { name: string; address: string; phone: string; latitude?: number; longitude?: number };
  destination: { line: string | null; latitude?: number; longitude?: number };
  rider: { name: string; phone: string | null; vehicleType: string | null } | null;
  location: { latitude: number; longitude: number; headingDeg: number | null; recordedAt: string; stale: boolean } | null;
  trail: [number, number][];
  distanceRemainingKm: number | null;
  etaMinutes: number | null;
};

const statusLabel: Record<string, string> = { RIDER_ASSIGNED: 'Going to shop', PICKED_UP: 'Picked up', OUT_FOR_DELIVERY: 'Out for delivery' };

function ago(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  return seconds < 60 ? `${seconds}s ago` : `${Math.round(seconds / 60)} min ago`;
}

/** Operations map: every delivery in progress with the rider's live position. */
export function LiveDeliveriesPage({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [deliveries, setDeliveries] = useState<LiveDelivery[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const result = await adminRequest<{ data: LiveDelivery[] }>('/admin/deliveries/live');
        if (active) { setDeliveries(result.data); setError(''); }
      } catch (reason) {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : 'Live deliveries could not be loaded.');
        if (reason instanceof AdminApiError && reason.status === 401) onSessionExpired();
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const poll = window.setInterval(() => void load(), 8000);
    const clock = window.setInterval(() => setTick((value) => value + 1), 15000);
    return () => { active = false; window.clearInterval(poll); window.clearInterval(clock); };
  }, []);

  const selected = deliveries.find((delivery) => delivery.orderId === selectedId) ?? null;
  const markers = useMemo<MapMarker[]>(() => {
    const items: MapMarker[] = [];
    for (const delivery of deliveries) {
      if (delivery.location) items.push({ id: `rider-${delivery.orderId}`, kind: 'rider', label: `${delivery.reference} · ${delivery.rider?.name ?? 'Rider'}`, latitude: delivery.location.latitude, longitude: delivery.location.longitude, heading: delivery.location.headingDeg, stale: delivery.location.stale });
    }
    const focus = selected ?? (deliveries.length === 1 ? deliveries[0] : null);
    if (focus) {
      if (focus.shop.latitude !== undefined && focus.shop.longitude !== undefined) items.push({ id: `shop-${focus.orderId}`, kind: 'shop', label: focus.shop.name, latitude: focus.shop.latitude, longitude: focus.shop.longitude });
      if (focus.destination.latitude !== undefined && focus.destination.longitude !== undefined) items.push({ id: `drop-${focus.orderId}`, kind: 'destination', label: focus.customerName, latitude: focus.destination.latitude, longitude: focus.destination.longitude });
    }
    return items;
  }, [deliveries, selected]);
  const focus = selected ?? (deliveries.length === 1 ? deliveries[0] : null);
  const liveCount = deliveries.filter((delivery) => delivery.location && !delivery.location.stale).length;

  return <section className="admin-content live-page">
    <div className="admin-heading"><div><p className="admin-eyebrow">Operations</p><h1>Live deliveries</h1><p className="admin-heading__description">Every delivery in progress, with riders’ live GPS. Updates every few seconds.</p></div></div>
    <div className="live-stats"><span><strong>{deliveries.length}</strong> in progress</span><span><strong>{liveCount}</strong> sharing live location</span><span><strong>{deliveries.length - liveCount}</strong> no recent location</span></div>
    {error && <p className="live-error" role="alert">{error}</p>}
    <div className="live-layout">
      <LiveMap className="live-map-panel" markers={markers} trail={focus?.trail ?? []} ariaLabel="Live deliveries map" fitKey={`${selectedId}:${deliveries.map((delivery) => delivery.orderId).join('|')}`} />
      <div className="live-list" role="list">
        {loading && !deliveries.length ? <p className="live-empty">Loading live deliveries…</p> : !deliveries.length ? <p className="live-empty">No deliveries are in progress right now.</p> : deliveries.map((delivery) => (
          <button key={delivery.orderId} role="listitem" type="button" className={`live-item ${selectedId === delivery.orderId ? 'live-item--active' : ''}`} onClick={() => setSelectedId(selectedId === delivery.orderId ? '' : delivery.orderId)}>
            <span className="live-item__top"><strong>{delivery.reference}</strong><span className={`live-badge live-badge--${delivery.location ? (delivery.location.stale ? 'stale' : 'live') : 'none'}`}>{delivery.location ? (delivery.location.stale ? `Last seen ${ago(delivery.location.recordedAt)}` : 'Live') : 'No GPS yet'}</span></span>
            <span className="live-item__meta">{statusLabel[delivery.status] ?? delivery.status} · {delivery.rider?.name ?? 'Rider'}{delivery.etaMinutes !== null ? ` · ETA ${delivery.etaMinutes} min` : ''}</span>
            <span className="live-item__route">{delivery.shop.name} → {delivery.customerName}{delivery.distanceRemainingKm !== null ? ` · ${delivery.distanceRemainingKm} km left` : ''}</span>
            {selectedId === delivery.orderId && delivery.rider?.phone && <a className="live-item__call" href={`tel:${delivery.rider.phone}`} onClick={(event) => event.stopPropagation()}>Call rider {delivery.rider.phone}</a>}
          </button>
        ))}
      </div>
    </div>
  </section>;
}
