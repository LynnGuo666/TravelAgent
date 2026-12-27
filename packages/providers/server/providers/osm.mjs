import { controllerFor } from './http-client.mjs';
import { recordUsage } from './usage.mjs';
import { numeric, parseCoordinate } from './coordinates.mjs';

// OSM 免密钥方案：高德 Key 被回收、MapKit 只能在 macOS 上跑，Linux 部署缺一个可用的兜底。
//   Photon    geocode      https://photon.komoot.io
//   OSRM      directions   https://routing.openstreetmap.de（foot / bike / car）
//   Nominatim reverseGeocode 需显式指定兼容服务，仅用于单点反查。
// 坐标系是 WGS-84，和国内 GCJ-02 差几百米，所以响应里必须显式标注，不能和 amap 混用。
const PHOTON = 'https://photon.komoot.io/api/';
const OSRM = {
  driving: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  walking: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  bicycling: 'https://routing.openstreetmap.de/routed-bike/route/v1/bike',
  transit: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
};
const UA = 'TravelAgent-TripPlanner/0.1.0';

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
    const point = parseCoordinate(coordinates[1], coordinates[0]);
    if (!point) return [];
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
      ...point,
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

export function normalizeNominatimReverse(payload) {
  if (payload?.error) throw new Error('Nominatim 反查未成功');
  const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
  const fields = payload?.address || {};
  const components = {
    country: text(fields.country),
    province: text(fields.state),
    city: text(fields.city) || text(fields.town) || text(fields.county),
    district: text(fields.suburb) || text(fields.city_district),
    adcode: null,
    township: text(fields.village),
    street: text(fields.road),
    number: text(fields.house_number),
  };
  const parts = [components.province, components.city, components.district, components.township, components.street];
  const address = text(payload?.display_name) || [...new Set(parts.filter(Boolean))].join('');
  // A coordinate echo or an empty response must not become a successful address.
  if (!/\p{L}/u.test(address)) throw new Error('Nominatim 没有返回可用的地址');
  return {
    provider: 'OpenStreetMap (Nominatim)',
    coordinateSystem: 'WGS-84',
    coordinateNote: 'OSM 用 WGS-84；国内高德是 GCJ-02，混用时会有几百米偏移',
    attribution: '© OpenStreetMap contributors · https://www.openstreetmap.org/copyright',
    warnings: ['反查返回附近已收录地点的地址，实际位置可能有偏差。'],
    address,
    components,
    count: 0,
    pois: [],
  };
}

export function normalizeOsrmRoute(payload, mode, label) {
  const route = (Array.isArray(payload?.routes) ? payload.routes : [])[0];
  if (!route) throw new Error('OSRM 没有返回路线');
  const seconds = numeric(route.duration);
  // The transit endpoint above is the driving endpoint. Never label its
  // distance, navigation steps or raw duration as transit information.
  const estimated = mode === 'transit';
  const durationSeconds = estimated && seconds !== null ? Math.round(seconds * 1.6 / 60 + 8) * 60 : seconds;
  const leg = estimated ? null : route.legs?.[0];
  return {
    provider: label || 'OpenStreetMap (OSRM)',
    coordinateSystem: 'WGS-84',
    coordinateNote: 'OSM 用 WGS-84；国内高德是 GCJ-02，混用时会有几百米偏移',
    mode,
    distanceMeters: estimated ? null : numeric(route.distance),
    durationMinutes: durationSeconds === null ? null : Math.round(durationSeconds / 60),
    durationSeconds,
    steps: (Array.isArray(leg?.steps) ? leg.steps : []).map(step => ({
      instruction: step.maneuver?.type
        ? `${step.maneuver.type}${step.name ? ` → ${step.name}` : ''}`
        : step.name || '',
      road: step.name || null,
      distanceMeters: numeric(step.distance),
      durationSeconds: numeric(step.duration),
      polyline: null,
      action: step.maneuver?.type || null,
    })),
    ...(estimated && {
      estimated: true,
      estimateNote: '此来源不提供公交换乘数据。按驾车时长 × 1.6 + 8 分钟估算，不能用于导航。',
    }),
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

// Prefer a self-hosted instance. Public use requires a deliberate choice and an
// application-wide limit. https://operations.osmfoundation.org/policies/nominatim/
const reverseCache = new Map();
let nextReverseAt = 0;
let reverseBusy = false;

function reverseUrl(lat, lng) {
  const raw = process.env.TRAVEL_NOMINATIM_URL?.trim();
  if (!raw) throw new Error('未启用 OSM 地址反查，请配置 TRAVEL_NOMINATIM_URL');
  const url = URL.parse(raw);
  const local = url?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!url || !(local || url.protocol === 'https:') || url.username || url.password || /[?#]/.test(raw)) {
    throw new Error('TRAVEL_NOMINATIM_URL 需为无凭据、查询参数和片段的 HTTPS 地址，仅本机支持 HTTP');
  }
  const base = url.pathname.replace(/\/+$/, '');
  url.pathname = base.endsWith('/reverse') ? base : base + '/reverse';
  url.search = new URLSearchParams({ format: 'jsonv2', lat, lon: lng, 'accept-language': 'zh-CN' });
  return url;
}

async function readReverse(url, signal) {
  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' }, signal, redirect: 'error',
    });
    if (response.ok) return await response.json();
    await response.body?.cancel();
  } catch (error) {
    // A fetch or parse error can include the configured endpoint or upstream text.
    if (error?.name === 'TimeoutError' || error?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT') {
      throw new Error('Nominatim 反查超时');
    }
    if (signal.aborted) throw new Error('Nominatim 反查已取消');
    throw new Error('Nominatim 反查连接失败或响应格式无效');
  }
  throw new Error(`Nominatim 反查 HTTP ${response.status}`);
}

export async function reverseGeocode(lat, lng) {
  const point = parseCoordinate(lat, lng);
  if (!point) throw new Error('OSM 反查坐标无效');
  const url = reverseUrl(point.lat, point.lng);
  const signal = controllerFor(10000);
  const now = performance.now();
  const cached = reverseCache.get(url.href);
  if (cached) return structuredClone(cached);
  // Refuse concurrent or rapid calls. Never queue background lookups or retry.
  if (reverseBusy || now < nextReverseAt) throw new Error('Nominatim 仅支持逐点反查，每秒最多一次');
  reverseBusy = true;
  nextReverseAt = now + 1000;
  const startedAt = Date.now();
  try {
    const payload = await readReverse(url, signal);
    signal.throwIfAborted();
    const result = normalizeNominatimReverse(payload);
    reverseCache.set(url.href, structuredClone(result));
    // Expire coordinates even if there are no subsequent lookups.
    setTimeout(() => reverseCache.delete(url.href), 60000).unref();
    recordUsage('osm', { ok: true, ms: Date.now() - startedAt, count: result.count });
    return result;
  } catch (error) {
    recordUsage('osm', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  } finally {
    reverseBusy = false;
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

export async function directions(mode, origin, destination) {
  const startedAt = Date.now();
  const base = OSRM[mode];
  if (!base) throw new Error('不支持的路线类型');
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
