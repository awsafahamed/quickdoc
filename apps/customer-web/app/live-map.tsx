'use client';

import 'leaflet/dist/leaflet.css';
import './live-map.css';
import { resolvedTheme, useResolvedTheme } from './theme';
import { useEffect, useRef, useState } from 'react';
import type { LatLngExpression, Map as LeafletMap, Marker, Polyline } from 'leaflet';

export type MapMarker = {
  id: string;
  latitude: number;
  longitude: number;
  kind: 'rider' | 'shop' | 'destination';
  label: string;
  heading?: number | null;
  stale?: boolean;
};

type Props = {
  markers: MapMarker[];
  /** Path already travelled (oldest first). */
  trail?: [number, number][];
  /** Remaining leg drawn as a dashed line, e.g. rider → destination. */
  route?: [number, number][];
  /** Changing this value re-fits the map to all markers. */
  fitKey?: string;
  className?: string;
  ariaLabel?: string;
  /** Show a name label under shop and destination pins (pickup / drop-off). */
  labels?: boolean;
  /** Space (px) kept free for floating panels so pins never sit under them. */
  padding?: { top?: number; bottom?: number };
  /** Hide the zoom buttons for a clean, map-first canvas (pinch and scroll still zoom). */
  minimal?: boolean;
};

// Map tiles. Default: OpenStreetMap standard tiles, which need no key (dark mode darkens them with a
// CSS filter). For the muted look, set NEXT_PUBLIC_MAP_TILE_URL (light) and NEXT_PUBLIC_MAP_TILE_URL_DARK
// to a tile URL template from your tile provider (it may include that provider's key), and
// NEXT_PUBLIC_MAP_ATTRIBUTION for its credit line.
const DEFAULT_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const CUSTOM_LIGHT = process.env.NEXT_PUBLIC_MAP_TILE_URL || '';
const CUSTOM_DARK = process.env.NEXT_PUBLIC_MAP_TILE_URL_DARK || '';
const TILE_URLS = { light: CUSTOM_LIGHT || DEFAULT_TILES, dark: CUSTOM_DARK || CUSTOM_LIGHT || DEFAULT_TILES };
// Light tiles shown in dark mode get darkened with CSS; a dedicated dark tile URL does not.
const DARKEN_IN_DARK_MODE = !CUSTOM_DARK;
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const glyphs: Record<MapMarker['kind'], string> = {
  rider: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 18-7-4-7 4z"/></svg>',
  shop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16v10H4zM3 6h18l-1 4H4zM9 20v-5h6v5"/></svg>',
  destination: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-7 9 7v9h-6v-6H9v6H3z"/></svg>',
};

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

function iconHtml(marker: MapMarker, labels: boolean) {
  const rotation = marker.kind === 'rider' && typeof marker.heading === 'number' ? marker.heading : 0;
  return `<div class="map-pin map-pin--${marker.kind}${marker.stale ? ' map-pin--stale' : ''}" title="${escapeHtml(marker.label)}">`
    + (marker.kind === 'rider' && !marker.stale ? '<span class="map-pin__pulse"></span>' : '')
    + `<span class="map-pin__body" style="--heading:${rotation}deg">${glyphs[marker.kind]}</span>`
    + (labels && marker.kind !== 'rider' ? `<span class="map-pin__label">${escapeHtml(marker.label)}</span>` : '')
    + '</div>';
}

/**
 * Live delivery map. Leaflet is loaded only in the browser; markers and lines are updated
 * in place so frequent GPS updates animate smoothly instead of redrawing the map.
 */
