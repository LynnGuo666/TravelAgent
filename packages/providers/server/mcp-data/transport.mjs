import { createRequestProviders } from '../providers.mjs';
import { addDays, city, date, days } from './validation.mjs';

export function validOffers(value) {
  return Array.isArray(value) ? value.filter(offer => offer?.id
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(offer.departureAt || '')
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(offer.arrivalAt || '')
    && ((offer.totalPrice === null && offer.currency === null)
      || (Number.isFinite(offer.totalPrice) && offer.totalPrice >= 0 && offer.currency))) : [];
}

// 顶层补一个所有供应商都同名的时长，模型不用再区分 trainSegments/flightSegments 的字段。
export function withDuration(offer) {
  const minutes = Math.round((Date.parse(offer?.arrivalAt) - Date.parse(offer?.departureAt)) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) return offer;
  return { ...offer, durationMinutes: Number.isFinite(offer.durationMinutes) ? offer.durationMinutes : minutes };
}

// 最低价只统计 priceComplete 的报价：飞猪遮价/税费不全的价格放进来会误导比价。
export function summarizeOffers(offers) {
  const rows = Array.isArray(offers) ? offers : [];
  const priced = rows.filter(offer => Number.isFinite(offer.totalPrice) && offer.currency);
  const complete = priced.filter(offer => offer.priceComplete === true);
  const currencies = [...new Set(complete.map(offer => offer.currency))];
  const durations = rows.map(offer => offer.durationMinutes).filter(Number.isFinite);
  return {
    count: rows.length,
    pricedCount: priced.length,
    completeCount: complete.length,
    lowestCompletePrice: currencies.length === 1 ? Math.min(...complete.map(offer => offer.totalPrice)) : null,
    currency: currencies.length === 1 ? currencies[0] : null,
    earliestDepartureAt: rows[0]?.departureAt ?? null,
    shortestMinutes: durations.length ? Math.min(...durations) : null,
  };
}

