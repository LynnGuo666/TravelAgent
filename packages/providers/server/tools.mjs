import { ARRIVAL_TIME, searchTransport } from './mcp-data/transport.mjs';
import { searchStays } from './mcp-data/stays.mjs';
import { searchAttractions } from './mcp-data/attractions.mjs';
import { searchPlaces } from './mcp-data/places.mjs';
import { createMapHandlers } from './mcp-data/map.mjs';
import { queryTrip, tripTools } from './providers/trip.mjs';
import { singleSources } from './source-policy.mjs';

const mapProvider = { type: 'string', enum: ['auto', 'amap', 'mapkit', 'osm'], description: '默认自动回退，osm 使用 WGS-84，高德使用 GCJ-02，保留返回的坐标系' };
const string = { type: 'string' };
const integer = { type: 'integer' };
const coordinateSystem = { type: 'string', enum: ['GCJ-02', 'WGS-84'], description: '沿用定位结果的坐标系，不确定时请先重新定位' };
const point = {
  type: 'object',
  properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 }, coordinateSystem },
  required: ['lat', 'lng'],
};
const transportPriorities = {
  type: 'object',
  description: '供应商优先级，靠前优先',
  properties: {
    flights: { type: 'array', items: { type: 'string', enum: ['flyai', 'tuniu', 'duffel'] } },
    trains: { type: 'array', items: { type: 'string', enum: ['rail12306', 'flyai', 'tuniu'] } },
  },
  additionalProperties: false,
};
const attractionPriorities = {
  type: 'object',
  description: '门票供应商优先级，靠前优先',
  properties: {
    attractions: { type: 'array', items: { type: 'string', enum: ['flyai', 'tuniu'] } },
  },
  additionalProperties: false,
};
export const tools = [
  ...tripTools,
  { name: 'travel_search_transport', description: '查询去返程真实航班与火车报价。默认按服务端来源顺序查询，支持车次/时段筛选与自定义排序。报价统一带 durationMinutes / priceComplete / priceBasis。summary 汇总筛选后的最低完整价、最短耗时和条数。包内保留全部匹配班次，外部 MCP 火车明细每方向最多 60 条。需要晚班时可单程指定 earliestStartTime。',
    inputSchema: { type: 'object', properties: {
      originCity: string, destination: string, startDate: string,
      oneWay: { type: 'boolean', description: '单程传 true，不查返程。省略 days、returnDate 时自动单程。' },
      sources: { type: 'array', items: { type: 'string', enum: ['rail12306', 'flyai', 'tuniu', 'duffel'] },
        description: '指定一个来源单独查询或多个来源交叉比价，省略时按服务端配置自动选择。Duffel 需服务端启用且本次 sources 显式指定，推荐直接传大写 IATA 城市或机场代码，单程按 1 名成人经济舱报价，按原币种展示各段承运方。' },
      days: { ...integer, minimum: 1, maximum: 21, description: '行程天数（1–21）；提供 returnDate 时以 returnDate 为准' },
      returnDate: { ...string, description: '返程日期 YYYY-MM-DD；省略时按 days 推导' },
      priorities: transportPriorities,
      travelTypes: { type: 'array', items: { type: 'string', enum: ['flight', 'train'] }, description: '只查询指定交通类型，默认两者都查；传 [train] 时不会请求航班来源' },
      airlineCode: { ...string, pattern: '^[A-Za-z0-9]{2}$', description: '指定航司时传两位 IATA 代码，如国航 CA。按时段补查并核对每一段营销航班号，不保证实际承运。' },
      flightMode: { ...string, enum: ['direct', 'transfer', 'both'], description: 'direct 仅直飞，transfer 专查供应商给出多段的中转，both 同时查常规和中转。允许中转用 both。未指定时查常规航班。' },
      arriveBy: { ...string, pattern: ARRIVAL_TIME.source, description: '仅单程。出发当日按目的地当地时间最晚到站或落地的 HH:mm（含该分钟），不含前往会场的接驳。往返请分别单程查询。仅筛选来源返回的班次，未匹配不代表无票。' },
      trainFilterFlags: { ...string, description: '车次筛选，可组合；旧规则 G/C/D/Z/T/K/O/F/S，新规则 X/G/T/K/D/C/S/Z/N/V/Y（按 trainNaming 解释）' },
      trainNaming: { type: 'string', enum: ['auto', 'legacy', 'transition', 'next'], description: '车次命名规则；auto 按 startDate 判断（2026-11-25 普速、2026-12-28 动车组切换）' },
      earliestStartTime: { type: 'number', minimum: 0, maximum: 24, description: '火车及航班最早出发小时（含），默认 0' },
      latestStartTime: { type: 'number', minimum: 0, maximum: 24, description: '火车及航班最迟出发小时（不含），默认 24' },
      middleStation: { ...string, description: '12306 中转站，仅影响中转方案' },
      showWZ: { type: 'boolean', description: '12306 中转方案是否显示无座，默认 false' },
      includeTransfers: { type: 'boolean', description: '是否查询 12306 中转方案，默认 true' },
      sortBy: { type: 'string', enum: ['departure', 'arrival', 'duration', 'price'], description: '排序字段；省略时先按 priorities 再按出发时间' },
      sortReverse: { type: 'boolean', description: '是否倒序，默认 false' },
    }, required: ['originCity', 'destination', 'startDate'] } },
  { name: 'travel_search_stays', description: '通过道旅 MCP 查询酒店，nightlyPrice 是每晚参考价，totalPrice 是全程总价。仅 priceComplete 为 true 的报价可计入预算。',
    inputSchema: { type: 'object', properties: { city: string, area: string, checkInDate: string, stayNights: { ...integer, minimum: 1, maximum: 21 },
      budget: { type: ['number', 'null'], description: '每晚预算（元）；省略或 null 时不限' },
      size: { ...integer, minimum: 1, maximum: 30, description: '返回条数上限，默认 12' } }, required: ['city', 'checkInDate', 'stayNights'] } },
  { name: 'travel_search_attractions', description: '通过已启用的 OTA 查询景点门票。每个游玩日期和景点组合使用独立的 id。起价和非指定日期价格不能当日实价，检查 requestedDate、priceDate 和 priceComplete。',
    inputSchema: { type: 'object', properties: { city: string, places: { type: 'array', maxItems: 7,
      items: { type: 'object', properties: { id: string, name: string, visitDate: string }, required: ['id', 'name', 'visitDate'] } },
      priorities: attractionPriorities }, required: ['city', 'places'] } },
  { name: 'travel_search_places', description: '通过飞猪 MCP 查询城市真实 POI，返回名称、坐标、分类、地址；有票务、图片或下单链接时一并带上。',
    inputSchema: { type: 'object', properties: { city: string,
      keyword: { ...string, description: '可选搜索关键词，如「博物馆」' } }, required: ['city'] } },
  { name: 'travel_map_geocode', description: '地理编码：地址 → 带 coordinateSystem 的坐标（省市区、adcode、匹配级别）。MapKit 无需 Key，不返回 adcode/level。',
    inputSchema: { type: 'object', properties: { address: string, city: string, provider: mapProvider }, required: ['address'] } },
  { name: 'travel_map_reverse_geocode', description: '反查用户指定的一个公开地点，传经纬度及原始 coordinateSystem。附近地址可能有偏差。仅高德支持周边 POI。OSM 需单独配置反查服务，禁止批量反查。',
    inputSchema: { type: 'object', properties: { ...point.properties, provider: mapProvider }, required: point.required } },
  { name: 'travel_map_search_places', description: 'POI 搜索：名称、地址、坐标、电话、评分/人均（有则返回）。MapKit 不返回评分或人均消费。',
    inputSchema: { type: 'object', properties: { query: string, city: string,
      limit: { ...integer, minimum: 1, maximum: 25, description: '返回条数，默认 10，最大 25' }, provider: mapProvider }, required: ['query'] } },
  { name: 'travel_map_directions', description: '地图路线：起点、终点与途经点须沿用同一原始坐标系，逐点或全程传入 coordinateSystem。途经点仅支持高德驾车，MapKit 仅支持驾车和步行，OSM 公交为估时。',
    inputSchema: { type: 'object', properties: {
      mode: { type: 'string', enum: ['driving', 'walking', 'transit', 'bicycling'] },
      origin: point, destination: point, coordinateSystem,
      city: { ...string, description: '公交路线必填：出发城市' },
      cityd: { ...string, description: '公交路线可选：目的城市（跨城时用）' },
      waypoints: { type: 'array', maxItems: 16, items: point },
      strategy: { ...integer, minimum: 0, maximum: 20, description: '驾车策略，默认 5' },
      provider: mapProvider,
      includeGeometry: { type: 'boolean', description: 'MapKit 路线是否返回折线坐标' },
    }, required: ['mode', 'origin', 'destination'] } },
];