export function LiveMap({ markers, trail = [], route = [], fitKey, className, ariaLabel = 'Delivery map', labels = false, padding, minimal = false }: Props) {
  const container = useRef<HTMLDivElement | null>(null);
  const map = useRef<LeafletMap | null>(null);
  const leaflet = useRef<typeof import('leaflet') | null>(null);
  const markerLayers = useRef(new Map<string, Marker>());
  const iconCache = useRef(new Map<string, string>());
  const tiles = useRef<import('leaflet').TileLayer | null>(null);
  const theme = useResolvedTheme();
  useEffect(() => { tiles.current?.setUrl(TILE_URLS[theme]); }, [theme]);
  const trailLayer = useRef<Polyline | null>(null);
  const routeLayer = useRef<Polyline | null>(null);
  const lastFit = useRef<string | undefined>(undefined);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then((L) => {
      if (cancelled || !container.current || map.current) return;
      leaflet.current = L;
      map.current = L.map(container.current, { zoomControl: !minimal, attributionControl: true }).setView([7.8731, 80.7718], 7);
      map.current.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>');
      tiles.current = L.tileLayer(TILE_URLS[resolvedTheme()], { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map.current);
      // Pins glide between GPS fixes, but must snap while the camera zooms.
      const host = container.current;
      map.current.on('zoomstart', () => host.classList.add('live-map--zooming'));
      map.current.on('zoomend', () => window.setTimeout(() => host.classList.remove('live-map--zooming'), 60));
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      markerLayers.current.clear();
      trailLayer.current = null;
      routeLayer.current = null;
    };
  }, []);

  useEffect(() => {
    const L = leaflet.current;
    const instance = map.current;
    if (!ready || !L || !instance) return;
    const seen = new Set<string>();
    for (const marker of markers) {
      seen.add(marker.id);
      const position: LatLngExpression = [marker.latitude, marker.longitude];
      const html = iconHtml(marker, labels);
      const icon = L.divIcon({ className: 'map-pin-wrapper', html, iconSize: [40, 40], iconAnchor: [20, 20] });
      const existing = markerLayers.current.get(marker.id);
      if (existing) {
        // Moving only updates the position, so the CSS transition glides the pin; the icon is
        // rebuilt only when it actually changed (keeps the pulse animation running).
        existing.setLatLng(position);
        if (iconCache.current.get(marker.id) !== html) existing.setIcon(icon);
      } else {
        markerLayers.current.set(marker.id, L.marker(position, { icon, title: marker.label, keyboard: false, zIndexOffset: marker.kind === 'rider' ? 1000 : 0 }).addTo(instance));
      }
      iconCache.current.set(marker.id, html);
    }
    for (const [id, layer] of markerLayers.current) {
      if (!seen.has(id)) { layer.remove(); markerLayers.current.delete(id); iconCache.current.delete(id); }
    }
    if (trail.length > 1) {
      if (trailLayer.current) trailLayer.current.setLatLngs(trail);
      else trailLayer.current = L.polyline(trail, { color: '#155eef', weight: 5, opacity: 0.85, lineCap: 'round' }).addTo(instance);
    } else if (trailLayer.current) { trailLayer.current.remove(); trailLayer.current = null; }
    if (route.length > 1) {
      if (routeLayer.current) routeLayer.current.setLatLngs(route);
      else routeLayer.current = L.polyline(route, { color: '#155eef', weight: 3, opacity: 0.6, dashArray: '6 8' }).addTo(instance);
    } else if (routeLayer.current) { routeLayer.current.remove(); routeLayer.current = null; }

    const key = fitKey ?? markers.map((marker) => marker.id).join('|');
    if (key !== lastFit.current && markers.length) {
      lastFit.current = key;
      fitAll();
    }
  }, [ready, markers, trail, route, fitKey]);

  const fitAll = () => {
    const L = leaflet.current;
    const instance = map.current;
    if (!L || !instance || !markers.length) return;
    instance.invalidateSize();
    const top = padding?.top ?? 0;
    const bottom = padding?.bottom ?? 0;
    const bounds = L.latLngBounds(markers.map((marker) => [marker.latitude, marker.longitude] as [number, number]));
    instance.fitBounds(markers.length === 1 ? L.latLngBounds([[markers[0].latitude - 0.004, markers[0].longitude - 0.004], [markers[0].latitude + 0.004, markers[0].longitude + 0.004]]) : bounds, { paddingTopLeft: [40, 40 + top], paddingBottomRight: [40, 40 + bottom], maxZoom: 16 });
  };

  return (
    <div className={`live-map ${theme === 'dark' && DARKEN_IN_DARK_MODE ? 'live-map--dark-filter' : ''} ${className ?? ''}`}>
      <div ref={container} className="live-map__canvas" role="region" aria-label={ariaLabel} />
      {ready && markers.length > 0 && <button type="button" className="live-map__recenter" onClick={fitAll} aria-label="Show everyone on the map">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
      </button>}
    </div>
  );
}
