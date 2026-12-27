// Suppliers may send decimal strings. Number(null), Number('') and Number([])
// silently produce zero, which is a real coordinate and cannot mean “missing”.
export function numeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseCoordinate(latitude, longitude) {
  const lat = numeric(latitude);
  const lng = numeric(longitude);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export function parseCoordinateSystem(value) {
  if (typeof value !== 'string') return null;
  const label = value.trim().toUpperCase();
  if (label === 'GCJ-02' || label === 'GCJ02') return 'GCJ-02';
  if (label === 'WGS-84' || label === 'WGS84') return 'WGS-84';
  return null;
}
