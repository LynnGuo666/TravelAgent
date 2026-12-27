import { controllerFor } from './http-client.mjs';
import { recordUsage } from './usage.mjs';
import { parseMcpResponse } from '../mcp-response.mjs';
import { assertQuota } from '../quota.mjs';

// 响应 schema 于 2026-09-28 用正式 token 实测（searchHotels）：
// { success, code, message, hotelInformationList: [{ hotelId, name, address, latitude, longitude,
//   starRating, price: { hasPrice, currency, lowestPrice, message }, bookingUrl, imageUrl, ... }] }
export function normalizeDidaHotels(items, stayNights = 1) {
  return (Array.isArray(items) ? items : []).map((hotel, index) => {
    const price = hotel.price && typeof hotel.price === 'object' ? hotel.price : {};
    const amount = Number(price.lowestPrice);
    const priced = price.hasPrice === true && Number.isFinite(amount) && amount >= 0;
    return {
      id: String(hotel.hotelId ?? `dida-${index}`),
      provider: '道旅',
      name: String(hotel.name || '未命名酒店'),
      address: String(hotel.address || ''),
      lat: Number(hotel.latitude) || null,
      lng: Number(hotel.longitude) || null,
      starRating: Number(hotel.starRating) || null,
      displayPrice: priced ? amount : null,
      totalPrice: priced ? amount : null,
      hasPrice: priced,
      priceNote: price.message == null ? null : String(price.message),
      priceBasis: priced ? `查询时${stayNights}晚总价，预订前验价` : '未取得价格',
      currency: priced ? String(price.currency || 'CNY') : null,
      rating: Number(hotel.starRating) || null,
      bookingUrl: /^https:\/\//.test(hotel.bookingUrl || '') ? hotel.bookingUrl : null,
      imageUrl: /^https:\/\//.test(hotel.imageUrl || '') ? hotel.imageUrl : null,
    };
  });
}

const didaMcpEndpoint = () => process.env.TRAVEL_DIDA_MCP_URL;

// 本地 Docker 道旅 MCP（deploy/dida-mcp，回环 4178）路径：与 OTA MCP 相同的
// tools/call 结构化调用，凭据按请求经 X-Dida-Key 头传入，容器不保存任何密钥。
async function callDidaMcp(name, args, key) {
  const response = await fetch(didaMcpEndpoint(), {
    method: 'POST',
    signal: controllerFor(14000),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(key ? { 'X-Dida-Key': key } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (!response.ok) throw new Error(`道旅 MCP HTTP ${response.status}`);
  const payload = parseMcpResponse(await response.text(), 1);
  if (payload?.error || payload?.result?.isError) throw new Error('道旅 MCP 查询失败');
  const text = payload?.result?.content?.find(item => item.type === 'text')?.text;
  return JSON.parse(text);
}

export async function searchDidaHotels(city, area, startDate, stayNights, budget, size = 12, key = process.env.DIDA_API_KEY) {
  assertQuota('dida');
  const startedAt = Date.now();
  try {
    const input = { city, area: area || '', checkInDate: startDate, stayNights, budget, size };
    const payload = didaMcpEndpoint()
      ? await callDidaMcp('dida_search_hotels', input, key)
      : await (await import('../../deploy/dida-mcp/server.mjs')).searchHotels(input, key, controllerFor(14000));
    if (payload?.success === false) throw new Error(`道旅查询失败：${String(payload.message || '未知错误').slice(0, 120)}`);
    if (!Array.isArray(payload?.hotelInformationList)) throw new Error('道旅酒店结果缺少列表');
    const hotels = normalizeDidaHotels(payload?.hotelInformationList, stayNights);
    recordUsage('dida', { ok: true, ms: Date.now() - startedAt, count: hotels.length });
    return hotels;
  } catch (error) {
    recordUsage('dida', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}
