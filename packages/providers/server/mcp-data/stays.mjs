import { createRequestProviders } from '../providers.mjs';
import { city, date, days } from './validation.mjs';

export async function searchStays(input, credentials = {}, providers = createRequestProviders(credentials)) {
  const name = city(input.city);
  const area = input.area ? city(input.area, '区域') : '';
  const checkInDate = date(input.checkInDate);
  const stayNights = days(input.stayNights);
  const budget = input.budget === null ? null : Number.isFinite(input.budget) && input.budget > 0 ? input.budget : 600;
  const size = input.size === undefined || input.size === null ? 12 : input.size;
  if (!Number.isInteger(size) || size < 1 || size > 30) throw new Error('返回条数无效');
  const hotels = await providers.searchDidaHotels(name, area, checkInDate, stayNights, budget, size);
  return {
    ok: true,
    query: { city: name, area, checkInDate, stayNights, budget, size },
    count: hotels.length,
    pricedCount: hotels.filter(hotel => Number.isFinite(hotel?.totalPrice) && hotel?.currency).length,
    hotels,
    source: '道旅 Docker MCP',
    configured: providers.providerAvailability().dida.configured,
  };
}
