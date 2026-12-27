import { createRequestProviders } from '../providers.mjs';
import { sameAttraction } from '../providers/ota.mjs';
import { city, date } from './validation.mjs';

export async function searchAttractions(input, credentials = {}, providers = createRequestProviders(credentials), policy) {
  const name = city(input.city);
  if (!Array.isArray(input.places) || input.places.length > 7) throw new Error('景区列表无效');
  const places = input.places.map(place => ({ id: city(place?.id, '景区 ID'), name: city(place.name, '景区名'), visitDate: date(place.visitDate) }));
  if (new Set(places.map(p => p.id)).size !== places.length) throw new Error('景区 ID 不能重复，同一景区不同游玩日期请分别编号');
  const order = policy?.priorities.attractions;
  const status = order && providers.providerAvailability();
  const sources = order?.filter(id => status[id]?.configured);
  const query = { city: name, placeCount: places.length };
  if (sources && !sources.length) {
    return { ok: false, query, offers: [], warnings: ['门票没有已启用且可用的数据源，不能推断为无票'] };
  }
  const warnings = [];
  const found = await providers.searchAttractionProducts(name, places, sources, (source, id) => {
    warnings.push(`${source === 'flyai' ? '飞猪' : '途牛'}查询景区 ${id} 失败，不能据此推断无票`);
  });
  const rank = item => {
    const priority = sources ?? input.priorities?.attractions ?? [];
    const source = item.sourceId || (/飞猪/.test(item.provider) ? 'flyai' : /途牛/.test(item.provider) ? 'tuniu' : '');
    const index = priority.indexOf(source);
    return index < 0 ? priority.length : index;
  };
  const matches = (Array.isArray(found) ? found : []).flatMap(item => {
    if (!item?.provider || (item.price !== null && (!Number.isFinite(item.price) || item.price < 0))
        || (item.bookingUrl && !/^https:\/\//.test(item.bookingUrl))) return [];
    const candidates = places.filter(p => (item.placeId == null || item.placeId === p.id)
      && (item.requestedDate == null || item.requestedDate === p.visitDate)
      && sameAttraction(name, p.name, item.name));
    if (candidates.length !== 1) return [];
    const [place] = candidates;
    return [{ ...item, placeId: place.id, requestedName: place.name, requestedDate: place.visitDate }];
  });
  const offers = matches.sort((a, b) => rank(a) - rank(b)).slice(0, 60);
  if (matches.length > offers.length) warnings.push(`匹配 ${matches.length} 种门票，按来源顺序展示前 60 种`);
  return { ok: true, query, count: offers.length,
    pricedCount: offers.filter(offer => Number.isFinite(offer.price)).length, offers, source: 'OTA',
    ...(warnings.length ? { warnings } : {}) };
}
