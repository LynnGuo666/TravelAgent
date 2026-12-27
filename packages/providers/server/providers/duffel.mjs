import { recordUsage } from './usage.mjs';
import { assertQuota } from '../quota.mjs';
import { controllerFor } from './http-client.mjs';

function minutes(iso) {
  const match = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!match) return null;
  return Number(match[1] || 0) * 1440 + Number(match[2] || 0) * 60
    + Number(match[3] || 0) + Math.round(Number(match[4] || 0) / 60) || null;
}

function flag(value) { return value === true || value === 'true' ? true : value === false || value === 'false' ? false : null; }

function policy(value) {
  if (!value || typeof value !== 'object') return null;
  return { allowed: flag(value.allowed), penaltyAmount: value.penalty_amount == null ? null : Number(value.penalty_amount), penaltyCurrency: value.penalty_currency || null };
}

export function normalizeDuffelOffers(offers, originCity, destinationCity) {
  if (!Array.isArray(offers)) return [];
  return offers.slice(0, 30).map(offer => {
    if (!offer || typeof offer !== 'object') return null;
    const slice = offer.slices?.[0];
    const segments = slice?.segments || [];
    if (!Array.isArray(segments) || !segments.length || segments.some(segment => !segment)) return null;
    if (!/^[A-Z]{3}$/.test(offer.total_currency) || !/^\d+(?:\.\d+)?$/.test(String(offer.total_amount))) return null;
    const flightSegments = segments.map(segment => {
      const passenger = segment.passengers?.[0];
      const bags = passenger?.baggages;
      const count = type => Array.isArray(bags) ? bags.filter(bag => bag.type === type).reduce((sum, bag) => sum + (Number(bag.quantity) || 0), 0) : null;
      const amenities = passenger?.cabin?.amenities;
      return {
        marketingCarrier: segment.marketing_carrier?.name || null,
        marketingCarrierCode: segment.marketing_carrier?.iata_code || null,
        flightNumber: segment.marketing_carrier_flight_number == null ? null : `${segment.marketing_carrier?.iata_code || ''}${segment.marketing_carrier_flight_number}`,
        operatingCarrier: segment.operating_carrier?.name || null,
        operatingCarrierCode: segment.operating_carrier?.iata_code || null,
        operatingFlightNumber: segment.operating_carrier_flight_number == null ? null : `${segment.operating_carrier?.iata_code || ''}${segment.operating_carrier_flight_number}`,
        aircraftModel: segment.aircraft?.name || null, aircraftCode: segment.aircraft?.iata_code || null,
        cabinClass: passenger?.cabin_class_marketing_name || passenger?.cabin_class || null,
        mealIncluded: null,
        departureAirport: segment.origin?.name || null, departureCode: segment.origin?.iata_code || null, departureTerminal: segment.origin_terminal || null,
        arrivalAirport: segment.destination?.name || null, arrivalCode: segment.destination?.iata_code || null, arrivalTerminal: segment.destination_terminal || null,
        departureAt: segment.departing_at || null, arrivalAt: segment.arriving_at || null, durationMinutes: minutes(segment.duration),
        baggage: { carryOnPieces: count('carry_on'), checkedPieces: count('checked'), weightKg: null },
        amenities: amenities ? { wifi: flag(amenities.wifi?.available), wifiCost: amenities.wifi?.cost || null,
          power: flag(amenities.power?.available), seatType: amenities.seat?.type || null, legroom: amenities.seat?.legroom || null,
          seatPitchInches: amenities.seat?.pitch || null } : null,
      };
    });
    const first = flightSegments[0];
    const last = flightSegments.at(-1);
    const fareBags = first.baggage;
    return {
      id: offer.id, provider: 'Duffel', airline: first.operatingCarrier || first.marketingCarrier || '', airlineCode: first.operatingCarrierCode || first.marketingCarrierCode,
      flightNumber: flightSegments.map(segment => segment.flightNumber).filter(Boolean).join(' · '), flightSegments,
      departureAt: first.departureAt || '', arrivalAt: last.arrivalAt || '',
      durationMinutes: minutes(slice.duration) ?? (segments.length === 1 ? first.durationMinutes : null),
      origin: first.departureCode || null, destination: last.arrivalCode || null,
      stops: Math.max(0, segments.length - 1), totalPrice: offer.total_amount == null ? null : Number(offer.total_amount), currency: offer.total_currency || null,
      priceComplete: true, priceBasis: '1 位成人单程总价', fareBrand: slice?.fare_brand_name || null,
      basePrice: offer.base_amount == null ? null : Number(offer.base_amount), taxAmount: offer.tax_amount == null ? null : Number(offer.tax_amount),
      changePolicy: policy(offer.conditions?.change_before_departure), refundPolicy: policy(offer.conditions?.refund_before_departure),
      mealIncluded: null, baggage: fareBags, expiresAt: offer.expires_at,
    };
  }).filter(flight => flight && Number.isFinite(flight.totalPrice));
}

