import { geocode, reverseGeocode, searchPlaces, directions } from '../providers/amap.mjs';
import { callMapkitTool, mapkitAvailable } from '../providers/mapkit.mjs';
import * as osm from '../providers/osm.mjs';
import { city } from './validation.mjs';
import { numeric, parseCoordinate, parseCoordinateSystem } from '../providers/coordinates.mjs';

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
    ...(value.coordinateSystem !== undefined && { coordinateSystem: value.coordinateSystem }),
  };
}

// Match deploy/mapkit-mcp/main.swift's coordinateNote() contract. These
// bounds only decide which requests the native helper can handle. They do
// not infer a missing coordinate system or convert the input coordinates.
function supportsSystem(id, system, points) {
  if (id === 'amap') return system === 'GCJ-02';
  if (id === 'osm') return system === 'WGS-84';
  if (id !== 'mapkit') return false;
  return points.every(({ lat, lng }) => {
    const gcj = lat >= 18 && lat <= 53.6 && lng >= 73.5 && lng <= 135.1;
    return system === (gcj ? 'GCJ-02' : 'WGS-84');
  });
}

function coordinatePlan(order, points, common) {
  const declared = [common, ...points.map(p => p.coordinateSystem)].filter(value => value !== undefined);
  if (!declared.length) return { preferred: order, inputCoordinateSystem: null };
  const systems = new Set(declared.map(parseCoordinateSystem));
  if (systems.has(null)) throw new Error('坐标系无效，请按来源填写 GCJ-02 或 WGS-84');
  if (systems.size > 1 || (common === undefined && declared.length !== points.length)) {
    throw new Error('起点、终点和途经点的坐标系不一致或标记不全，请使用同一来源重新定位');
  }
  const [inputCoordinateSystem] = systems;
  const preferred = order.filter(id => supportsSystem(id, inputCoordinateSystem, points));
  if (!preferred.length) {
    const via = points.length > 2 ? '途经点仅支持高德驾车路线。' : '';
    throw new Error(`没有已启用且支持 ${inputCoordinateSystem} 坐标系的地图来源。${via}请使用可用来源重新定位`);
  }
  return { preferred, inputCoordinateSystem };
}

// The native helper can return e.g. “GCJ-02（与高德同源…）” or “WGS-84”.
// Keep the provider's own label. Missing labels are not a license to guess.
function mapkitSystem(payload) {
  const note = payload?.coordinateSystem;
  return parseCoordinateSystem(typeof note === 'string' ? note.split(/[（(]/, 1)[0] : null);
}

export function normalizeMapkitDirection(payload, mode) {
  const distanceKm = numeric(payload?.distanceKm);
  const durationMinutes = numeric(payload?.durationMinutes);
  return {
    provider: 'Apple MapKit',
    coordinateSystem: mapkitSystem(payload),
    coordinateNote: typeof payload?.coordinateSystem === 'string' ? payload.coordinateSystem : null,
    mode,
    distanceMeters: distanceKm === null ? null : Math.round(distanceKm * 1000),
    distanceKm,
    durationMinutes,
    stepCount: numeric(payload?.stepCount),
    steps: Array.isArray(payload?.steps)
      ? payload.steps.map(step => ({
        instruction: step?.instruction || '',
        distanceMeters: numeric(step?.distanceMeters),
      }))
      : [],
    geometry: Array.isArray(payload?.geometry) ? payload.geometry : null,
    routeName: payload?.routeName || null,
  };
}

// 自动选择时按本次工具集的供应商顺序执行回退。
// 字段对齐高德的结构，调用方不用区分来源；来源写进 provider / fallbackFrom。
export function normalizeMapkitGeocode(payload, address) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const places = results.flatMap(item => {
    const point = parseCoordinate(item?.latitude, item?.longitude);
    if (!point) return [];
    const parts = [item?.administrativeArea, item?.locality, item?.name].filter(Boolean);
    return [{
      formattedAddress: parts.join('') || address,
      province: item?.administrativeArea || null,
      city: item?.locality || null,
      district: null,
      adcode: null,
      level: 'MapKit',
      ...point,
      name: item?.name || null,
      country: item?.country || null,
      postalCode: item?.postalCode || null,
    }];
  });
  return {
    provider: 'Apple MapKit',
    coordinateSystem: mapkitSystem(payload),
    count: places.length,
    places,
    ...(payload?.coordinateSystem ? { coordinateNote: String(payload.coordinateSystem) } : {}),
  };
}

