// Map style that follows the app theme. Set NEXT_PUBLIC_MAP_PROVIDER to "maptiler" or "stadia" and
// NEXT_PUBLIC_MAP_KEY to that provider's key to get a muted light map and a matching dark map.
// Without a provider the maps use OpenStreetMap (or NEXT_PUBLIC_MAP_TILE_URL / _DARK if set), and
// dark mode darkens those tiles with a CSS filter.
const OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const provider = (process.env.NEXT_PUBLIC_MAP_PROVIDER || '').toLowerCase();
const key = process.env.NEXT_PUBLIC_MAP_KEY || '';

type Style = { light: string; dark: string; dedicatedDark: boolean; attribution: string };

function build(): Style {
  if (provider === 'maptiler' && key) {
    const url = (id: string) => `https://api.maptiler.com/maps/${id}/256/{z}/{x}/{y}.png?key=${encodeURIComponent(key)}`;
    return { light: url('dataviz-light'), dark: url('dataviz-dark'), dedicatedDark: true,
      attribution: '&copy; <a href="https://www.maptiler.com/copyright/">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
  }
  if (provider === 'stadia') {
    const url = (id: string) => `https://tiles.stadiamaps.com/tiles/${id}/{z}/{x}/{y}{r}.png${key ? `?api_key=${encodeURIComponent(key)}` : ''}`;
    return { light: url('alidade_smooth'), dark: url('alidade_smooth_dark'), dedicatedDark: true,
      attribution: '&copy; <a href="https://stadiamaps.com/">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
  }
  const light = process.env.NEXT_PUBLIC_MAP_TILE_URL || OSM;
  const dark = process.env.NEXT_PUBLIC_MAP_TILE_URL_DARK || '';
  return { light, dark: dark || light, dedicatedDark: Boolean(dark), attribution: process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ?? OSM_CREDIT };
}

export const mapStyle = build();
