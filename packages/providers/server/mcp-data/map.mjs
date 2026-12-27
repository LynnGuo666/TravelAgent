import { geocode, reverseGeocode, searchPlaces, directions } from '../providers/amap.mjs';
import { callMapkitTool, mapkitAvailable } from '../providers/mapkit.mjs';
import * as osm from '../providers/osm.mjs';
import { city } from './validation.mjs';

const MODES = new Set(['driving', 'walking', 'transit', 'bicycling']);
const PROVIDERS = new Set(['auto', 'amap', 'mapkit', 'osm']);

function number(value, label, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label}无效`);
  return value;
}

function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label}无效`);
  return value;
}

function pointOf(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}无效`);
  return {
    lat: number(value.lat, `${label}纬度`, -90, 90),
    lng: number(value.lng, `${label}经度`, -180, 180),
  };
}

export function normalizeMapkitDirection(payload, mode) {
  const distanceKm = Number(payload?.distanceKm);
  const durationMinutes = Number(payload?.durationMinutes);
  return {
    provider: 'Apple MapKit',
    coordinateSystem: 'GCJ-02',
    coordinateNote: typeof payload?.coordinateSystem === 'string' ? payload.coordinateSystem : null,
    mode,
    distanceMeters: Number.isFinite(distanceKm) ? Math.round(distanceKm * 1000) : null,
    distanceKm: Number.isFinite(distanceKm) ? distanceKm : null,
    durationMinutes: Number.isFinite(durationMinutes) ? durationMinutes : null,
    stepCount: Number.isFinite(Number(payload?.stepCount)) ? Number(payload.stepCount) : null,
    steps: Array.isArray(payload?.steps)
      ? payload.steps.map(step => ({
        instruction: step?.instruction || '',
        distanceMeters: Number.isFinite(Number(step?.distanceMeters)) ? Number(step.distanceMeters) : null,
      }))
      : [],
    geometry: Array.isArray(payload?.geometry) ? payload.geometry : null,
    routeName: payload?.routeName || null,
  };
}

// MapKit 的三个补齐工具和 directions 一样，只在 auto 且高德失败时兜底。
// 字段对齐高德的结构，调用方不用区分来源；来源写进 provider / fallbackFrom。
export function normalizeMapkitGeocode(payload, address) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const places = results.flatMap(item => {
    const lat = Number(item?.latitude);
    const lng = Number(item?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const parts = [item?.administrativeArea, item?.locality, item?.name].filter(Boolean);
    return [{
      formattedAddress: parts.join('') || address,
      province: item?.administrativeArea || null,
      city: item?.locality || null,
      district: null,
      adcode: null,
      level: 'MapKit',
      lat,
      lng,
      name: item?.name || null,
      country: item?.country || null,
      postalCode: item?.postalCode || null,
    }];
  });
  return {
    provider: 'Apple MapKit',
    coordinateSystem: 'GCJ-02',
    count: places.length,
    places,
    ...(payload?.coordinateSystem ? { coordinateNote: String(payload.coordinateSystem) } : {}),
  };
}

export function normalizeMapkitReverse(payload) {
  const row = payload?.result;
  if (!row || typeof row !== 'object') throw new Error('MapKit 没有返回地址');
  const lat = Number(row.latitude);
  const lng = Number(row.longitude);
  return {
    provider: 'Apple MapKit',
    coordinateSystem: 'GCJ-02',
    address: [row.administrativeArea, row.locality, row.subLocality, row.thoroughfare, row.subThoroughfare]
      .filter(Boolean).join('') || row.name || null,
    components: {
      country: row.country || null,
      province: row.administrativeArea || null,
      city: row.locality || null,
      district: row.subLocality || null,
      adcode: null,
      township: null,
      street: row.thoroughfare || null,
      number: row.subThoroughfare || null,
      ...(Number.isFinite(lat) && Number.isFinite(lng) ? { location: { lat, lng } } : {}),
    },
    count: 0,
    pois: [],
    name: row.name || null,
    ...(payload?.coordinateSystem ? { coordinateNote: String(payload.coordinateSystem) } : {}),
  };
}

export function normalizeMapkitPlaces(payload, query) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const places = results.flatMap(item => {
    const lat = Number(item?.latitude);
    const lng = Number(item?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    return [{
      id: String(item?.name || `${lat},${lng}`),
      name: String(item?.name || query),
      type: item?.category || null,
      typecode: null,
      address: item?.address || null,
      tel: item?.phone || null,
      lat,
      lng,
      rating: null,
      cost: null,
      photos: [],
    }];
  });
  return {
    provider: 'Apple MapKit',
    coordinateSystem: 'GCJ-02',
    count: places.length,
    places,
    ...(payload?.coordinateSystem ? { coordinateNote: String(payload.coordinateSystem) } : {}),
  };
}

const defaultProviders = {
  amap: { geocode, reverseGeocode, searchPlaces, directions },
  mapkit: {
    available: mapkitAvailable,
    directions: args => callMapkitTool('mapkit_directions', args),
    geocode: args => callMapkitTool('mapkit_geocode', args),
    reverseGeocode: args => callMapkitTool('mapkit_reverse_geocode', args),
    searchPlaces: args => callMapkitTool('mapkit_search_places', args),
  },
  osm: {
    geocode: (address, cityName) => osm.geocode(address, cityName),
    reverseGeocode: (lat, lng) => osm.reverseGeocode(lat, lng),
    searchPlaces: (query, cityName, limit) => osm.searchPlaces(query, cityName, limit),
    directions: (mode, from, to) => osm.directions(mode, from, to),
  },
};

// auto 模式的通用兜底骨架：按 preferred 顺序依次尝试，全部失败时把每个来源的错误合并抛出。
// 成功时补 fallbackFrom / fallbackError，前端用同一个 badge 展示。
// call 是 provider → 调用函数的映射；mapkit / osm 额外要求可用性检查。
async function withFallback({ preferred, call, available = {}, normalize = value => value }) {
  const failures = [];
  const finish = value => ({
    ...value,
    ...(failures.length ? {
      fallbackFrom: failures.map(item => item.provider).join(' → '),
      fallbackError: failures.map(item => item.error).join('; ').slice(0, 240),
    } : {}),
  });

  for (const provider of preferred) {
    if (typeof available[provider] === 'function' && !available[provider]()) {
      failures.push({ provider, error: `${LABELS[provider]}不可用` });
      continue;
    }
    const fn = call[provider];
    if (!fn) continue;
    try {
      return finish(normalize(await fn(), provider));
    } catch (error) {
      failures.push({ provider, error: String(error?.message || `${LABELS[provider]}查询失败`).slice(0, 160) });
    }
  }

  // 全部失败：把每个来源的原因都带出来，否则只看最后一条会误判成「高德没问题」。
  throw new Error(failures.map(item => `${LABELS[item.provider]}：${item.error}`).join('；').slice(0, 300));
}

const LABELS = { amap: '高德', mapkit: 'MapKit', osm: 'OSM' };

export function createMapHandlers(providers = defaultProviders) {
  const mapkitAvailableNow = () => (typeof providers.mapkit?.available === 'function' ? providers.mapkit.available() : false);
  const osmAvailableNow = () => Boolean(providers.osm);
  // auto 的顺序：高德 → MapKit → OSM。OSM 是免密钥兜底，前两个都不可用时至少还能出结果。
  // 注意坐标系不通用：amap 是 GCJ-02，mapkit/osm 是 WGS-84，响应里都会带 coordinateSystem。
  const preferredFor = provider =>
    (provider === 'amap' ? ['amap']
      : provider === 'mapkit' ? ['mapkit']
        : provider === 'osm' ? ['osm']
          : ['amap', 'mapkit', 'osm']);

  return {
    travel_map_geocode: async (input, credentials = {}) => {
      const address = city(input.address, '地址');
      const cityName = input.city ? city(input.city, '城市') : '';
      const provider = ['amap', 'mapkit', 'osm'].includes(input.provider) ? input.provider : 'auto';
      return { ok: true, ...(await withFallback({
        preferred: preferredFor(provider),
        call: {
          amap: () => providers.amap.geocode(address, cityName, credentials),
          mapkit: () => providers.mapkit.geocode({ address }).then(payload => normalizeMapkitGeocode(payload, address)),
          osm: () => providers.osm.geocode(address, cityName),
        },
        available: { mapkit: mapkitAvailableNow, osm: osmAvailableNow },
      })) };
    },

    travel_map_reverse_geocode: async (input, credentials = {}) => {
      const lat = number(input.lat, '纬度', -90, 90);
      const lng = number(input.lng, '经度', -180, 180);
      const provider = ['amap', 'mapkit', 'osm'].includes(input.provider) ? input.provider : 'auto';
      return { ok: true, ...(await withFallback({
        preferred: preferredFor(provider),
        call: {
          amap: () => providers.amap.reverseGeocode(lat, lng, credentials),
          mapkit: () => providers.mapkit.reverseGeocode({ latitude: lat, longitude: lng }).then(normalizeMapkitReverse),
          osm: () => providers.osm.reverseGeocode(lat, lng),
        },
        available: { mapkit: mapkitAvailableNow, osm: osmAvailableNow },
      })) };
    },

    travel_map_search_places: async (input, credentials = {}) => {
      const query = city(input.query, '关键词');
      const cityName = input.city ? city(input.city, '城市') : '';
      const limit = input.limit === undefined || input.limit === null ? 10 : integer(input.limit, '返回条数', 1, 25);
      const provider = ['amap', 'mapkit', 'osm'].includes(input.provider) ? input.provider : 'auto';
      return { ok: true, ...(await withFallback({
        preferred: preferredFor(provider),
        call: {
          amap: () => providers.amap.searchPlaces(query, cityName, limit, credentials),
          mapkit: () => providers.mapkit.searchPlaces({ query: cityName ? `${cityName} ${query}` : query, limit })
            .then(payload => normalizeMapkitPlaces(payload, query)),
          osm: () => providers.osm.searchPlaces(query, cityName, limit),
        },
        available: { mapkit: mapkitAvailableNow, osm: osmAvailableNow },
      })) };
    },

    travel_map_directions: async (input, credentials = {}) => {
      const mode = input.mode;
      if (typeof mode !== 'string' || !MODES.has(mode)) throw new Error('路线类型无效');
      const provider = input.provider === undefined || input.provider === null ? 'auto' : input.provider;
      if (typeof provider !== 'string' || !PROVIDERS.has(provider)) throw new Error('路线供应商无效');

      const origin = pointOf(input.origin, '起点');
      const destination = pointOf(input.destination, '终点');
      const waypoints = Array.isArray(input.waypoints)
        ? input.waypoints.slice(0, 16).map((item, index) => pointOf(item, `途经点 ${index + 1}`))
        : [];

      if (provider === 'mapkit' && (mode === 'transit' || mode === 'bicycling')) {
        throw new Error('MapKit 不支持公交/骑行；请用 provider=amap 或 auto');
      }
      if (provider === 'mapkit' && waypoints.length) throw new Error('MapKit 不支持途经点');

      // OSM 只支持四类出行方式，且不支持途经点（OSRM 支持，但这里保持和其他 provider 一致的约束）
      if (provider === 'osm') {
        if (!providers.osm) throw new Error('OSM 未启用');
        return { ok: true, ...(await providers.osm.directions(mode, origin, destination)) };
      }

      const wantsMapkit = provider === 'mapkit'
        || (provider === 'auto' && (mode === 'driving' || mode === 'walking') && waypoints.length === 0);

      let mapkitError = null;
      if (wantsMapkit) {
        if (!providers.mapkit.available()) {
          if (provider === 'mapkit') throw new Error('MapKit 未构建：先运行 npm run build:mapkit');
        } else {
          try {
            const payload = await providers.mapkit.directions({
              fromLatitude: origin.lat,
              fromLongitude: origin.lng,
              toLatitude: destination.lat,
              toLongitude: destination.lng,
              mode: mode === 'driving' ? 'automobile' : 'walking',
              includeGeometry: input.includeGeometry === true,
            });
            return { ok: true, ...normalizeMapkitDirection(payload, mode) };
          } catch (error) {
            if (provider === 'mapkit') throw error;
            mapkitError = String(error?.message || 'MapKit 查询失败').slice(0, 160);
          }
        }
      }

      // 高德失败后，auto 还要再退一层到 OSM（免密钥，Linux 上唯一稳定可用的）
      let amapError = null;
      try {
        const result = await providers.amap.directions(mode, origin, destination, {
          city: input.city ? city(input.city, '公交城市') : '',
          cityd: input.cityd ? city(input.cityd, '目的城市') : '',
          waypoints,
          strategy: input.strategy === undefined || input.strategy === null ? undefined : integer(input.strategy, '策略', 0, 20),
          credentials,
        });
        return { ok: true, ...result, ...(mapkitError ? { fallbackFrom: 'mapkit', mapkitError } : {}) };
      } catch (error) {
        if (provider === 'amap' || !providers.osm) throw error;
        amapError = String(error?.message || '高德查询失败').slice(0, 160);
      }

      const osmResult = await providers.osm.directions(mode, origin, destination);
      return {
        ok: true,
        ...osmResult,
        fallbackFrom: [mapkitError ? 'mapkit' : null, 'amap'].filter(Boolean).join(' → '),
        ...(mapkitError ? { mapkitError } : {}),
        amapError,
      };
    },
  };
}
