import { createRequestProviders } from '../providers.mjs';
import { city, date, days } from './validation.mjs';

export async function searchStays(input, credentials = {}, providers = createRequestProviders(credentials)) {
  const name = city(input.city);
  const area = input.area ? city(input.area, '区域') : '';
  const checkInDate = date(input.checkInDate);
  const stayNights = days(input.stayNights);
  const budget = input.budget ?? null;
  if (budget !== null && (!Number.isFinite(budget) || budget <= 0)) throw new Error('每晚预算无效');
  const size = input.size === undefined || input.size === null ? 12 : input.size;
  if (!Number.isInteger(size) || size < 1 || size > 30) throw new Error('返回条数无效');
  const hotels = await providers.searchDidaHotels(name, area, checkInDate, stayNights, budget, size);
  const configured = providers.providerAvailability().dida.configured;
  return {
    ok: configured,
    ...(configured ? {} : { warnings: ['道旅未配置，无法查询酒店，不能据此判断无房'] }),
    query: { city: name, area, checkInDate, stayNights, budget, size },
    count: hotels.length,
    pricedCount: hotels.filter(hotel => Number.isFinite(hotel?.totalPrice) && hotel?.currency).length,
    hotels,
    source: '道旅 RollingGo', configured,
  };
}
