import { createRequestProviders } from '../providers.mjs';
import { city, date } from './validation.mjs';

export async function searchAttractions(input, credentials = {}, providers = createRequestProviders(credentials), policy) {
  const name = city(input.city);
  if (!Array.isArray(input.places) || input.places.length > 7) throw new Error('景区列表无效');
  const places = input.places.map(place => ({ id: city(place.id, '景区 ID'), name: city(place.name, '景区名'), visitDate: date(place.visitDate) }));
  const order = policy?.priorities.attractions;
  const status = order && providers.providerAvailability();
  const sources = order?.filter(id => status[id]?.configured);
  const query = { city: name, placeCount: places.length };
  if (sources && !sources.length) {
    return { ok: false, query, offers: [], warnings: ['门票没有已启用且可用的数据源，不能推断为无票'] };
  }
  const found = await providers.searchAttractionProducts(name, places, sources);
  const names = new Set(places.map(place => place.name));
  const rank = item => {
    const priority = sources ?? input.priorities?.attractions ?? [];
    const source = item.sourceId || (/飞猪/.test(item.provider) ? 'flyai' : /途牛/.test(item.provider) ? 'tuniu' : '');
    const index = priority.indexOf(source);
    return index < 0 ? priority.length : index;
  };
  const offers = (Array.isArray(found) ? found : []).filter(item => item?.provider && names.has(item.name)
    && (item.price === null || (Number.isFinite(item.price) && item.price >= 0))
    && (!item.bookingUrl || /^https:\/\//.test(item.bookingUrl))).sort((a, b) => rank(a) - rank(b)).slice(0, 60);
  return { ok: true, query, count: offers.length,
    pricedCount: offers.filter(offer => Number.isFinite(offer.price)).length, offers, source: 'OTA Docker MCP' };
}
