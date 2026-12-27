import { price } from '../ota/normalize.mjs';
import { trainCategory } from '../train-naming.mjs';
import { parseMcpResponse } from '../mcp-response.mjs';
import { recordUsage } from './usage.mjs';

import { createStdioClient } from '../stdio-client.mjs';
import { railEntry } from './local.mjs';
import { controllerFor } from './http-client.mjs';

const callNative = createStdioClient('12306', railEntry ? process.execPath : null, [railEntry]);
const endpoint = () => process.env.TRAVEL_12306_MCP_URL;
const MAX_RAIL_BYTES = 4 * 1024 * 1024;

async function readRailResponse(response) {
  if (!response.body) throw new Error('12306 MCP 响应为空');
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > MAX_RAIL_BYTES) throw new Error('12306 MCP 响应过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function callRailMcp(method, params = {}, { fetchImpl = fetch, timeoutMs = 18000 } = {}) {
  if (!endpoint()) return callNative(method, params, timeoutMs);
  const response = await fetchImpl(endpoint(), {
    method: 'POST', redirect: 'error', signal: controllerFor(timeoutMs),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`12306 MCP HTTP ${response.status}`);
  const payload = parseMcpResponse(await readRailResponse(response), 1);
  if (payload.error) throw new Error(`12306 MCP ${payload.error.code || 'error'}`);
  return payload.result;
}

export async function listRailMcpTools(options = {}) {
  const result = await callRailMcp('tools/list', {}, options);
  return Array.isArray(result?.tools) ? result.tools.map(tool => ({ name: tool.name, description: tool.description || '', inputSchema: tool.inputSchema || null })) : [];
}

async function query(name, args, options) {
  const startedAt = Date.now();
  try {
    const result = await callRailMcp('tools/call', { name, arguments: args }, options);
    if (result?.isError) throw new Error('12306 MCP 查询失败');
    const text = result?.content?.find(item => item.type === 'text')?.text || '';
    if (/^Error:/i.test(text)) throw new Error(text.slice(0, 120));
    if (Buffer.byteLength(text) > MAX_RAIL_BYTES) throw new Error('12306 MCP 响应过大');
    const value = JSON.parse(text);
    if (!Array.isArray(value)) throw new Error('12306 MCP 车次格式无效');
    recordUsage('rail12306', { ok: true, ms: Date.now() - startedAt, count: value.length });
    return value;
  } catch (error) {
    recordUsage('rail12306', { ok: false, ms: Date.now() - startedAt, error: error?.message });
    throw error;
  }
}

function seats(prices) {
  return Array.isArray(prices) ? prices.flatMap(item => {
    const amount = price(item?.price);
    if (!item?.seat_name || amount === null) return [];
    const availability = String(item.num ?? '未知');
    return [{ name: item.seat_name, price: amount, availability,
      available: availability === '有' || (/^\d+$/.test(availability) && Number(availability) > 0),
      count: /^\d+$/.test(availability) ? Number(availability) : null }];
  }) : [];
}

function leg(item) {
  const seatOptions = seats(item.prices);
  const selected = seatOptions.filter(seat => seat.available).sort((a, b) => a.price - b.price)[0] || null;
  const trainCategoryName = trainCategory(item.start_train_code, item.start_date);
  const warnings = [];
  const emuSeats = seatOptions.some(seat => /商务座|一等座|二等座/.test(seat.name));
  if (emuSeats && ['普速旅客列车', '特快', '直达特快', '快速'].includes(trainCategoryName)) {
    warnings.push('席别与该日期的车次类别不一致，请在铁路 12306 核实');
  }
  return { trainNumber: item.start_train_code, trainCategory: trainCategoryName, warnings, origin: item.from_station, destination: item.to_station,
    departureAt: `${item.start_date}T${item.start_time}:00`, arrivalAt: `${item.arrive_date}T${item.arrive_time}:00`,
    duration: item.lishi || null, seatOptions, selectedSeat: selected,
    flags: Array.isArray(item.dw_flag) ? item.dw_flag : [] };
}

export function normalizeRailDirect(rows) {
  return Array.isArray(rows) ? rows.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    if (!item.start_train_code || !item.start_date || !item.arrive_date || !item.start_time || !item.arrive_time) return [];
    const segment = leg(item);
    return [{ id: `rail12306-${item.start_date}-${item.train_no || item.start_train_code}-${index}`, provider: '12306 MCP（社区）',
      trainNumber: segment.trainNumber, trainCategory: segment.trainCategory, warnings: segment.warnings, departureAt: segment.departureAt, arrivalAt: segment.arrivalAt,
      origin: segment.origin, destination: segment.destination, stops: 0,
      totalPrice: segment.selectedSeat?.price ?? null, currency: segment.selectedSeat ? 'CNY' : null,
      seatClass: segment.selectedSeat?.name || null, seatsAvailable: segment.selectedSeat?.count ?? null,
      seatAvailability: segment.selectedSeat?.availability || '无可售席别', seatOptions: segment.seatOptions,
      trainSegments: [segment], transfer: null, trainFlags: segment.flags,
      priceBasis: segment.selectedSeat ? `${segment.selectedSeat.name}票价 · 预订前以 12306 为准` : '无可售席别', priceComplete: Boolean(segment.selectedSeat) && !segment.warnings.length }];
  }) : [];
}