// Only the official place lookup and offer request are used here. An offer
// request is a search, never an order, hold or payment.
async function request(path, key, fetchImpl, data) {
  assertQuota('duffel');
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(new URL(path, 'https://api.duffel.com/'), {
      method: data ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + key, 'Duffel-Version': 'v2', Accept: 'application/json',
        ...(data ? { 'Content-Type': 'application/json' } : {}) },
      redirect: 'error', signal: controllerFor(data ? 15000 : 7000),
      ...(data ? { body: JSON.stringify({ data }) } : {}),
    });
    if (!response.ok) throw new Error('Duffel HTTP ' + response.status);
    const payload = await response.json();
    const rows = data ? payload?.data?.offers : payload?.data;
    if (!Array.isArray(rows)) throw new Error('Duffel 返回格式不正确');
    recordUsage('duffel', { ok: true, ms: Date.now() - startedAt, count: rows.length });
    return rows;
  } catch (error) {
    // Never echo response data or headers into user-visible errors or usage logs.
    const message = /^Duffel (?:HTTP \d{3}|返回格式不正确)$/.test(error?.message) ? error.message : 'Duffel 请求失败';
    recordUsage('duffel', { ok: false, ms: Date.now() - startedAt, error: message });
    throw new Error(message);
  }
}

async function resolveCode(name, key, fetchImpl) {
  if (/^[A-Z]{3}$/.test(name)) return name;
  const places = await request('places/suggestions?query=' + encodeURIComponent(name), key, fetchImpl);
  const exact = value => typeof value === 'string' && value.trim().toLowerCase() === name.toLowerCase();
  const matches = new Set();
  for (const place of places) {
    const code = exact(place?.name) || exact(place?.iata_code) ? place.iata_code
      : exact(place?.city_name) || exact(place?.city?.name) ? place.iata_city_code ?? place.city?.iata_code : null;
    if (/^[A-Z]{3}$/.test(code)) matches.add(code);
  }
  if (matches.size !== 1) throw new Error('Duffel 无法唯一确认地点，请提供三位大写 IATA 代码');
  return [...matches][0];
}

export async function searchDuffelFlights(originCity, destinationCity, date, key = process.env.DUFFEL_API_KEY, fetchImpl = fetch) {
  if (!key || originCity === destinationCity) return [];
  const origin = await resolveCode(originCity, key, fetchImpl);
  const destination = await resolveCode(destinationCity, key, fetchImpl);
  if (origin === destination) throw new Error('起降地点对应相同 IATA 代码，请核实');
  const offers = await request('air/offer_requests?return_offers=true&supplier_timeout=10000', key, fetchImpl, {
    slices: [{ origin, destination, departure_date: date }], passengers: [{ type: 'adult' }], cabin_class: 'economy',
  });
  const current = offers.filter(offer => !offer?.expires_at || Date.parse(offer.expires_at) > Date.now());
  if (offers.length && !current.length) throw new Error('Duffel 报价已过期或有效期异常，请重新查询');
  const normalized = normalizeDuffelOffers(current, originCity, destinationCity);
  if (current.length && !normalized.length) throw new Error('Duffel 未提供可核实的金额、币种和航段');
  return normalized;
}