export function normalizeMapkitReverse(payload) {
  const row = payload?.result;
  if (!row || typeof row !== 'object') throw new Error('MapKit 没有返回地址');
  const location = parseCoordinate(row.latitude, row.longitude);
  return {
    provider: 'Apple MapKit',
    coordinateSystem: mapkitSystem(payload),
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
      ...(location ? { location } : {}),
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
    const point = parseCoordinate(item?.latitude, item?.longitude);
    if (!point) return [];
    return [{
      id: String(item?.name || `${point.lat},${point.lng}`),
      name: String(item?.name || query),
      type: item?.category || null,
      typecode: null,
      address: item?.address || null,
      tel: item?.phone || null,
      ...point,
      rating: null,
      cost: null,
      photos: [],
    }];
  });
  return {
    provider: 'Apple MapKit',
    coordinateSystem: mapkitSystem(payload),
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
async function withFallback({ preferred, call, available = {}, direction = false, inputCoordinateSystem }) {
  if (!preferred.length) throw new Error('没有已启用且支持该查询的地图来源');
  const failures = [];
  const finish = value => ({
    ...value,
    ...(inputCoordinateSystem !== undefined && { inputCoordinateSystem }),
    ...(inputCoordinateSystem === null && {
      warnings: [...(value.warnings || []), '输入坐标系未确认，结果可能偏移。请重新定位并沿用原始坐标系。'],
    }),
    ...(failures.length ? {
      fallbackFrom: failures.map(item => item.provider).join(' → '),
      fallbackError: failures.map(item => item.error).join('; ').slice(0, 240),
      ...(direction ? Object.fromEntries(failures.map(item => [`${item.provider}Error`, item.error])) : {}),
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
      const value = await fn();
      if (inputCoordinateSystem && value?.coordinateSystem !== inputCoordinateSystem) {
        throw new Error('地图返回的坐标系与输入不一致或未标明');
      }
      return finish(value);
    } catch (error) {
      failures.push({ provider, error: String(error?.message || `${LABELS[provider]}查询失败`).slice(0, 160) });
    }
  }

  // 全部失败：把每个来源的原因都带出来，否则只看最后一条会误判成「高德没问题」。
  const details = failures.map(item => `${LABELS[item.provider]}：${item.error}`).join('；').slice(0, 300);
  throw new Error(inputCoordinateSystem ? details + '。如果更换坐标系，请先重新定位。' : details);
}

const LABELS = { amap: '高德', mapkit: 'MapKit', osm: 'OSM' };

export function createMapHandlers(providers = defaultProviders, policy) {
  const mapkitAvailableNow = () => (typeof providers.mapkit?.available === 'function' ? providers.mapkit.available() : false);
  const osmAvailableNow = () => Boolean(providers.osm);
  const preferredFor = (provider, defaults = ['amap', 'mapkit', 'osm']) => {
    if (provider === 'auto') return policy?.priorities.map ?? defaults;
    if (policy?.disabled.includes(provider)) throw new Error(`${LABELS[provider]} 地图来源已禁用`);
    return [provider];
  };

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
      const provider = input.provider ?? 'auto';
      if (!PROVIDERS.has(provider)) throw new Error('反查供应商无效');
      return { ok: true, ...(await withFallback({
        ...coordinatePlan(preferredFor(provider), [input]),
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
      const via = input.waypoints === undefined ? [] : input.waypoints;
      if (!Array.isArray(via) || via.length > 16) throw new Error('途经点必须为最多 16 项的数组');
      const waypoints = via.map((item, index) => pointOf(item, `途经点 ${index + 1}`));

      const order = preferredFor(provider, ['mapkit', 'amap', 'osm']);
      if (provider === 'mapkit' && (mode === 'transit' || mode === 'bicycling')) {
        throw new Error('MapKit 不支持公交/骑行，请用 auto 尝试其他已启用地图');
      }
      if (provider === 'mapkit' && waypoints.length) throw new Error('MapKit 不支持途经点');

      if (provider === 'osm' && waypoints.length) throw new Error('OSM 不支持途经点');
      if (waypoints.length && mode !== 'driving') {
        throw new Error('没有已启用且支持该查询的地图来源，途经点仅支持高德驾车路线。请拆成多段查询。');
      }
      const eligible = order.filter(id => {
        if (waypoints.length) return id === 'amap';
        if (id === 'mapkit') return mode === 'driving' || mode === 'walking';
        return true;
      });
      const plan = coordinatePlan(eligible, [origin, destination, ...waypoints], input.coordinateSystem);
      const preferred = plan.preferred.filter(id => {
        if (id === 'mapkit') return mapkitAvailableNow();
        if (id === 'osm') return osmAvailableNow();
        return true;
      });
      if (!preferred.length && provider === 'mapkit') throw new Error('MapKit 未构建：先运行 npm run build:mapkit');
      return { ok: true, ...(await withFallback({
        preferred, direction: true, inputCoordinateSystem: plan.inputCoordinateSystem,
        call: {
          amap: () => providers.amap.directions(mode, origin, destination, {
            city: input.city ? city(input.city, '公交城市') : '',
            cityd: input.cityd ? city(input.cityd, '目的城市') : '',
            waypoints,
            strategy: input.strategy === undefined || input.strategy === null ? undefined : integer(input.strategy, '策略', 0, 20),
            credentials,
          }),
          mapkit: async () => normalizeMapkitDirection(await providers.mapkit.directions({
            fromLatitude: origin.lat,
            fromLongitude: origin.lng,
            toLatitude: destination.lat,
            toLongitude: destination.lng,
            mode: mode === 'driving' ? 'automobile' : 'walking',
            includeGeometry: input.includeGeometry === true,
          }), mode),
          osm: () => providers.osm.directions(mode, origin, destination),
        },
      })) };
    },
  };
}
