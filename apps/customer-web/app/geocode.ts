import { currentPosition } from './native';

export type GeocodedAddress = { formattedAddress: string; latitude: number; longitude: number };

async function lookup(query: string): Promise<GeocodedAddress> {
  const response = await fetch(`/api/geocode?${query}`, { cache: 'no-store' });
  const result = await response.json().catch(() => null) as { data?: GeocodedAddress; message?: string } | null;
  if (!response.ok || !result?.data) throw new Error(result?.message ?? 'Address lookup is unavailable right now.');
  return result.data;
}

/** Looks up coordinates for a typed address through this portal's server-side geocoding route. */
export function geocodeAddress(address: string): Promise<GeocodedAddress> {
  return lookup(`address=${encodeURIComponent(address.trim())}`);
}

/** The street address at a position. */
export function reverseGeocode(latitude: number, longitude: number): Promise<GeocodedAddress> {
  return lookup(`lat=${latitude}&lng=${longitude}`);
}

export type CurrentAddress = GeocodedAddress & { addressFound: boolean };

/**
 * Asks the browser for the device's position, then fills in the street address there.
 * If the address can't be looked up, the position is still returned (addressFound = false)
 * so delivery can be priced and the rider can navigate; the person types the address.
 */
export async function detectCurrentAddress(): Promise<CurrentAddress> {
  const position = await currentPosition();
  const latitude = Number(position.latitude.toFixed(7));
  const longitude = Number(position.longitude.toFixed(7));
  try {
    return { ...(await reverseGeocode(latitude, longitude)), addressFound: true };
  } catch {
    return { formattedAddress: '', latitude, longitude, addressFound: false };
  }
}