// 工具说明和枚举仅引导模型。执行前仍检查策略，忽略越权参数。
export function describeTool(definition, policy) {
  if (!policy) return definition;
  const { name } = definition;
  if (policy.disabled.includes(singleSources[name])) {
    return { ...definition, description: '该来源已禁用，请选择其他查询工具。' };
  }
  const { trains, flights, attractions, map } = policy.priorities;
  const tool = structuredClone(definition);
  const fields = tool.inputSchema.properties;
  const label = order => order.join(' → ') || '全部禁用';
  if (name === 'travel_search_transport' && (trains || flights)) {
    fields.sources.items.enum = fields.sources.items.enum.filter(id => !policy.disabled.includes(id));
    if (!fields.sources.items.enum.length) delete fields.sources;
    if (trains) tool.description += `火车来源顺序为${label(trains)}。`;
    if (flights) tool.description += `航班来源顺序为${label(flights)}。`;
    delete fields.priorities;
  } else if (name === 'travel_search_attractions' && attractions) {
    tool.description += `门票来源顺序为${label(attractions)}。`;
    delete fields.priorities;
  } else if (name.startsWith('travel_map_') && map) {
    fields.provider.enum = ['auto', ...map];
    tool.description += `地图来源顺序为${label(map)}。`;
  }
  return tool;
}

