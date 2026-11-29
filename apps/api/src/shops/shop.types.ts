export interface PrintShop {
  id: string;
  name: string;
  /** Versioned public picture path relative to the API base, e.g. /shops/{id}/logo?v=…; null when none. */
  logoUrl: string | null;
  description: string;
  address: string;
  /** Public shop location, shown on the customer's delivery map. */
  latitude: number;
  longitude: number;
  distanceKm: number | null;
  rating: number;
  reviewCount: number;
  estimatedMinutes: number;
  operatingStatus: 'OPEN' | 'CLOSED';
  capabilities: string[];
  supportedPaperSizes: string[];
  colourPrinting: boolean;
  services: { code: string; name: string; description: string; price: number }[];
  printPrices: { paperSize: string; colour: boolean; duplex: boolean; pricePerSide: number }[];
}
