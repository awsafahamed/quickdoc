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
export function detectCurrentAddress(): Promise<CurrentAddress> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Location is not available in this browser. Type the address instead.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const latitude = Number(coords.latitude.toFixed(7));
        const longitude = Number(coords.longitude.toFixed(7));
        reverseGeocode(latitude, longitude)
          .then((found) => resolve({ ...found, addressFound: true }))
          .catch(() => resolve({ formattedAddress: '', latitude, longitude, addressFound: false }));
      },
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED
        ? 'Location access is blocked. Allow location for this site in your browser settings, or type the address.'
        : 'Your location could not be found. Type the address instead.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  });
}
