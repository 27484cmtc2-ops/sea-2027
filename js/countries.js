// One colour per country, used by the pins, the date slider and the legend.
// Colours are handed out from COUNTRY_PALETTE (config.js) in the order the trip reaches each
// country. To pick them yourself, add to the locked data: "countryColors": { "<country>": "#hex" }.
import { COUNTRY_PALETTE } from './config.js';

let colors = new Map();

export function initCountries(trip) {
  colors = new Map();
  const own = trip.countryColors || {};
  for (const s of trip.stops) {
    if (colors.has(s.country)) continue;
    colors.set(s.country, { color: own[s.country] || COUNTRY_PALETTE[colors.size % COUNTRY_PALETTE.length], flag: s.flag || '' });
  }
  return colors;
}

export const countryColor = country => colors.get(country)?.color || COUNTRY_PALETTE[0];
export const countries = () => [...colors].map(([name, v]) => ({ name, ...v }));
