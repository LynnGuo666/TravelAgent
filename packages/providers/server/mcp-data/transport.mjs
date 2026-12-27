import { resolveTrainNaming, trainCategory } from '../train-naming.mjs';
import { createRequestProviders } from '../providers.mjs';
import { isoLocal } from '../ota/normalize.mjs';
import { addDays, city, date, days } from './validation.mjs';
import { filterFlights, flightFilters, searchFlights } from './flights.mjs';

export const ARRIVAL_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// 各来源的 arrivalAt 都是末段目的站的当地时间。跨时区航班不能直接比较起降时钟。
function arrivesBy(offer, task, limit) {
  const arrival = isoLocal(offer.arrivalAt);
  if (!arrival || arrival.slice(0, 10) !== task.day || arrival.slice(11, 16) > limit) return false;
  if (task.kind === 'flight') return true;
  const departure = isoLocal(offer.departureAt);
  if (!departure || departure >= arrival) return false;
  if (!offer.transfer || !Array.isArray(offer.trainSegments)) return true;
  let previous = departure;
  for (const segment of offer.trainSegments) {
    const from = isoLocal(segment?.departureAt);
    const to = isoLocal(segment?.arrivalAt);
    if (!from || !to || from < previous || from >= to) return false;
    previous = to;
  }
  return previous === arrival;
}

export function validOffers(value) {
  return Array.isArray(value) ? value.filter(offer => offer?.id
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(offer.departureAt || '')
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(offer.arrivalAt || '')
    && ((offer.totalPrice === null && offer.currency === null)
      || (Number.isFinite(offer.totalPrice) && offer.totalPrice >= 0 && offer.currency))) : [];
}

