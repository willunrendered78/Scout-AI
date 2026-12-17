import { hashString } from "./model";

// The map is an illustrative SVG, not a real basemap. Pins are projected from
// lat/lng onto it; prospects without coordinates sit near their city center.
export const MAP_W = 800;
export const MAP_H = 680;
const BOUNDS = { minLng: -79.12, maxLng: -78.42, minLat: 35.62, maxLat: 36.1 };

export const CITY_CENTERS = {
  Raleigh: { lat: 35.7796, lng: -78.6382 },
  Durham: { lat: 35.994, lng: -78.8986 },
  Cary: { lat: 35.7915, lng: -78.7811 },
  "Chapel Hill": { lat: 35.9132, lng: -79.0558 },
  Morrisville: { lat: 35.8235, lng: -78.8256 },
  Apex: { lat: 35.7327, lng: -78.8503 },
  "Wake Forest": { lat: 35.9799, lng: -78.5097 },
  Garner: { lat: 35.7113, lng: -78.6142 },
};

export const CITY_NAMES = Object.keys(CITY_CENTERS);

// Cities that get a printed label on the map.
// Label offset (dy from the city center) chosen so labels stay clear of pins.
export const MAP_LABELS = { Durham: 46, Raleigh: 46, Cary: -30, "Chapel Hill": -30 };

export function project({ lat, lng }) {
  const x = ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * MAP_W;
  const y = ((BOUNDS.maxLat - lat) / (BOUNDS.maxLat - BOUNDS.minLat)) * MAP_H;
  return { x, y };
}

// Returns { x, y, approximate } or null when there is nothing to place.
export function locateProspect(p) {
  if (p.position && Number.isFinite(p.position.lat) && Number.isFinite(p.position.lng)) {
    return { ...project(p.position), approximate: false };
  }
  const center = CITY_CENTERS[p.city?.trim()];
  if (!center) return null;
  const h = hashString(`${p.id}:${p.name}`);
  const dLat = ((h % 1000) / 1000 - 0.5) * 0.05;
  const dLng = (((h >>> 10) % 1000) / 1000 - 0.5) * 0.06;
  return { ...project({ lat: center.lat + dLat, lng: center.lng + dLng }), approximate: true };
}
