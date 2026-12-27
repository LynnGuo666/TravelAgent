import { controllerFor } from './http-client.mjs';
import { recordUsage } from './usage.mjs';
import { assertQuota } from '../quota.mjs';

const V3 = 'https://restapi.amap.com/v3';
const V4 = 'https://restapi.amap.com/v4';
// 高德用 infocode 区分配额类错误；具体档位以控制台为准，这里只做提示。
const QUOTA_CODES = new Set(['10003', '10044', '10045']);

const text = value => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));
const numeric = value => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const point = location => {
  if (typeof location !== 'string') return { lat: null, lng: null };
  const [lng, lat] = location.split(',').map(Number);
  return { lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null };
};

function amapError(payload) {
  const code = String(payload?.infocode || '');
  const error = new Error(`高德${QUOTA_CODES.has(code) ? '配额不足' : '查询失败'}：${payload?.info || '未知错误'}（infocode=${code || 'unknown'}）`);
  error.infocode = code;
  error.quota = QUOTA_CODES.has(code);
  return error;
}

export function normalizePlaces(pois) {
  return (Array.isArray(pois) ? pois : []).flatMap(item => {
    if (!item || !item.name) return [];
    const location = point(item.location);
    return [{
      id: String(item.id || item.name),
      name: String(item.name),
      type: text(item.type),
      typecode: text(item.typecode),
      address: text(item.address),
      tel: text(item.tel),
      ...location,
      distanceMeters: numeric(item.distance),
      rating: numeric(item.biz_ext?.rating),
      cost: numeric(item.biz_ext?.cost),
      photos: Array.isArray(item.photos) ? item.photos.slice(0, 3).map(photo => photo?.url).filter(Boolean) : [],
    }];
  });
}

export function normalizeGeocode(payload) {
  const places = (Array.isArray(payload?.geocodes) ? payload.geocodes : []).flatMap(item => {
    if (!item) return [];
    const location = point(item.location);
    if (location.lat === null || location.lng === null) return [];
    return [{
      formattedAddress: text(item.formatted_address),
      province: text(item.province),
      city: text(item.city),
      district: text(item.district),
      adcode: text(item.adcode),
      level: text(item.level),
      ...location,
    }];
  });
  return { provider: '高德', coordinateSystem: 'GCJ-02', count: places.length, places };
}

export function normalizeReverse(payload) {
  const regeocode = payload?.regeocode || {};
  const component = regeocode.addressComponent || {};
  const location = point(component.streetNumber?.location);
  return {
    provider: '高德',
    coordinateSystem: 'GCJ-02',
    address: text(regeocode.formatted_address),
    components: {
      country: text(component.country),
      province: text(component.province),
      city: text(component.city),
      district: text(component.district),
      adcode: text(component.adcode),
      township: text(component.township),
      street: text(component.streetNumber?.street),
      number: text(component.streetNumber?.number),
      ...(location.lat !== null ? { location } : {}),
    },
    count: Array.isArray(regeocode.pois) ? regeocode.pois.length : 0,
    pois: normalizePlaces(regeocode.pois),
  };
}

function routeSteps(steps) {
  return (Array.isArray(steps) ? steps : []).map(step => ({
    instruction: text(step.instruction),
    road: text(step.road),
    distanceMeters: numeric(step.distance),
    durationSeconds: numeric(step.duration),
    polyline: text(step.polyline),
    action: text(step.action),
  }));
}

export function normalizeRoute(payload, mode) {
  const path = payload?.route?.paths?.[0];
  if (!path) throw new Error('高德没有返回路线');
  const durationSeconds = numeric(path.duration);
  return {
    provider: '高德',
    coordinateSystem: 'GCJ-02',
    mode,
    distanceMeters: numeric(path.distance),
    durationMinutes: durationSeconds === null ? null : Math.round(durationSeconds / 60),
    durationSeconds,
    strategy: numeric(path.strategy),
    tollsMeters: numeric(path.toll_distance),
    tollCost: numeric(path.tolls),
    trafficLights: numeric(path.traffic_lights),
    steps: routeSteps(path.steps),
  };
}