export function normalizeRailTransfers(rows) {
  return Array.isArray(rows) ? rows.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    if (!Array.isArray(item.ticketList) || item.ticketList.length < 2) return [];
    if (item.ticketList.some(entry => !entry || typeof entry !== 'object')) return [];
    const segments = item.ticketList.map(leg);
    if (segments.some(segment => !Number.isFinite(Date.parse(segment.departureAt)) || !Number.isFinite(Date.parse(segment.arrivalAt)))) return [];
    const warnings = [...new Set(segments.flatMap(segment => segment.warnings))];
    if (segments.some((segment, i) => segment.arrivalAt <= segment.departureAt || (i > 0 && segments[i - 1].arrivalAt > segment.departureAt))) {
      warnings.push('中转行程时刻冲突，请核实');
    }
    const priced = segments.every(segment => segment.selectedSeat);
    // One train pair may be offered at more than one interchange.
    const via = segments.slice(1).map((next, i) => [segments[i].destination, next.origin].join('/')).join('-');
    return [{ id: `rail12306-transfer-${item.start_date}-${item.first_train_no || index}-${item.second_train_no || index}-${via}`,
      provider: '12306 MCP（社区）', trainNumber: segments.map(segment => segment.trainNumber).join(' → '),
      departureAt: segments[0].departureAt, arrivalAt: segments.at(-1).arrivalAt,
      origin: segments[0].origin, destination: segments.at(-1).destination, stops: segments.length - 1,
      totalPrice: priced ? segments.reduce((sum, segment) => sum + segment.selectedSeat.price, 0) : null,
      currency: priced ? 'CNY' : null, seatClass: priced ? segments.map(segment => segment.selectedSeat.name).join(' / ') : null,
      seatsAvailable: priced && segments.every(segment => Number.isFinite(segment.selectedSeat.count)) ? Math.min(...segments.map(segment => segment.selectedSeat.count)) : null,
      seatAvailability: priced ? segments.map(segment => segment.selectedSeat.availability).join(' / ') : '部分车程无可售席别',
      trainSegments: segments, transfer: {
        station: item.middle_station_name || null, waitTime: item.wait_time ?? null,
        // Missing flags do not establish a change of station or train.
        sameStation: typeof item.same_station === 'boolean' ? item.same_station : null,
        sameTrain: typeof item.same_train === 'boolean' ? item.same_train : null,
      }, trainFlags: [...new Set(segments.flatMap(segment => segment.flags))],
      priceBasis: priced ? '各段可售席别票价之和 · 预订前以 12306 为准' : '部分车程无可售席别', priceComplete: priced && !warnings.length, warnings }];
  }) : [];
}

export async function searchRailTickets(origin, destination, date, filters = {}, options = {}) {
  if (!origin || !destination || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const args = { date, fromStation: origin, toStation: destination, format: 'json' };
  const upstream = typeof filters.upstreamFlags === 'string' ? filters.upstreamFlags : filters.trainFilterFlags;
  // The community MCP compares only hour numbers. Widen the upstream range,
  // then check exact departure minutes in filterTrains. Do not prefilter a
  // mixed set of old and new prefixes, otherwise new prefixes are lost.
  if (upstream && !filters.clientOnly) args.trainFilterFlags = upstream;
  if (Number.isFinite(filters.earliestStartTime)) args.earliestStartTime = Math.floor(filters.earliestStartTime);
  if (Number.isFinite(filters.latestStartTime)) args.latestStartTime = Math.ceil(filters.latestStartTime);
  // 0.3.11 的直达查询已经取回整天班次，limitedNum 只裁剪本地数组。
  // 等到聚合层筛选和排序后再选取代表班次。中转会翻页，保持现有上限。
  const jobs = [query('get-tickets', { ...args, limitedNum: 0 }, options)];
  if (filters.includeTransfers !== false) {
    jobs.push(query('get-interline-tickets', { ...args, limitedNum: filters.clientOnly ? 30 : 10,
      ...(filters.middleStation ? { middleStation: filters.middleStation } : {}),
      ...(filters.showWZ === true ? { showWZ: true } : {}) }, options));
  }
  const [direct, interline] = await Promise.allSettled(jobs);
  if (direct.status === 'rejected' && (!interline || interline.status === 'rejected')) throw direct.reason;
  if (direct.status === 'rejected') options.onPartial?.('direct');
  if (interline?.status === 'rejected') options.onPartial?.('interline');
  return [
    ...(direct.status === 'fulfilled' ? normalizeRailDirect(direct.value) : []),
    ...(interline?.status === 'fulfilled' ? normalizeRailTransfers(interline.value) : []),
  ];
}
