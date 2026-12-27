import { providerAvailability } from './status.mjs';

export async function searchFlyaiTransport(kind, origin, destination, date, runner, filters) {
  if (!origin || !destination) return [];
  const { searchFlyai } = await import('../ota/flyai.mjs');
  return searchFlyai(kind, origin, destination, date, runner, filters);
}

export async function searchTuniuTransport(kind, origin, destination, date, runner, configured = providerAvailability().tuniu.configured, filters) {
  if (!configured || !origin || !destination) return [];
  const { searchTuniu } = await import('../ota/tuniu.mjs');
  return searchTuniu(kind, origin, destination, date, runner, filters);
}

async function searchFlyaiAttractions(city, placeName, runner) {
  const { searchFlyaiAttractions } = await import('../ota/flyai.mjs');
  return searchFlyaiAttractions(city, placeName, runner);
}

async function searchTuniuTickets(placeName, visitDate, runner) {
  const { searchTuniuTickets } = await import('../ota/tuniu.mjs');
  return searchTuniuTickets(placeName, visitDate, runner);
}

// The query and supplier can differ by a city prefix or the generic 景区 suffix.
// Never use substring matching: 宋城 and 杭州宋城-怪街 are different attractions.
export function sameAttraction(city, requested, actual) {
  const canonical = name => {
    if (typeof name !== 'string') return '';
    const value = name.trim();
    const shortCity = city.replace(/市$/, '');
    const prefix = [shortCity + '市', shortCity].find(p => p && value.startsWith(p));
    return value.slice(prefix?.length ?? 0).replace(/(?:风景区|景区)$/, '').trim();
  };
  const key = canonical(requested);
  return !!key && key === canonical(actual);
}

export async function searchAttractionProducts(city, places, runner,
  tuniuConfigured = providerAvailability().tuniu.configured, sources = ['flyai', 'tuniu'], onFailure) {
  const enabled = sources.filter(id => id === 'flyai' || (id === 'tuniu' && tuniuConfigured));
  const jobs = places.slice(0, 7).flatMap(place => enabled.map(sourceId => ({
    place, sourceId, promise: sourceId === 'flyai'
      ? searchFlyaiAttractions(city, place.name, runner)
      : searchTuniuTickets(place.name, place.visitDate, runner),
  })));
  const responses = await Promise.allSettled(jobs.map(job => job.promise));
  if (jobs.length && responses.every(item => item.status === 'rejected')) throw responses[0].reason;
  const matched = responses.flatMap((item, index) => {
    const { place, sourceId } = jobs[index];
    if (item.status === 'rejected') {
      onFailure?.(sourceId, place.id);
      return [];
    }
    return item.value.filter(offer => sameAttraction(city, place.name, offer.name))
      .map(offer => ({ ...offer, sourceId, placeId: place.id, requestedDate: place.visitDate }));
  });
  const identity = o => JSON.stringify([o.placeId, o.requestedDate, o.sourceId, o.id, o.productName, o.price, o.priceDate]);
  return [...new Map(matched.map(offer => [identity(offer), offer])).values()];
}
