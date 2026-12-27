import { price as amount } from '../ota/normalize.mjs';
import { controllerFor } from './http-client.mjs';
import { parseCoordinate, parseCoordinateSystem } from './coordinates.mjs';
import { recordUsage } from './usage.mjs';
import { parseMcpResponse } from '../mcp-response.mjs';
import { assertQuota } from '../quota.mjs';

// searchHotels.lowestPrice is an indicative nightly rate. Only accept the
// complete, unambiguous total format, including an optional matching rate.
const money = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?`;
const numericPrice = new RegExp(`^${money}$`);
const totalNote = new RegExp(
  String.raw`^(?:查价成功[。:：，,!！\s]*)?([1-9]\d*)\s*晚\s*总价\s*[：:]\s*(${money})\s*([A-Z]{3})` +
  String.raw`(?:\s*[（(]\s*约?\s*(${money})\s*([A-Z]{3})\s*\/\s*晚\s*[）)])?\s*[。.]?$`
);

function rate(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).trim();
  if (!numericPrice.test(text)) return null;
  const result = amount(text);
  return result !== null && Number.isSafeInteger(Math.round(result * 100)) ? result : null;
}

function verifiedTotal(message, nightlyPrice, currency, nights) {
  if (nightlyPrice === null || !Number.isInteger(nights) || nights < 1) return null;
  if (message != null && (typeof message !== 'string' || message.length > 450)) return null;
  const text = message?.trim() || '';
  if (nights === 1 && (!text || /^查价成功[。.!！]?$/.test(text))) return nightlyPrice;
  const match = totalNote.exec(text);
  if (!match || Number(match[1]) !== nights || match[3] !== currency) return null;
  if (match[4] && (rate(match[4]) !== nightlyPrice || match[5] !== currency)) return null;
  const total = rate(match[2]);
  const reference = Math.round(nightlyPrice * 100) * nights;
  if (total === null || !Number.isSafeInteger(reference)) return null;
  // Allow rounding to the nearest cent. Never synthesize a total from the reference.
  return Math.abs(Math.round(total * 100) - reference) <= nights / 2 ? total : null;
}

function normalizePrice(input, stayNights) {
  const currency = typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency) ? input.currency : null;
  const nightlyPrice = input.hasPrice === true && currency ? rate(input.lowestPrice) : null;
  const priceNote = typeof input.message === 'string' ? input.message.slice(0, 450) : null;
  const totalPrice = verifiedTotal(input.message, nightlyPrice, currency, stayNights);
  const priceComplete = totalPrice !== null;
  return {
    stayNights, nightlyPrice, displayPrice: nightlyPrice, totalPrice, priceComplete,
    hasPrice: nightlyPrice !== null, currency: nightlyPrice === null ? null : currency,
    priceNote,
    priceBasis: priceComplete ? `${stayNights} 晚总价，预订前验价`
      : (nightlyPrice !== null ? '仅有每晚参考价，总价未核实' : '未取得有效价格和币种'),
  };
}

// 响应 schema 于 2026-09-28 用正式 token 实测（searchHotels）：
// { success, code, message, hotelInformationList: [{ hotelId, name, address, latitude, longitude,
//   starRating, price: { hasPrice, currency, lowestPrice, message }, bookingUrl, imageUrl, ... }] }
export function normalizeDidaHotels(items, stayNights = 1, defaultSystem = 'WGS-84') {
  return (Array.isArray(items) ? items : []).filter(hotel => hotel && typeof hotel === 'object' && !Array.isArray(hotel)).map((hotel, index) => {
    // RollingGo documents searchHotels.hotelInformationList coordinates as WGS-84.
    // Never label unknown explicit metadata or half a pair as a verified location.
    const point = parseCoordinate(hotel.latitude, hotel.longitude);
    const coordinateSystem = point && parseCoordinateSystem(hotel.coordinateSystem ?? defaultSystem);

    return {
      id: String(hotel.hotelId ?? `dida-${index}`),
      provider: '道旅',
      name: String(hotel.name || '未命名酒店'),
      address: String(hotel.address || ''),
      ...(point ?? { lat: null, lng: null }),
      ...(coordinateSystem ? { coordinateSystem } : {}),
      starRating: Number(hotel.starRating) || null,
      ...normalizePrice(hotel.price ?? {}, stayNights),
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
    method: 'POST', redirect: 'error',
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
    const hotels = normalizeDidaHotels(payload.hotelInformationList, stayNights, payload.coordinateSystem)
      .map(hotel => ({ ...hotel, checkInDate: startDate }));
    recordUsage('dida', { ok: true, ms: Date.now() - startedAt, count: hotels.length });
    return hotels;
  } catch (error) {
    recordUsage('dida', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}