export function createLocalCaller(policy, transport = searchTransport) {
  const handlers = {
    travel_trip_discover: () => queryTrip(),
    travel_trip_search: args => queryTrip(args),
    ...createMapHandlers(undefined, policy),
    travel_search_transport: (args, credentials) => transport(args, credentials, undefined, policy),
    travel_search_stays: searchStays,
    travel_search_attractions: (args, credentials) => searchAttractions(args, credentials, undefined, policy),
    travel_search_places: searchPlaces,
  };

  return async (name, args, credentials = {}) => {
    if (!Object.hasOwn(handlers, name)) throw new Error('不支持的 MCP 工具');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具参数无效');
    const source = singleSources[name];
    const value = policy?.disabled.includes(source)
      ? { ok: false, available: false, warnings: [`${source} 已禁用，未发起查询，不能据此判断是否有库存`] }
      : await handlers[name](args, credentials);
    const result = { ...value, queriedAt: new Date().toISOString() };
    if (result.coordinateSystem) {
      // Carry the provider label when a caller passes just one result to directions.
      const labelled = point => Number.isFinite(point?.lat) && Number.isFinite(point?.lng)
        ? { coordinateSystem: result.coordinateSystem, ...point } : point;
      for (const key of ['places', 'pois']) {
        if (Array.isArray(result[key])) result[key] = result[key].map(labelled);
      }
      if (result.components?.location) {
        result.components = { ...result.components, location: labelled(result.components.location) };
      }
    }
    return result;
  };
}

export const callLocalTool = createLocalCaller();
