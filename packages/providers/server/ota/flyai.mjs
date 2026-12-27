import { createHash } from 'node:crypto';
import { runCli } from './run-cli.mjs';
import { isoLocal, price } from './normalize.mjs';
import { parseCoordinate, parseCoordinateSystem } from '../providers/coordinates.mjs';
import { flyaiFlightArgs } from '../../deploy/ota-mcp/flyai-options.mjs';

export function unwrapFlyai(payload) {
  if (payload?.status !== 0) throw new Error(`飞猪查询失败：${String(payload?.message || '未知错误').slice(0, 100)}`);
  return Array.isArray(payload?.data?.itemList) ? payload.data.itemList : [];
}

// 分时段重查会改变结果顺序，同一套航班号也可能隔天转机。按每段实际时刻和机场去重。
function flightId(segments) {
  const route = segments.map(leg => [
    leg.flightNumber, leg.departureAt, leg.arrivalAt, leg.departureCode || leg.departureAirport,
    leg.arrivalCode || leg.arrivalAirport, leg.cabinClass,
  ]);
  return createHash('sha256').update(JSON.stringify(route)).digest('hex').slice(0, 24);
}

export function normalizeFlyaiTransport(rows, kind) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((item, index) => {
    const journey = item?.journeys?.[0];
    const segments = journey?.segments;
    if (!Array.isArray(segments) || !segments.length || segments.some(segment => !segment?.marketingTransportNo)) return [];
    const first = segments[0];
    const last = segments.at(-1);
    const departureAt = isoLocal(first.depDateTime);
    const arrivalAt = isoLocal(last.arrDateTime);
    const fare = item.ticketPrice ?? item.adultPrice ?? item.price;
    const totalPrice = price(fare);
    // The trial endpoint can return "2x". Neither the first digit nor a range is a fare.
    const masked = typeof fare === 'string' && /^[¥￥\s]*[0-9.,]*[xX*＊]+[0-9.\s]*$/.test(fare);
    const priceBasis = totalPrice === null
      ? (masked ? '飞猪隐藏了具体票价，请在供应商页面核实' : '价格请在供应商页面查看')
      : (kind === 'flight' ? '供应商票价，税费及行李待核' : '参考票价，席别和余票待核');
    if (!departureAt || !arrivalAt || arrivalAt <= departureAt) return [];
    const number = segments.map(segment => segment.marketingTransportNo).filter(Boolean).join(' · ');
    const flightSegments = kind === 'flight' ? segments.map(segment => ({
      marketingCarrier: segment.marketingTransportName || null,
      marketingCarrierCode: /^[A-Z0-9]{2}(?=\d)/i.exec(segment.marketingTransportNo || '')?.[0] || null,
      flightNumber: segment.marketingTransportNo || null,
      operatingCarrier: null, operatingCarrierCode: null, operatingFlightNumber: null,
      aircraftModel: null, aircraftCode: null, mealIncluded: null,
      cabinClass: segment.seatClassName || null,
      departureAirport: segment.depStationName || segment.depStationShortName || null,
      departureCode: segment.depStationCode || null, departureTerminal: segment.depTerm || null,
      arrivalAirport: segment.arrStationName || segment.arrStationShortName || null,
      arrivalCode: segment.arrStationCode || null, arrivalTerminal: segment.arrTerm || null,
      departureAt: isoLocal(segment.depDateTime), arrivalAt: isoLocal(segment.arrDateTime),
      durationMinutes: Number(segment.duration) || null,
      baggage: { carryOnPieces: null, checkedPieces: null, weightKg: null }, amenities: null,
    })) : undefined;
    // 只有同一机场的换乘才能直接比较当地时钟，不按始末两地的时区猜测中间航段。
    if (flightSegments?.some((leg, i) => {
      if (!leg.departureAt || !leg.arrivalAt) return true;
      const previous = flightSegments[i - 1];
      return previous && leg.departureCode && leg.departureCode === previous.arrivalCode
        && leg.departureAt <= previous.arrivalAt;
    })) return [];
    const via = flightSegments ? segments.reduce((sum, leg) =>
      sum + (Array.isArray(leg.stopInfos) ? leg.stopInfos.length : 0), 0) : 0;
    const id = item.id || (flightSegments ? flightId(flightSegments) : `${departureAt}-${number}-${index}`);
    const common = {
      id: `flyai-${kind}-${id}`, provider: '飞猪 FlyAI',
      departureAt, arrivalAt, totalPrice, currency: totalPrice === null ? null : 'CNY', stops: segments.length - 1 + via,
      origin: first.depStationName || flightSegments?.[0].departureAirport || first.depCityName || '',
      destination: last.arrStationName || flightSegments?.at(-1).arrivalAirport || last.arrCityName || '',
      bookingUrl: /^https:\/\//.test(item.jumpUrl || '') ? item.jumpUrl : null,
      priceBasis, priceComplete: false, ...(masked && { priceMasked: true }),
    };
    return [kind === 'flight' ? { ...common, airline: first.marketingTransportName || '', airlineCode: flightSegments[0]?.marketingCarrierCode,
      flightNumber: number, flightSegments, fareBrand: null, changePolicy: null, refundPolicy: null, mealIncluded: null,
      baggage: { carryOnPieces: null, checkedPieces: null, weightKg: null } } : { ...common, trainNumber: number, seatClass: first.seatClassName || '' }];
  });
}

export function normalizeFlyaiAttractions(rows, batchSystem) {
  return rows.flatMap(item => {
    const name = String(item?.name || '').trim();
    if (!name || !item.id || !item.ticketInfo) return [];
    const amount = price(item.ticketInfo.price);
    if (!item.ticketInfo.ticketName && amount === null) return [];
    const point = parseCoordinate(item.latitude, item.longitude);
    const coordinateSystem = parseCoordinateSystem(item.coordinateSystem ?? batchSystem);
    return [{ id: 'flyai-ticket-' + item.id, provider: '飞猪 FlyAI', providerPlaceId: String(item.id), name, address: String(item.address || ''),
      ...point, ...(point && coordinateSystem ? { coordinateSystem } : {}),
      productName: String(item.ticketInfo?.ticketName || ''), price: amount, priceDate: item.ticketInfo?.priceDate || null,
      priceComplete: false, priceBasis: '地点搜索参考价，须核实票种与预订日期',
      currency: amount === null ? null : 'CNY', bookingUrl: /^https:\/\//.test(item.jumpUrl || '') ? item.jumpUrl : null,
      imageUrl: /^https:\/\//.test(item.mainPic || '') ? item.mainPic : null }];
  });
}

export async function searchFlyai(kind, origin, destination, date, runner = runCli, filters = {}) {
  const command = kind === 'train' ? 'search-train' : 'search-flight';
  const options = kind === 'flight' ? flyaiFlightArgs(filters) : ['--sort-type', '3'];
  const payload = await runner('flyai', [command, '--origin', origin, '--destination', destination, '--dep-date', date, ...options]);
  if (kind === 'flight' && payload?.status === 1 && payload.data === null
    && payload.message === '机票：本次查询范围内暂无票源') return [];
  return normalizeFlyaiTransport(unwrapFlyai(payload), kind);
}

export async function searchFlyaiAttractions(city, keyword = '', runner = runCli) {
  const args = ['search-poi', '--city-name', city];
  if (keyword) args.push('--keyword', keyword);
  const payload = await runner('flyai', args);
  return normalizeFlyaiAttractions(unwrapFlyai(payload), payload.data?.coordinateSystem ?? payload.coordinateSystem);
}