// 顶层补一个所有供应商都同名的时长，模型不用再区分 trainSegments/flightSegments 的字段。
export function withDuration(offer) {
  // Duffel returns local departure/arrival clocks. Their difference is not a
  // duration on international itineraries without an explicit timezone.
  if (offer?.provider === 'Duffel') return offer;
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
    earliestDepartureAt: rows.map(row => row.departureAt).filter(Boolean).sort()[0] ?? null,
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
      if (sortBy === 'price' && a.currency && b.currency && a.currency !== b.currency) {
        return a.currency.localeCompare(b.currency);
      }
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

// 12306-mcp 0.3.11 仍使用旧规则字母，部分前缀需在本地过滤。
const UPSTREAM_FLAGS = { legacy: 'GDZTKOFS', transition: 'GDZTK', next: 'GDTKZ' };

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
    const time = String(offer.departureAt || '').slice(11, 16);
    const hour = Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60;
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

export function resolveTransportDates(input) {
  const startDate = date(input.startDate);
  const hasReturnDate = input.returnDate !== undefined && input.returnDate !== null && input.returnDate !== '';
  const requestedDays = input.days === undefined || input.days === null ? null : days(input.days);
  const oneWay = optionalBool(input.oneWay, '单程') ?? (!hasReturnDate && requestedDays === null);
  const arriveBy = input.arriveBy;
  if (arriveBy !== undefined) {
    if (typeof arriveBy !== 'string' || !ARRIVAL_TIME.test(arriveBy)) throw new Error('最晚到达时间 arriveBy 应为 HH:mm（00:00–23:59）');
    if (!oneWay || hasReturnDate) throw new Error('arriveBy 仅限单程，往返请拆为去程和返程分别单程查询');
  }
  if (oneWay && hasReturnDate) throw new Error('单程不应指定返程日期');
  if (!oneWay && !hasReturnDate && requestedDays === null) throw new Error('需要天数或返程日期');
  const returnDate = oneWay ? null : hasReturnDate ? date(input.returnDate) : addDays(startDate, requestedDays - 1);
  if (returnDate && returnDate < startDate) throw new Error('返程日期不能早于出发日期');
  const spanDays = oneWay ? 1 : Math.round((Date.parse(`${returnDate}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / 86400000) + 1;
  return { startDate, oneWay, arriveBy, returnDate, spanDays };
}

export async function searchAllTransport(input, credentials = {}, providers = createRequestProviders(credentials), policy) {
  const originCity = city(input.originCity, '出发城市');
  const destination = city(input.destination, '目的地');
  const { startDate, oneWay, arriveBy, returnDate, spanDays } = resolveTransportDates(input);
  const requested = input.priorities ?? {};
  if (typeof requested !== 'object' || Array.isArray(requested)) throw new Error('优先级格式无效');
  const priorities = { ...requested, ...policy?.priorities };
  const trainPolicy = policy?.priorities.trains;
  const kinds = travelTypes(input.travelTypes);
  const flightQuery = flightFilters(input);
  const sortBy = input.sortBy == null ? '' : String(input.sortBy);
  if (sortBy && !SORT_FIELDS.has(sortBy)) throw new Error('排序方式无效');
  const sortReverse = optionalBool(input.sortReverse, '排序方向') === true;
  const flags = normalizeTrainFlags(input.trainFilterFlags);
  const naming = resolveTrainNaming(startDate, input.trainNaming);
  const filtersFor = day => {
    const naming = resolveTrainNaming(day, input.trainNaming);
    const upstreamFlags = upstreamTrainFlags(flags, naming);
    return { ...trainFilters, trainFilterFlags: flags, naming, upstreamFlags,
      clientOnly: flags.split('').some(flag => !upstreamFlags.includes(flag)) || (naming === 'next' && flags.includes('G')) };
  };
  const trainFilters = {
    earliestStartTime: optionalHour(input.earliestStartTime, '最早出发时间'),
    latestStartTime: optionalHour(input.latestStartTime, '最迟出发时间'),
    middleStation: input.middleStation ? city(input.middleStation, '换乘站') : '',
    showWZ: optionalBool(input.showWZ, '无座选项') === true,
    includeTransfers: optionalBool(input.includeTransfers, '中转选项') !== false,
  };
  if (trainFilters.earliestStartTime !== null && trainFilters.latestStartTime !== null
    && trainFilters.earliestStartTime >= trainFilters.latestStartTime) throw new Error('出发时间范围无效');
  const airFilters = { ...flightQuery, earliestStartTime: trainFilters.earliestStartTime, latestStartTime: trainFilters.latestStartTime };
  if (kinds.includes('flight') && (airFilters.earliestStartTime === 24 || airFilters.latestStartTime === 0)) {
    throw new Error('出发时间范围无效');
  }
  const selected = input.sources;
  if (selected !== undefined && (!Array.isArray(selected) || !selected.length ||
    !selected.every(source => ['flyai', 'tuniu', 'duffel', 'rail12306'].includes(source)))) throw new Error('交通数据源无效');
  const useSource = provider => !policy?.disabled.includes(provider) && (selected ? selected.includes(provider) : provider !== 'duffel');
  const status = providers.providerAvailability();
  for (const id of policy?.disabled || []) {
    if (status[id]) status[id].disabled = true;
  }
  const directions = [
    { direction: 'outbound', from: originCity, to: destination, day: startDate },
    ...(oneWay ? [] : [{ direction: 'return', from: destination, to: originCity, day: returnDate }]),
  ];
  const toTask = (source, direction) => ({ ...source, ...direction, key: `${source.provider}.${source.kind}.${direction.direction}` });

  const flightSources = [
    { provider: 'flyai', kind: 'flight', fn: providers.searchFlyaiTransport },
    { provider: 'tuniu', kind: 'flight', fn: providers.searchTuniuTransport },
    { provider: 'duffel', kind: 'flight', fn: (_kind, from, to, day) => providers.searchDuffelFlights(from, to, day) },
  ].filter(source => kinds.includes('flight') && typeof source.fn === 'function' && status[source.provider]?.configured && useSource(source.provider))
    .sort((a, b) => priorityRank(priorities.flights, a.provider) - priorityRank(priorities.flights, b.provider));

  // 默认仍由 12306 提供车次，失败时并行回退两个 OTA。
  const trainFallbacks = [
    { provider: 'flyai', kind: 'train', fn: providers.searchFlyaiTransport },
    { provider: 'tuniu', kind: 'train', fn: providers.searchTuniuTransport },
  ].filter(source => kinds.includes('train') && typeof source.fn === 'function' && status[source.provider]?.configured && useSource(source.provider))
    .sort((a, b) => priorityRank(priorities.trains, a.provider) - priorityRank(priorities.trains, b.provider));

  const railConfigured = kinds.includes('train') && typeof providers.searchRailTickets === 'function' && status.rail12306?.configured && useSource('rail12306');
  const railSource = { provider: 'rail12306', kind: 'train' };

  const rail = railConfigured ? [railSource] : [];
  const trains = [...rail, ...trainFallbacks];
  if (trainPolicy) trains.sort((a, b) => priorityRank(priorities.trains, a.provider) - priorityRank(priorities.trains, b.provider));
  // 显式指定来源时在启用范围内并查。自动选择时按管理端顺序逐段回退。
  const rounds = selected ? [trains] : trainPolicy ? trains.map(source => [source]) : [rail, trainFallbacks];

  const warnings = new Set();
  for (const name of selected || []) {
    if (policy?.disabled.includes(name)) warnings.add(`${name} 已禁用，无法查询`);
    else if (!status[name]?.configured) warnings.add(`${name} 未配置，无法查询`);
  }
  if (kinds.includes('flight') && !flightSources.length) warnings.add('航班没有已启用且可用的数据源，不能推断为无票');
  if (kinds.includes('train') && !trains.length) warnings.add('火车没有已启用且可用的数据源，不能推断为无票');
  const results = new Map();
  async function runTasks(tasks) {
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(2, tasks.length) }, async () => {
      while (cursor < tasks.length) {
        const task = tasks[cursor++];
        const startedAt = performance.now();
        try {
          let partial;
          const direction = task.direction === 'outbound' ? '去程' : '返程';
          let rows;
          if (task.kind === 'flight') {
            const result = await searchFlights(task, airFilters);
            rows = validOffers(result.rows);
            partial = result.partial;
            const label = status[task.provider].label;
            if (result.restricted) warnings.add(`${label} ${direction}航班访问受限，已保留部分结果`);
            else if (partial) warnings.add(`${label} ${direction}部分航班查询失败，已保留其余结果`);
            if (result.capped) warnings.add(`${label} ${direction}可能只返回部分航班，可缩小起飞时段复查，未命中不代表无票`);
          } else {
            rows = validOffers(task.provider === 'rail12306'
              ? await providers.searchRailTickets(task.from, task.to, task.day, filtersFor(task.day),
                { onPartial: part => { partial = part; } })
              : await task.fn(task.kind, task.from, task.to, task.day));
            if (partial) warnings.add(`12306 ${direction}${partial === 'direct' ? '直达' : '中转'}查询失败，不能推断为无票`);
          }
          const sameDay = rows.filter(offer => offer.departureAt.slice(0, 10) === task.day);
          if (sameDay.length !== rows.length) warnings.add(`${status[task.provider].label} 返回了其他出发日期的结果，已排除`);
          const offers = (arriveBy ? sameDay.filter(offer => arrivesBy(offer, task, arriveBy)) : sameDay).map(withDuration);
          results.set(task.key, { partial, offers: task.kind === 'train' ? filterTrains(offers, filtersFor(task.day)) : filterFlights(offers, airFilters),
            elapsedMs: Math.round(performance.now() - startedAt) });
        } catch (error) {
          results.set(task.key, { error: String(error?.message || '查询失败').slice(0, 160), restricted: error?.code === 'OTA_RESTRICTED',
            elapsedMs: Math.round(performance.now() - startedAt) });
        }
      }
    }));
  }

  const executed = [...flightSources, ...(rounds[0] || [])].flatMap(source => directions.map(direction => toTask(source, direction)));
  await runTasks(executed);
  let pending = directions;
  for (let i = 1; i < rounds.length && kinds.includes('train'); i++) {
    const previous = rounds[i - 1][0];
    pending = pending.filter(direction => {
      const result = previous && results.get(toTask(previous, direction).key);
      return !result || result.error || result.partial === 'direct'
        || ((trainPolicy || arriveBy) && rounds[i].length && !result.offers.length);
    });
    if (!pending.length) break;
    const tasks = pending.flatMap(direction => rounds[i].map(source => toTask(source, direction)));
    const legs = pending.map(item => item.direction === 'outbound' ? '去程' : '返程').join('、');
    const prior = arriveBy && previous && results.get(toTask(previous, pending[0]).key);
    if (prior && !prior.error && prior.partial !== 'direct') {
      const names = rounds[i].map(source => status[source.provider].label || source.provider).join('/');
      warnings.add(`${status[previous.provider].label || previous.provider} 未返回符合条件的火车班次，已补查${names}`);
    } else if (trainPolicy) {
      warnings.add(`${previous.provider} 火车查询未取得完整结果（${legs}），已回退 ${rounds[i][0].provider}`);
    } else {
      const names = rounds[i].map(source => source.provider === 'flyai' ? '飞猪' : '途牛').join('/');
      warnings.add(`12306 火车不可用（${legs}），${names ? '已回退' + names : '没有可用的 OTA 回退来源'}`);
    }
    await runTasks(tasks);
    executed.push(...tasks);
  }

  const ok = executed.some(task => {
    const result = results.get(task.key);
    return result && !result.error && (result.partial !== 'direct' || result.offers.length > 0);
  });
  if (!ok) warnings.add('没有可用的数据源或查询均失败，不能推断为无票');
  const output = { ok,
    query: { originCity, destination, startDate, days: spanDays, returnDate, trainNaming: naming,
      ...flightQuery,
      ...(selected ? { sources: selected } : {}), ...(oneWay ? { oneWay } : {}),
      ...(input.travelTypes !== undefined ? { travelTypes: kinds } : {}),
      ...(arriveBy ? { arriveBy } : {}),
      ...(flags ? { trainFilterFlags: flags } : {}),
      ...(trainFilters.earliestStartTime !== null ? { earliestStartTime: trainFilters.earliestStartTime } : {}),
      ...(trainFilters.latestStartTime !== null ? { latestStartTime: trainFilters.latestStartTime } : {}),
      ...(trainFilters.middleStation ? { middleStation: trainFilters.middleStation } : {}),
      ...(trainFilters.includeTransfers === false ? { includeTransfers: false } : {}),
      ...(trainFilters.showWZ ? { showWZ: true } : {}),
      ...(sortBy ? { sortBy, sortReverse } : {}) },
    returnDate, originCity,
    outboundFlights: [], returnFlights: [], outboundTrains: [], returnTrains: [],
    providerStatus: status, warnings: [] };

  for (const task of executed) {
    const result = results.get(task.key);
    if (!result) continue;
    const source = status[task.provider];
    if (result.error) {
      source.result = result.error;
      const problem = result.restricted ? '访问受限，本次结果可能不完整' : '查询失败';
      warnings.add(`${source.label} ${task.kind === 'train' ? '火车' : '航班'}${problem}`);
    } else {
      if (result.offers.length) source.result = 'ok';
      else if (!source.result) source.result = arriveBy ? '本次无匹配班次' : '本次无报价';
      const field = `${task.direction}${task.kind === 'flight' ? 'Flights' : 'Trains'}`;
      const rank = priorityRank(task.kind === 'train' ? priorities.trains : priorities.flights, task.provider);
      output[field].push(...result.offers.map(offer => ({ ...offer, sourceId: task.provider,
        ...(task.kind === 'train' && !offer.stops ? { trainCategory: trainCategory(offer.trainNumber, task.day) } : {}),
        ...(rank < 99 ? { priorityRank: rank } : {}) })));
    }
  }
  const currencies = new Set([...output.outboundFlights, ...output.returnFlights, ...output.outboundTrains, ...output.returnTrains]
    .map(offer => offer.currency).filter(Boolean));
  if (currencies.size > 1) warnings.add('报价包含多个币种，未换算汇率，不能跨币种比较或相加');

  for (const provider of new Set(executed.map(task => task.provider))) {
    const relevant = executed.filter(task => task.provider === provider).map(task => results.get(task.key)).filter(Boolean);
    if (!relevant.length) continue;
    const failed = relevant.filter(item => item.error).length;
    status[provider].error = failed === relevant.length;
    status[provider].partialError = (failed > 0 && failed < relevant.length) || relevant.some(item => item.partial);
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
  if (ok) {
    if (kinds.includes('flight') && (arriveBy || flightQuery.airlineCode || flightQuery.flightMode) && !output.outboundFlights.length) {
      warnings.add('本次未查到符合条件的航班，不能推断为无票');
    }
    if (arriveBy && kinds.includes('train') && !output.outboundTrains.length) warnings.add('本次未查到符合条件的火车，不能推断为无票');
  }
  output.warnings = [...warnings];
  return output;
}

// 仅限制外部 MCP 响应，包内 Agent 保留全部匹配项并独立控制模型上下文。
export async function searchTransport(input, credentials, providers, policy) {
  const output = await searchAllTransport(input, credentials, providers, policy);
  for (const key of ['outboundTrains', 'returnTrains']) {
    const rows = output[key];
    const sample = sampleTrains(rows);
    if (sample.length === rows.length) continue;
    output[key] = sample;
    output.summary[key].returnedCount = sample.length;
    const direction = key === 'outboundTrains' ? '去程' : '返程';
    output.warnings.push(`${direction}火车匹配 ${rows.length} 条，按排序与时段展示 ${sample.length} 条。可缩小出发时段查询其余班次。`);
  }
  return output;
}

// MCP 会同时返回文本与结构化结果。先选出关键班次，再从各小时轮流
// 取样，最后按用户原排序输出。按字节限制每个方向，避免席别明细过大。
const MAX_TRAINS = 60;
const MAX_TRAIN_BYTES = 192 * 1024;

function sampleTrains(rows) {
  if (!rows.length) return rows;
  const chosen = new Set();
  let remaining = MAX_TRAIN_BYTES - 2;
  function take(offer) {
    if (!offer || chosen.has(offer) || chosen.size >= MAX_TRAINS) return;
    const bytes = Buffer.byteLength(JSON.stringify(offer)) + 1;
    if (bytes <= remaining) {
      chosen.add(offer);
      remaining -= bytes;
    }
  }
  const byTime = [...rows].sort((a, b) => a.departureAt.localeCompare(b.departureAt));
  const priced = byTime.filter(row => row.priceComplete && Number.isFinite(row.totalPrice));
  const cheapest = new Map();
  for (const row of priced) {
    if (!cheapest.has(row.currency) || row.totalPrice < cheapest.get(row.currency).totalPrice) {
      cheapest.set(row.currency, row);
    }
  }
  take(rows[0]);
  take(byTime[0]);
  take(byTime.at(-1));
  take(priced[0]);
  take(priced.at(-1));
  for (const row of cheapest.values()) take(row);
  take(rows.reduce((best, row) => (row.durationMinutes ?? Infinity) < (best?.durationMinutes ?? Infinity) ? row : best, null));
  take(priced.find(row => row.transfer));
  for (const row of rows.slice(0, 10)) take(row);

  const hours = new Map();
  for (const row of rows) {
    const hour = row.departureAt.slice(11, 13);
    if (!hours.has(hour)) hours.set(hour, { priced: [], other: [] });
    const group = hours.get(hour);
    (row.priceComplete ? group.priced : group.other).push(row);
  }
  const queues = [...hours.values()].map(group => [...group.priced, ...group.other]);
  for (let i = 0; chosen.size < MAX_TRAINS && queues.some(queue => i < queue.length); i++) {
    for (const queue of queues) take(queue[i]);
  }
  return rows.filter(row => chosen.has(row));
}
