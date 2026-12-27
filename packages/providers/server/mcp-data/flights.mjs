// OTA 按价格排序的首批通常只有十条。航司限制要先扩大时段覆盖，再逐段核对。
const modes = ['direct', 'transfer', 'both'];

export function flightFilters(input) {
  const { airlineCode, flightMode } = input;
  if (airlineCode !== undefined && (typeof airlineCode !== 'string' || !/^(?!\d\d)[A-Z0-9]{2}$/i.test(airlineCode))) {
    throw new Error('airlineCode 应为两位航司代码，如 CA');
  }
  if (flightMode !== undefined && !modes.includes(flightMode)) throw new Error('航班类型 flightMode 无效');
  if ((airlineCode || flightMode) && Array.isArray(input.travelTypes) && !input.travelTypes.includes('flight')) {
    throw new Error('航司和航班类型仅用于机票查询');
  }
  return { ...(airlineCode && { airlineCode: airlineCode.toUpperCase() }), ...(flightMode && { flightMode }) };
}

function matchesCarrier(segment, airlineCode) {
  const number = String(segment?.flightNumber ?? '').trim().toUpperCase();
  const stated = segment?.marketingCarrierCode;
  return (!stated || String(stated).toUpperCase() === airlineCode)
    && number.slice(0, 2) === airlineCode && /^\s*\d{1,4}[A-Z]?$/.test(number.slice(2));
}

export function filterFlights(rows, { airlineCode, flightMode, earliestStartTime, latestStartTime }) {
  return rows.filter(offer => {
    const hour = Number(offer.departureAt.slice(11, 13)) + Number(offer.departureAt.slice(14, 16)) / 60;
    if (hour < (earliestStartTime ?? 0) || hour >= (latestStartTime ?? 24)) return false;
    const segments = offer.flightSegments;
    const transfer = Array.isArray(segments) && segments.length > 1;
    if (flightMode === 'direct' && (offer.stops !== 0 || transfer)) return false;
    // 一个航班经停不等于供应商给出了两张衔接的航班。
    if (flightMode === 'transfer' && !transfer) return false;
    if (!airlineCode) return true;
    if (Array.isArray(segments) && segments.length) return segments.every(segment => matchesCarrier(segment, airlineCode));
    return offer.stops === 0 && matchesCarrier(offer, airlineCode);
  });
}

function windowFor(start, end) {
  return { startHour: Math.floor(start), endHour: Math.ceil(end) - 1 };
}

// Low-fare searches can repeat exactly the same ten flights on the next page.
// Use bounded, disjoint local departure windows. Only airline-specific requests
// widen a saturated search. A rejected request stops expansion for that source.
export async function searchFlights(task, filters) {
  const { airlineCode, flightMode, earliestStartTime, latestStartTime } = filters;
  const from = earliestStartTime ?? 0;
  const to = latestStartTime ?? 24;
  const hours = from > 0 || to < 24 ? windowFor(from, to) : {};
  const flyai = task.provider === 'flyai';
  const found = new Map();
  let failure;
  let successes = 0;
  let capped = false;
  async function attempt(params) {
    if (failure) return false;
    try {
      const values = await task.fn('flight', task.from, task.to, task.day, params);
      const rows = Array.isArray(values) ? values : [];
      successes++;
      const saturated = rows.length >= 10;
      capped ||= saturated;
      for (const row of rows) {
        if (!row?.id) continue;
        if (params.flightMode === 'transfer' && !(row.flightSegments?.length > 1)) continue;
        // 途牛同一航班在不同时段的列表序号不同，不能用序号去重。
        const key = task.provider === 'tuniu' ? JSON.stringify([row.flightNumber, row.departureAt, row.arrivalAt,
          row.origin, row.destination, row.flightSegments?.[0]?.cabinClass, row.totalPrice, row.currency]) : row.id;
        if (!found.has(key)) found.set(key, row);
      }
      return saturated;
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      failure = error || new Error('航班查询失败');
      return false;
    }
  }
  if (task.provider === 'duffel') {
    return { rows: await task.fn('flight', task.from, task.to, task.day) };
  }
  if (flightMode !== 'transfer') {
    const saturated = await attempt({ ...hours, ...(flightMode === 'direct' && { flightMode }) });
    if (airlineCode && saturated) {
      // 飞猪能切换早晚排序，途牛的 TIME 只能在时段内按低价查。
      const cuts = flyai ? [15] : [9, 12, 18, 21];
      const boundaries = [from, ...cuts.filter(h => h > from && h < to), to];
      for (let i = 1; i < boundaries.length; i++) {
        const window = windowFor(boundaries[i - 1], boundaries[i]);
        if (!flyai && boundaries.length === 2) break;
        await attempt({ ...window, flightMode: 'direct', ...(flyai && { sortType: window.startHour >= 15 ? 7 : 6 }) });
      }
    }
  }
  if (flightMode === 'transfer' || flightMode === 'both') {
    const saturated = await attempt({ ...hours, flightMode: 'transfer' });
    if (flyai && airlineCode && saturated) {
      await attempt({ ...hours, flightMode: 'transfer', sortType: 4 });
    }
  }
  if (!successes && failure) throw failure;
  return { rows: [...found.values()], partial: !!failure, restricted: failure?.code === 'OTA_RESTRICTED', capped };
}
