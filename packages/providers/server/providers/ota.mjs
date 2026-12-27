import { providerAvailability } from './status.mjs';

export async function searchFlyaiTransport(kind, origin, destination, date, runner) {
  if (!origin || !destination) return [];
  const { searchFlyai } = await import('../ota/flyai.mjs');
  return searchFlyai(kind, origin, destination, date, runner);
}

export async function searchTuniuTransport(kind, origin, destination, date, runner, configured = providerAvailability().tuniu.configured) {
  if (!configured || !origin || !destination) return [];
  const { searchTuniu } = await import('../ota/tuniu.mjs');
  return searchTuniu(kind, origin, destination, date, runner);
}

async function searchFlyaiAttractions(city, placeName, runner) {
  const { searchFlyaiAttractions } = await import('../ota/flyai.mjs');
  return searchFlyaiAttractions(city, placeName, runner);
}

async function searchTuniuTickets(placeName, visitDate, runner) {
  const { searchTuniuTickets } = await import('../ota/tuniu.mjs');
  return searchTuniuTickets(placeName, visitDate, runner);
}

export async function searchAttractionProducts(city, places, runner,
  tuniuConfigured = providerAvailability().tuniu.configured, sources = ['flyai', 'tuniu']) {
  const enabled = sources.filter(id => id === 'flyai' || (id === 'tuniu' && tuniuConfigured));
  const jobs = places.slice(0, 7).flatMap(place => enabled.map(sourceId => ({
    place, sourceId, promise: sourceId === 'flyai'
      ? searchFlyaiAttractions(city, place.name, runner)
      : searchTuniuTickets(place.name, place.visitDate, runner),
  })));
  const responses = await Promise.allSettled(jobs.map(job => job.promise));
  if (jobs.length && responses.every(item => item.status === 'rejected')) throw responses[0].reason;
  const canonical = name => {
    const value = String(name || '').trim();
    return (value.startsWith(city) ? value.slice(city.length) : value).replace(/(?:风景区|景区)$/, '').trim();
  };
  const matched = responses.flatMap((item, index) => item.status === 'fulfilled'
    ? item.value.filter(offer => canonical(offer.name) === canonical(jobs[index].place.name))
      .map(offer => ({ ...offer, sourceId: jobs[index].sourceId, placeId: jobs[index].place.id, requestedDate: jobs[index].place.visitDate })) : []);
  return [...new Map(matched.map(offer => [`${offer.placeId}:${offer.requestedDate}:${offer.provider}:${offer.productName}:${offer.price}`, offer])).values()];
}
