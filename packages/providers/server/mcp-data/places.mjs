import { price } from '../ota/normalize.mjs';
import { runCli } from '../ota/run-cli.mjs';
import { city } from './validation.mjs';
import { parseCoordinate, parseCoordinateSystem } from '../providers/coordinates.mjs';

const httpUrl = value => typeof value === 'string' && /^https:\/\//.test(value) ? value : null;

// search-poi 的部分结果自带票务信息；有就顺手带上，省一次 travel_search_attractions。
function ticketOf(row) {
  const info = row?.ticketInfo;
  if (!info || typeof info !== 'object') return null;
  const amount = price(info.price);
  const priced = Number.isFinite(amount) && amount >= 0;
  if (!info.ticketName && !priced) return null;
  return {
    productName: info.ticketName ? String(info.ticketName) : null,
    price: priced ? amount : null,
    currency: priced ? 'CNY' : null,
    priceComplete: false, priceBasis: '地点搜索参考价，须核实游玩日期',
    priceDate: info.priceDate ? String(info.priceDate) : null,
  };
}

export async function searchPlaces(input, credentials = {}, runner = runCli) {
  const name = city(input.city);
  const keyword = input.keyword ? city(input.keyword, '关键词') : '';
  const args = ['search-poi', '--city-name', name, ...(keyword ? ['--keyword', keyword] : [])];
  const payload = await runner('flyai', args, { credentials });
  if (payload?.status !== 0) throw new Error(String(payload?.message || '飞猪地点查询失败'));
  if (!Array.isArray(payload?.data?.itemList)) throw new Error('飞猪地点结果缺少列表');
  const batchSystem = payload.data.coordinateSystem ?? payload.coordinateSystem;
  let unlocated = 0;
  const places = payload.data.itemList.flatMap(row => {
    if (!row?.id || !row.name) return [];
    const point = parseCoordinate(row.latitude, row.longitude);
    if (!point) { unlocated++; return []; }
    // FlyAI's public search-poi schema does not promise a specific coordinate system.
    const coordinateSystem = parseCoordinateSystem(row.coordinateSystem ?? batchSystem);
    const place = { id: `flyai-${row.id}`, name: String(row.name), ...point, area: name,
      ...(coordinateSystem ? { coordinateSystem } : {}),
      category: String(row.category || '景点'), duration: null, description: String(row.address || ''), source: '飞猪 FlyAI' };
    const imageUrl = httpUrl(row.mainPic);
    const bookingUrl = httpUrl(row.jumpUrl);
    const ticket = ticketOf(row);
    // 没有的字段直接省略，避免每个地点都带一串 null。
    if (imageUrl) place.imageUrl = imageUrl;
    if (bookingUrl) place.bookingUrl = bookingUrl;
    if (ticket) place.ticket = ticket;
    return [place];
  });
  const warnings = [];
  if (unlocated) warnings.push(`${unlocated} 个地点缺少有效坐标，未列入地图候选，可按名称另查地图。`);
  if (places.some(place => !place.coordinateSystem)) warnings.push('部分飞猪地点未确认坐标系，精确定位或规划路线前请通过地图服务重新定位。');
  return { ok: true, query: { city: name, ...(keyword ? { keyword } : {}) }, count: places.length, places,
    ...(warnings.length ? { warnings } : {}), source: '飞猪 FlyAI' };
}
