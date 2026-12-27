import { runCli } from './run-cli.mjs';
import { isoLocal, price } from './normalize.mjs';

// 真实链路（2026-09-28 用正式 Key 实测）是三层嵌套：
// MCP result.content[].text → 途牛 CLI 信封 { success, result: { structuredContent: { result: 业务JSON } } }。
// 逐层剥离，任一层缺省时回退到 content 文本解析。
function maybeParse(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

export function unwrapTuniu(payload) {
  if (payload?.success === false) throw new Error(`途牛调用失败：${payload.error?.message || '未知错误'}`);
  let value = payload?.result ?? payload;
  if (value?.isError) throw new Error('途牛 MCP 返回工具错误');
  if (value?.structuredContent && typeof value.structuredContent === 'object') value = value.structuredContent;
  if (value && typeof value === 'object' && !Array.isArray(value) && value.result != null) {
    const nested = maybeParse(value.result);
    if (nested && typeof nested === 'object') value = nested;
  }
  if (Array.isArray(value?.content)) {
    const text = value.content.find(item => item?.type === 'text')?.text;
    if (!text) throw new Error('途牛 MCP 没有文本结果');
    try { value = JSON.parse(text); } catch { throw new Error('途牛 MCP 返回非 JSON 文本'); }
  }
  if (value?.successCode === false) throw new Error('途牛查询未成功');
  return value;
}

function tuniuTime(value, date) {
  if (typeof value !== 'string') return null;
  return isoLocal(/^\d{2}:/.test(value) ? `${date} ${value}` : value);
}

export function normalizeTuniuFlights(payload, date) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.flatMap((item, index) => {
    const departureAt = tuniuTime(item?.departureTime, date);
    const arrivalAt = tuniuTime(item?.arrivalTime, date);
    if (!departureAt || !arrivalAt || arrivalAt <= departureAt || departureAt.slice(0, 10) !== date) return [];
    const base = price(item.basePrice);
    const tax = price(item.totalTax);
    const priceComplete = base !== null && tax !== null;
    const totalPrice = priceComplete ? (Math.round(base * 100) + Math.round(tax * 100)) / 100 : null;
    const flightNumber = String(item.flightNumber || '').trim();
    if (!flightNumber) return [];
    return [{ id: `tuniu-flight-${date}-${flightNumber}-${index}`, provider: '途牛 MCP', airline: item.airlineCompany || '',
      airlineCode: /^[A-Z0-9]{2}(?=\d)/i.exec(flightNumber)?.[0] || null, flightNumber,
      departureAt, arrivalAt, origin: item.departureAirport || '', destination: item.arrivalAirport || '',
      stops: /直飞|直达/.test(item.type || '') ? 0 : 1, totalPrice, currency: priceComplete ? 'CNY' : null, priceComplete,
      priceBasis: priceComplete ? '基价及税费' : '基价或税费不完整，含税票价待核实',
      basePrice: base, taxAmount: tax, fareBrand: null, changePolicy: null, refundPolicy: null, mealIncluded: null,
      baggage: { carryOnPieces: null, checkedPieces: null, weightKg: null },
      flightSegments: [{ marketingCarrier: item.airlineCompany || null, marketingCarrierCode: /^[A-Z0-9]{2}(?=\d)/i.exec(flightNumber)?.[0] || null,
        flightNumber, operatingCarrier: null, operatingCarrierCode: null, operatingFlightNumber: null,
        aircraftModel: null, aircraftCode: null, mealIncluded: null, cabinClass: item.cabinClass || null,
        departureAirport: item.departureAirport || null, departureCode: null, departureTerminal: item.departureTerminal || null,
        arrivalAirport: item.arrivalAirport || null, arrivalCode: null, arrivalTerminal: item.arrivalTerminal || null,
        departureAt, arrivalAt, durationMinutes: null, baggage: { carryOnPieces: null, checkedPieces: null, weightKg: null }, amenities: null }] }];
  });
}