// 同一来源重复返回同一条报价时去重。排序优先级：显式 sortBy > priorities > 出发时间。
export function orderOffers(offers, { sortBy = '', sortReverse = false } = {}) {
  const seen = new Set();
  const rows = (Array.isArray(offers) ? offers : []).filter(offer => {
    const key = `${offer.sourceId || offer.provider}:${offer.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const numeric = sortBy === 'price' || sortBy === 'duration';
  const field = { departure: 'departureAt', arrival: 'arrivalAt', duration: 'durationMinutes', price: 'totalPrice' }[sortBy];
  const direction = sortReverse ? -1 : 1;
  const value = row => {
    const raw = row[field];
    return numeric ? (Number.isFinite(raw) ? raw : Number.POSITIVE_INFINITY) : String(raw ?? '');
  };
  return rows.sort((a, b) => {
    if (field) {
      const av = value(a), bv = value(b);
      // 无价/缺时长永远排最后，不随倒序翻到最前。
      if (numeric && (av === Number.POSITIVE_INFINITY) !== (bv === Number.POSITIVE_INFINITY)) {
        return av === Number.POSITIVE_INFINITY ? 1 : -1;
      }
      const delta = numeric ? av - bv : av.localeCompare(bv);
      if (delta) return delta * direction;
    } else {
      const rank = (a.priorityRank ?? 99) - (b.priorityRank ?? 99);
      if (rank) return rank;
    }
    return String(a.departureAt).localeCompare(String(b.departureAt))
      || (a.totalPrice ?? Number.POSITIVE_INFINITY) - (b.totalPrice ?? Number.POSITIVE_INFINITY);
  });
}

// 2026 版车次编排：11 月下旬改普速/旅游，12 月下旬改动车组。日期取窗口起点，可被 trainNaming 覆盖。
const TRAIN_NAMING_CUTOVERS = { regular: '2026-11-20', emu: '2026-12-21' };
const TRAIN_NAMINGS = new Set(['auto', 'legacy', 'transition', 'next']);
// 12306-mcp 0.3.10 只认识旧规则字母；新字头只能客户端过滤，所以不进上游参数。
const UPSTREAM_FLAGS = { legacy: 'GDZTKOFS', transition: 'GDZTK', next: 'GDTKZ' };

function resolveTrainNaming(startDate, value) {
  if (value === undefined || value === null || value === '' || value === 'auto') {
    if (startDate < TRAIN_NAMING_CUTOVERS.regular) return 'legacy';
    if (startDate < TRAIN_NAMING_CUTOVERS.emu) return 'transition';
    return 'next';
  }
  if (!TRAIN_NAMINGS.has(value)) throw new Error('车次命名规则无效');
  return value;
}

function upstreamTrainFlags(flags, naming) {
  const supported = UPSTREAM_FLAGS[naming] || '';
  return [...new Set(flags.split(''))].filter(flag => supported.includes(flag)).join('');
}

// 只对火车生效。G 的旧规则包含 C 字头；F/S 的旧含义依赖车型信息，新规则 S 是市域前缀。
export function filterTrains(offers, filters = {}) {
  const rows = Array.isArray(offers) ? offers : [];
  const raw = typeof filters.trainFilterFlags === 'string' ? filters.trainFilterFlags : '';
  const flags = [...new Set(raw.toUpperCase().replace(/[^GDZTKOFSCNXVY]/g, '').split(''))].filter(Boolean);
  const naming = filters.naming === 'next' || filters.naming === 'transition' ? filters.naming : 'legacy';
  const earliest = Number.isFinite(filters.earliestStartTime) ? filters.earliestStartTime : 0;
  const latest = Number.isFinite(filters.latestStartTime) ? filters.latestStartTime : 24;
  return rows.filter(offer => {
    const hour = Number(String(offer.departureAt || '').slice(11, 13));
    if (Number.isFinite(hour) && (hour < earliest || hour >= latest)) return false;
    return !flags.length || flags.some(flag => matchesTrainFlag(offer, flag, naming));
  });
}

function matchesTrainFlag(offer, flag, naming) {
  const number = String(offer.trainNumber || '');
  const trainFlags = Array.isArray(offer.trainFlags) ? offer.trainFlags.map(String) : null;
  const marker = keyword => trainFlags ? trainFlags.some(item => item.includes(keyword)) : null;
  if (flag === 'G') return naming === 'next' ? number.startsWith('G') : number.startsWith('G') || number.startsWith('C');
  if (flag === 'O') {
    return naming === 'next' ? !/^[GCDZTKSNVXY]/.test(number) : !/^[GCDZTK]/.test(number);
  }
  if (flag === 'F') return naming === 'next' ? false : marker('复兴号') ?? true;
  if (flag === 'S') {
    if (naming === 'legacy') return marker('智能动车组') ?? true;
    if (naming === 'transition') return number.startsWith('S') || marker('智能动车组') === true;
    return number.startsWith('S');
  }
  return number.startsWith(flag);
}

const SORT_FIELDS = new Set(['departure', 'arrival', 'duration', 'price']);
const TRAVEL_TYPES = new Set(['flight', 'train']);

// 不传时两种都查；传了就只扇出对应的来源，避免只查火车还白打一遍航班。
function travelTypes(value) {
  if (value === undefined || value === null) return ['flight', 'train'];
  if (!Array.isArray(value) || value.length === 0) throw new Error('交通类型无效');
  const types = [...new Set(value)];
  if (types.some(type => !TRAVEL_TYPES.has(type))) throw new Error('交通类型无效');
  return types;
}

function optionalHour(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 24) throw new Error(`${label}无效`);
  return value;
}

function optionalBool(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') throw new Error(`${label}无效`);
  return value;
}

function normalizeTrainFlags(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^[GDZTKOFSCNXVY]{1,16}$/i.test(value.trim())) throw new Error('车次筛选条件无效');
  return value.trim().toUpperCase();
}

function priorityRank(order, provider) {
  const index = Array.isArray(order) ? order.indexOf(provider) : -1;
  return index < 0 ? 99 : index;
}

export async function searchTransport(input, credentials = {}, providers = createRequestProviders(credentials)) {
  const originCity = city(input.originCity, '出发城市');
  const destination = city(input.destination, '目的地');
  const startDate = date(input.startDate);
  const hasReturnDate = input.returnDate !== undefined && input.returnDate !== null && input.returnDate !== '';
  const requestedDays = input.days === undefined || input.days === null ? null : days(input.days);
  if (!hasReturnDate && requestedDays === null) throw new Error('天数无效');
  const returnDate = hasReturnDate ? date(input.returnDate) : addDays(startDate, requestedDays - 1);
  if (returnDate < startDate) throw new Error('返程日期不能早于出发日期');
  const spanDays = Math.round((Date.parse(`${returnDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / 86400000) + 1;
  const priorities = input.priorities ?? {};
  if (typeof priorities !== 'object' || Array.isArray(priorities)) throw new Error('优先级格式无效');
  const kinds = travelTypes(input.travelTypes);
  const sortBy = input.sortBy == null ? '' : String(input.sortBy);
  if (sortBy && !SORT_FIELDS.has(sortBy)) throw new Error('排序方式无效');
  const sortReverse = optionalBool(input.sortReverse, '排序方向') === true;
  const flags = normalizeTrainFlags(input.trainFilterFlags);
  const naming = resolveTrainNaming(startDate, input.trainNaming);
  const supported = upstreamTrainFlags(flags, naming);
  const trainFilters = {
    trainFilterFlags: flags,
    naming,
    upstreamFlags: supported,
    clientOnly: flags.split('').some(flag => !supported.includes(flag)) || (naming === 'next' && flags.includes('G')),
    earliestStartTime: optionalHour(input.earliestStartTime, '最早出发时间'),
    latestStartTime: optionalHour(input.latestStartTime, '最迟出发时间'),
    middleStation: input.middleStation ? city(input.middleStation, '换乘站') : '',
    showWZ: optionalBool(input.showWZ, '无座选项') === true,
    includeTransfers: optionalBool(input.includeTransfers, '中转选项') !== false,
  };
  if (trainFilters.earliestStartTime !== null && trainFilters.latestStartTime !== null
    && trainFilters.earliestStartTime >= trainFilters.latestStartTime) throw new Error('出发时间范围无效');
  const status = providers.providerAvailability();
  const directions = [
    { direction: 'outbound', from: originCity, to: destination, day: startDate },
    { direction: 'return', from: destination, to: originCity, day: returnDate },
  ];
  const toTask = (source, direction) => ({ ...source, ...direction, key: `${source.provider}.${source.kind}.${direction.direction}` });

  const flightSources = [
    { provider: 'flyai', kind: 'flight', fn: providers.searchFlyaiTransport },
    { provider: 'tuniu', kind: 'flight', fn: providers.searchTuniuTransport },
    { provider: 'duffel', kind: 'flight', fn: (_kind, from, to, day) => providers.searchDuffelFlights(from, to, day) },
  ].filter(source => kinds.includes('flight') && typeof source.fn === 'function' && status[source.provider]?.configured)
    .sort((a, b) => priorityRank(priorities.flights, a.provider) - priorityRank(priorities.flights, b.provider));

  // 火车只在 12306 不可用（未配置或查询失败）时，才回退飞猪/途牛。
  const trainFallbacks = [
    { provider: 'flyai', kind: 'train', fn: providers.searchFlyaiTransport },
    { provider: 'tuniu', kind: 'train', fn: providers.searchTuniuTransport },
  ].filter(source => kinds.includes('train') && typeof source.fn === 'function' && status[source.provider]?.configured)
    .sort((a, b) => priorityRank(priorities.trains, a.provider) - priorityRank(priorities.trains, b.provider));

  const railConfigured = kinds.includes('train') && typeof providers.searchRailTickets === 'function' && status.rail12306?.configured;
  const railSource = { provider: 'rail12306', kind: 'train', fn: (_kind, from, to, day) => providers.searchRailTickets(from, to, day, trainFilters) };

  const primaryTasks = [
    ...flightSources.flatMap(source => directions.map(direction => toTask(source, direction))),
    ...(railConfigured ? directions.map(direction => toTask(railSource, direction)) : []),
  ];

  const results = new Map();
  async function runTasks(tasks) {
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(2, tasks.length) }, async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor++];
        const startedAt = performance.now();
        try {
          const offers = validOffers(await task.fn(task.kind, task.from, task.to, task.day)).map(withDuration);
          results.set(task.key, { offers: task.kind === 'train' ? filterTrains(offers, trainFilters) : offers,
            elapsedMs: Math.round(performance.now() - startedAt) });
        } catch (error) {
          results.set(task.key, { error: String(error?.message || '查询失败').slice(0, 160),
            elapsedMs: Math.round(performance.now() - startedAt) });
        }
      }
    }));
  }

  await runTasks(primaryTasks);

  const fallbackTasks = [];
  const railFailed = [];
  if (kinds.includes('train')) {
    for (const direction of directions) {
      const key = `${railSource.provider}.${railSource.kind}.${direction.direction}`;
      if (!railConfigured || results.get(key)?.error) {
        railFailed.push(direction.direction);
        for (const source of trainFallbacks) fallbackTasks.push(toTask(source, direction));
      }
    }
  }
  await runTasks(fallbackTasks);

  const executed = [...primaryTasks, ...fallbackTasks];
  const output = { ok: true,
    query: { originCity, destination, startDate, days: spanDays, returnDate, trainNaming: naming,
      ...(input.travelTypes !== undefined ? { travelTypes: kinds } : {}),
      ...(trainFilters.trainFilterFlags ? { trainFilterFlags: trainFilters.trainFilterFlags } : {}),
      ...(trainFilters.earliestStartTime !== null ? { earliestStartTime: trainFilters.earliestStartTime } : {}),
      ...(trainFilters.latestStartTime !== null ? { latestStartTime: trainFilters.latestStartTime } : {}),
      ...(trainFilters.middleStation ? { middleStation: trainFilters.middleStation } : {}),
      ...(trainFilters.includeTransfers === false ? { includeTransfers: false } : {}),
      ...(trainFilters.showWZ ? { showWZ: true } : {}),
      ...(sortBy ? { sortBy, sortReverse } : {}) },
    returnDate, originCity,
    outboundFlights: [], returnFlights: [], outboundTrains: [], returnTrains: [],
    providerStatus: status, warnings: [] };

  const warnings = new Set();
  for (const task of executed) {
    const result = results.get(task.key);
    if (!result) continue;
    const source = status[task.provider];
    if (result.error) {
      source.result = result.error;
      warnings.add(`${source.label} ${task.kind === 'train' ? '火车' : '航班'}查询失败`);
    } else {
      if (result.offers.length) source.result = 'ok';
      else if (!source.result) source.result = '本次无报价';
      const field = `${task.direction}${task.kind === 'flight' ? 'Flights' : 'Trains'}`;
      const rank = priorityRank(task.kind === 'train' ? priorities.trains : priorities.flights, task.provider);
      output[field].push(...result.offers.map(offer => ({ ...offer, sourceId: task.provider,
        ...(rank < 99 ? { priorityRank: rank } : {}) })));
    }
  }
  if (railFailed.length) {
    const directionsText = railFailed.map(item => item === 'outbound' ? '去程' : '返程').join('、');
    warnings.add(trainFallbacks.length
      ? `12306 火车不可用（${directionsText}），已回退飞猪/途牛`
      : `12306 火车不可用（${directionsText}），没有可用的 OTA 回退来源`);
  }
  output.warnings = [...warnings];

  for (const provider of new Set(executed.map(task => task.provider))) {
    const relevant = executed.filter(task => task.provider === provider).map(task => results.get(task.key)).filter(Boolean);
    if (!relevant.length) continue;
    const failed = relevant.filter(item => item.error).length;
    status[provider].error = failed === relevant.length;
    status[provider].partialError = failed > 0 && failed < relevant.length;
  }
  const buckets = ['outboundFlights', 'returnFlights', 'outboundTrains', 'returnTrains'];
  for (const key of buckets) output[key] = orderOffers(output[key], { sortBy, sortReverse });
  output.timings = {};
  for (const task of executed) {
    const key = `${task.provider}.${task.kind}`;
    output.timings[key] ??= {};
    const result = results.get(task.key);
    output.timings[key][task.direction] = {
      elapsedMs: result?.elapsedMs ?? null,
      count: result?.offers?.length ?? 0,
    };
  }
  output.summary = {
    totalOffers: buckets.reduce((sum, key) => sum + output[key].length, 0),
    ...Object.fromEntries(buckets.map(key => [key, summarizeOffers(output[key])])),
  };
  return output;
}