export function normalizeTransit(payload) {
  const route = payload?.route;
  const transit = route?.transits?.[0];
  if (!transit) throw new Error('高德没有返回公交方案');
  const durationSeconds = numeric(transit.duration);
  return {
    provider: '高德',
    coordinateSystem: 'GCJ-02',
    mode: 'transit',
    distanceMeters: numeric(route.distance),
    durationMinutes: durationSeconds === null ? null : Math.round(durationSeconds / 60),
    durationSeconds,
    cost: numeric(transit.cost),
    walkingDistanceMeters: numeric(transit.walking_distance),
    segments: (Array.isArray(transit.segments) ? transit.segments : []).map(segment => ({
      walking: segment.walking
        ? { distanceMeters: numeric(segment.walking.distance), durationSeconds: numeric(segment.walking.duration), steps: routeSteps(segment.walking.steps) }
        : null,
      busLines: Array.isArray(segment.bus?.buslines)
        ? segment.bus.buslines.map(line => ({
          name: text(line.name),
          type: text(line.type),
          departureStop: text(line.departure_stop?.name),
          arrivalStop: text(line.arrival_stop?.name),
          viaStops: Array.isArray(line.via_stops) ? line.via_stops.length : 0,
          distanceMeters: numeric(line.distance),
          durationSeconds: numeric(line.duration),
          startTime: text(line.start_time),
          endTime: text(line.end_time),
        }))
        : [],
      railway: segment.railway
        ? { name: text(segment.railway.name), trip: text(segment.railway.trip), departureStop: text(segment.railway.departure_stop?.name), arrivalStop: text(segment.railway.arrival_stop?.name) }
        : null,
      taxi: segment.taxi ? { distanceMeters: numeric(segment.taxi.distance), durationSeconds: numeric(segment.taxi.duration) } : null,
    })),
  };
}

export function normalizeBicycling(payload) {
  const path = payload?.data?.paths?.[0];
  if (!path) throw new Error('高德没有返回骑行路线');
  const durationSeconds = numeric(path.duration);
  return {
    provider: '高德',
    coordinateSystem: 'GCJ-02',
    mode: 'bicycling',
    distanceMeters: numeric(path.distance),
    durationMinutes: durationSeconds === null ? null : Math.round(durationSeconds / 60),
    durationSeconds,
    steps: routeSteps(path.steps),
  };
}

async function request(base, pathname, params, credentials, timeoutMs = 12000) {
  assertQuota('amap');
  const key = credentials?.amap || process.env.AMAP_API_KEY;
  if (!key) throw new Error('高德 Key 未配置（AMAP_API_KEY）');
  const url = new URL(`${base}${pathname}`);
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(name, Array.isArray(value) ? value.join('|') : String(value));
  }
  url.searchParams.set('key', key);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, { signal: controllerFor(timeoutMs) });
    if (!response.ok) throw new Error(`高德 HTTP ${response.status}`);
    const payload = await response.json();
    if (base === V3 && String(payload.status) !== '1') throw amapError(payload);
    if (base === V4 && Number(payload.errcode) !== 0) {
      throw new Error(`高德查询失败：${payload.errmsg || '未知错误'}（errcode=${payload.errcode}）`);
    }
    recordUsage('amap', { ok: true, ms: Date.now() - startedAt });
    return payload;
  } catch (error) {
    recordUsage('amap', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}

export async function geocode(address, cityName = '', credentials = {}) {
  const payload = await request(V3, '/geocode/geo', { address, city: cityName, output: 'json' }, credentials);
  return normalizeGeocode(payload);
}

export async function reverseGeocode(lat, lng, credentials = {}, options = {}) {
  const payload = await request(V3, '/geocode/regeo', {
    location: `${lng},${lat}`,
    extensions: options.pois === false ? 'base' : 'all',
    radius: options.radius,
    output: 'json',
  }, credentials);
  return normalizeReverse(payload);
}

export async function searchPlaces(query, cityName = '', limit = 10, credentials = {}) {
  const payload = await request(V3, '/place/text', {
    keywords: query,
    city: cityName,
    offset: Math.min(Math.max(limit, 1), 25),
    page: 1,
    extensions: 'all',
    output: 'json',
  }, credentials);
  const places = normalizePlaces(payload.pois);
  return { provider: '高德', coordinateSystem: 'GCJ-02', count: places.length, places };
}

export async function directions(mode, origin, destination, options = {}) {
  const credentials = options.credentials || {};
  const originText = `${origin.lng},${origin.lat}`;
  const destinationText = `${destination.lng},${destination.lat}`;

  if (mode === 'driving') {
    const payload = await request(V3, '/direction/driving', {
      origin: originText,
      destination: destinationText,
      waypoints: options.waypoints?.map(item => `${item.lng},${item.lat}`),
      strategy: options.strategy ?? 5,
      extensions: 'all',
      output: 'json',
    }, credentials);
    return normalizeRoute(payload, 'driving');
  }

  if (mode === 'walking') {
    const payload = await request(V3, '/direction/walking', { origin: originText, destination: destinationText, output: 'json' }, credentials);
    return normalizeRoute(payload, 'walking');
  }

  if (mode === 'transit') {
    if (!options.city) throw new Error('公交路线需要 city');
    const payload = await request(V3, '/direction/transit/integrated', {
      origin: originText,
      destination: destinationText,
      city: options.city,
      cityd: options.cityd,
      strategy: 0,
      nightflag: 0,
      extensions: 'all',
      output: 'json',
    }, credentials);
    return normalizeTransit(payload);
  }

  if (mode === 'bicycling') {
    const payload = await request(V4, '/direction/bicycling', { origin: originText, destination: destinationText }, credentials);
    return normalizeBicycling(payload);
  }

  throw new Error('不支持的路线类型');
}