export function normalizeTuniuTrains(payload, date) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.flatMap((item, index) => {
    const trainNumber = String(item?.trainNum || item?.trainNo || item?.trainNumber || '').trim();
    if (!trainNumber) return [];
    const departureAt = tuniuTime(item?.departureTime, date);
    const arrivalAt = tuniuTime(item?.arrivalTime, date);
    const seats = [
      ['edzPrice', 'edzNum', '二等座'], ['ydzPrice', 'ydzNum', '一等座'], ['swzPrice', 'swzNum', '商务座'],
      ['yzPrice', 'yzNum', '硬座'], ['ywPrice', 'ywNum', '硬卧'], ['rwPrice', 'rwNum', '软卧'],
    ].flatMap(([fare, count, label]) => {
      const totalPrice = price(item.price?.[fare]);
      const available = item.seatAvailable?.[count];
      return totalPrice !== null && Number.isFinite(available) && available > 0 ? [{ totalPrice, available, label }] : [];
    }).sort((a, b) => a.totalPrice - b.totalPrice);
    if (!departureAt || !arrivalAt || arrivalAt <= departureAt || !seats.length) return [];
    const seat = seats[0];
    return [{ id: `tuniu-train-${date}-${trainNumber}-${index}`, provider: '途牛 MCP', trainNumber,
      departureAt, arrivalAt, origin: item.departStationName || '', destination: item.destStationName || '',
      stops: item.trainType === 'direct' ? 0 : 1, totalPrice: seat.totalPrice, currency: 'CNY',
      seatClass: seat.label, seatsAvailable: seat.available, priceBasis: `${seat.label}参考价`, priceComplete: true }];
  });
}

function flightQuery({ startHour, endHour, flightMode } = {}) {
  if (flightMode === 'transfer') return { searchType: 'TRANSFER' };
  if (startHour === undefined && endHour === undefined) return {};
  const hour = n => String(n).padStart(2, '0');
  return { searchType: 'TIME', departureTime: `${hour(startHour ?? 0)}:00-${hour(endHour ?? 23)}:59` };
}

export async function searchTuniu(kind, origin, destination, date, runner = runCli, filters) {
  const flight = kind === 'flight';
  const payload = unwrapTuniu(await runner('tuniu', ['call', flight ? 'flight' : 'train', flight ? 'searchLowestPriceFlight' : 'searchLowestPriceTrain',
    '-a', JSON.stringify({ departureCityName: origin, arrivalCityName: destination, departureDate: date,
      ...(flight ? flightQuery(filters) : {}) })]));
  return flight ? normalizeTuniuFlights(payload, date) : normalizeTuniuTrains(payload, date);
}

export async function searchTuniuTickets(name, date, runner = runCli) {
  const payload = unwrapTuniu(await runner('tuniu', ['call', 'ticket', 'query_cheapest_tickets', '-a', JSON.stringify({ scenic_name: name, depart_date: date })]));
  const rows = Array.isArray(payload?.tickets) ? payload.tickets : [];
  return rows.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const supplierName = String(item.scenicName || payload.scenic_name || name).trim();
    const productName = String(item.resName || item.ticketTypeName || '').trim();
    const amount = price(item.startPrice);
    if (!supplierName || !productName || amount === null) return [];
    if (date && ((item.startDate && date < item.startDate) || (item.endDate && date > item.endDate))) return [];
    return [{ provider: '途牛 MCP', providerPlaceId: String(item.scenicId || item.productId || ''), name: supplierName, productName, price: amount,
      currency: 'CNY', priceDate: item.departsDate || null, requestedDate: date || null,
      startingPrice: true, priceComplete: false, priceBasis: '可售期起价，须核实指定日期与适用人群',
      availableFrom: item.startDate || null, availableThrough: item.endDate || null,
      bookingUrl: null, id: `tuniu-ticket-${item.productId || index}-${item.resId || ''}` }];
  });
}
