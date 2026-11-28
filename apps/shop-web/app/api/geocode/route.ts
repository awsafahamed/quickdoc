import { NextRequest, NextResponse } from 'next/server';

/**
 * Server-side address lookup, both ways:
 * - `?address=…`      → coordinates for a typed address
 * - `?lat=…&lng=…`    → the street address at a position (used to fill in "my current address")
 *
 * GOOGLE_MAPS_API_KEY is read only here, so the key is never sent to browsers (it must NOT be
 * prefixed with NEXT_PUBLIC_). Without a key, or if Google fails, OpenStreetMap's Nominatim is
 * used instead so the feature still works.
 *
 * Abuse controls: same-origin requests only, bounded input, and a small per-IP budget per
 * server instance. Also restrict the key in Google Cloud to the Geocoding API.
 */
export const dynamic = 'force-dynamic';

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const hits = new Map<string, { count: number; resetAt: number }>();
const USER_AGENT = 'QuickDoc/1.0 (address lookup)';

function rateLimited(ip: string) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    if (hits.size > 5000) for (const [key, value] of hits) if (value.resetAt <= now) hits.delete(key);
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

type Found = { formattedAddress: string; latitude: number; longitude: number };
type GoogleResponse = {
  status: string;
  results: { formatted_address: string; geometry: { location: { lat: number; lng: number } } }[];
};
type NominatimPlace = { display_name: string; lat: string; lon: string };

const round = (value: number) => Number(value.toFixed(7));

async function google(params: Record<string, string>): Promise<Found | null | 'none'> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  url.searchParams.set('key', key);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const result = await response.json() as GoogleResponse;
    if (result.status === 'ZERO_RESULTS') return 'none';
    if (result.status !== 'OK' || !result.results.length) {
      // REQUEST_DENIED / OVER_QUERY_LIMIT usually mean the key or its restrictions need attention.
      console.error(`Google geocoding failed with status ${result.status}`);
      return null;
    }
    const best = result.results[0];
    return { formattedAddress: best.formatted_address, latitude: round(best.geometry.location.lat), longitude: round(best.geometry.location.lng) };
  } catch {
    return null;
  }
}

async function nominatim(path: 'search' | 'reverse', params: Record<string, string>): Promise<Found | null | 'none'> {
  const url = new URL(`https://nominatim.openstreetmap.org/${path}`);
  for (const [name, value] of Object.entries({ ...params, format: 'jsonv2' })) url.searchParams.set(name, value);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' } });
    if (!response.ok) return null;
    const result = await response.json() as NominatimPlace | NominatimPlace[] | { error?: string };
    const place = Array.isArray(result) ? result[0] : 'display_name' in result ? result : undefined;
    if (!place) return 'none';
    return { formattedAddress: place.display_name, latitude: round(Number(place.lat)), longitude: round(Number(place.lon)) };
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if ((origin && origin !== request.nextUrl.origin) || (fetchSite && !['same-origin', 'none'].includes(fetchSite))) {
    return NextResponse.json({ message: 'Address lookup is only available from QuickDoc.' }, { status: 403 });
  }
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (rateLimited(ip)) {
    return NextResponse.json({ message: 'Too many address lookups. Wait a minute and try again.' }, { status: 429 });
  }

  const params = request.nextUrl.searchParams;
  let found: Found | null | 'none';
  if (params.has('lat') || params.has('lng')) {
    const latitude = Number(params.get('lat'));
    const longitude = Number(params.get('lng'));
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      return NextResponse.json({ message: 'That location is not valid.' }, { status: 400 });
    }
    found = await google({ latlng: `${latitude},${longitude}` });
    if (found === null) found = await nominatim('reverse', { lat: String(latitude), lon: String(longitude), zoom: '18', addressdetails: '0' });
    // Keep the device's own position; the address is the nearest street address to it.
    if (found && found !== 'none') found = { ...found, latitude: round(latitude), longitude: round(longitude) };
  } else {
    const address = params.get('address')?.trim() ?? '';
    if (address.length < 5 || address.length > 300) {
      return NextResponse.json({ message: 'Enter a complete address to look it up.' }, { status: 400 });
    }
    found = await google({ address, region: process.env.GOOGLE_MAPS_REGION ?? 'lk' });
    if (found === null) found = await nominatim('search', { q: address, limit: '1' });
  }

  if (found === 'none') {
    return NextResponse.json({ message: 'That address could not be found. Add the street, area and city.' }, { status: 404 });
  }
  if (!found) {
    return NextResponse.json({ message: 'Address lookup is temporarily unavailable. Type the address instead.' }, { status: 502 });
  }
  return NextResponse.json({ data: found }, { headers: { 'Cache-Control': 'no-store' } });
}
