import { controllerFor } from './http-client.mjs';
import { recordUsage } from './usage.mjs';

// OSM 免密钥方案：高德 Key 被回收、MapKit 只能在 macOS 上跑，Linux 部署缺一个可用的兜底。
// 三个服务都是公共实例：
//   Photon    geocode      https://photon.komoot.io
//   OSRM      directions   https://routing.openstreetmap.de（foot / bike / car）
//   Nominatim reverseGeocode（有 1 req/s 限制，只用于单点反查）
// 坐标系是 WGS-84，和国内 GCJ-02 差几百米，所以响应里必须显式标注，不能和 amap 混用。
const PHOTON = 'https://photon.komoot.io/api/';
const OSRM = {
  driving: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  walking: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  bicycling: 'https://routing.openstreetmap.de/routed-bike/route/v1/bike',
  transit: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
};
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const UA = 'travel-mcp/0.1 (+https://github.com/lynn/travel-mcp)';

const numeric = value => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

async function get(url, timeoutMs = 10000) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: controllerFor(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function normalizePhotonGeocode(payload, fallbackName) {
  const places = (Array.isArray(payload?.features) ? payload.features : []).flatMap(feature => {
    const properties = feature?.properties || {};
    const coordinates = feature?.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) return [];
    const lat = numeric(coordinates[1]);
    const lng = numeric(coordinates[0]);
    if (lat === null || lng === null) return [];
    const name = properties.name || properties.street || fallbackName;
    const parts = [properties.state, properties.city, properties.district, properties.street].filter(Boolean);
    return [{
      formattedAddress: [...new Set(parts)].join('') || name,
      province: properties.state || null,
      city: properties.city || null,
      district: properties.district || null,
      adcode: null,
      level: properties.osm_value || null,
      name,
      lat,
      lng,
      country: properties.country || null,
      postalCode: properties.postcode || null,
    }];
  });
  return {
    provider: 'OpenStreetMap (Photon)',
    coordinateSystem: 'WGS-84',
    coordinateNote: 'OSM 用 WGS-84；国内高德是 GCJ-02，混用时会有几百米偏移',
    count: places.length,
    places,
  };
}

export function normalizeNominatimReverse(payload, lat, lng) {
  const address = payload?.address || {};
  const parts = [address.state, address.city || address.town, address.suburb || address.city_district, address.road].filter(Boolean);
  return {
    provider: 'OpenStreetMap (Nominatim)',
    coordinateSystem: 'WGS-84',
    coordinateNote: 'OSM 用 WGS-84；国内高德是 GCJ-02，混用时会有几百米偏移',
    address: payload?.display_name || parts.join('') || `${lat},${lng}`,
    components: {
      country: address.country || null,
      province: address.state || null,
      city: address.city || address.town || address.county || null,
      district: address.suburb || address.city_district || null,
      adcode: null,
      township: address.village || null,
      street: address.road || null,
      number: address.house_number || null,
    },
    count: 0,
    pois: [],
  };
}

export function normalizeOsrmRoute(payload, mode, label) {
  const route = (Array.isArray(payload?.routes) ? payload.routes : [])[0];
  if (!route) throw new Error('OSRM 没有返回路线');
  const durationSeconds = numeric(route.duration);
  const leg = (route.legs || [])[0] || {};
  return {
    provider: label || 'OpenStreetMap (OSRM)',
    coordinateSystem: 'WGS-84',
    coordinateNote: 'OSM 用 WGS-84；国内高德是 GCJ-02，混用时会有几百米偏移',
    mode,
    distanceMeters: numeric(route.distance),
    durationMinutes: durationSeconds === null ? null : Math.round(durationSeconds / 60),
    durationSeconds,
    steps: (Array.isArray(leg.steps) ? leg.steps : []).map(step => ({
      instruction: step.maneuver?.type
        ? `${step.maneuver.type}${step.name ? ` → ${step.name}` : ''}`
        : step.name || '',
      road: step.name || null,
      distanceMeters: numeric(step.distance),
      durationSeconds: numeric(step.duration),
      polyline: null,
      action: step.maneuver?.type || null,
    })),
    ...(mode === 'transit' ? { estimated: true, estimateNote: '无免密钥公交换乘数据，按驾车时长 × 1.6 + 8 分钟估算' } : {}),
  };
}

export async function geocode(address, cityName = '') {
  const startedAt = Date.now();
  try {
    const query = cityName && !address.includes(cityName) ? `${cityName} ${address}` : address;
    const payload = await get(`${PHOTON}?q=${encodeURIComponent(query)}&limit=10`);
    const result = normalizePhotonGeocode(payload, address);
    recordUsage('osm', { ok: true, ms: Date.now() - startedAt, count: result.count });
    return result;
  } catch (error) {
    recordUsage('osm', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}

export async function reverseGeocode(lat, lng) {
  const startedAt = Date.now();
  try {
    const payload = await get(`${NOMINATIM}/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=zh-CN`);
    const result = normalizeNominatimReverse(payload, lat, lng);
    recordUsage('osm', { ok: true, ms: Date.now() - startedAt, count: result.count });
    return result;
  } catch (error) {
    recordUsage('osm', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}

export async function searchPlaces(query, cityName = '', limit = 10) {
  const startedAt = Date.now();
  try {
    const payload = await get(`${PHOTON}?q=${encodeURIComponent(cityName ? `${cityName} ${query}` : query)}&limit=${Math.min(Math.max(limit, 1), 25)}`);
    const result = normalizePhotonGeocode(payload, query);
    recordUsage('osm', { ok: true, ms: Date.now() - startedAt, count: result.count });
    return result;
  } catch (error) {
    recordUsage('osm', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}

export async function directions(mode, origin, destination, options = {}) {
  const startedAt = Date.now();
  const base = OSRM[mode];
  if (!base) throw new Error('不支持的路线类型');
  if (mode === 'transit') {
    // 没有免密钥公交方案：按驾车估算，明确标注 estimated，不当成实测
    const driving = await directions('driving', origin, destination, { ...options, _noTransit: true });
    return {
      ...driving,
      mode: 'transit',
      durationMinutes: driving.durationMinutes === null ? null : Math.round(driving.durationMinutes * 1.6 + 8),
      estimated: true,
      estimateNote: '无免密钥公交换乘数据，按驾车时长 × 1.6 + 8 分钟估算',
    };
  }
  try {
    const coordinates = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
    const payload = await get(`${base}/${coordinates}?overview=false`);
    const result = normalizeOsrmRoute(payload, mode);
    recordUsage('osm', { ok: true, ms: Date.now() - startedAt, count: 1 });
    return result;
  } catch (error) {
    recordUsage('osm', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}
