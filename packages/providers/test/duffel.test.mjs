import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { searchDuffelFlights } from '../server/providers/duffel.mjs';
import { providerAvailability } from '../server/providers/status.mjs';
import { callOtaMcp } from '../server/ota/run-cli.mjs';
import { searchTransport, summarizeOffers, withDuration } from '../server/mcp-data/transport.mjs';

function response(data) { return Response.json({ data }); }
const offer = {
  id: 'offer', total_currency: 'USD', total_amount: '418.50',
  slices: [{ duration: 'PT8H40M', segments: [{
    origin: { iata_code: 'LHR' }, destination: { iata_code: 'JFK' },
    departing_at: '2027-06-01T08:10:00', arriving_at: '2027-06-01T11:50:00',
    operating_carrier: { name: 'Flight sample' },
  }] }],
};

test('Duffel 只访问地点建议和报价，保留跨时区时长，过滤已过期报价', async () => {
  const calls = [];
  const results = await searchDuffelFlights('London', 'JFK', '2027-06-01', 'test', async (url, init) => {
    calls.push(url.pathname);
    assert.equal(url.origin, 'https://api.duffel.com');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['Duffel-Version'], 'v2');
    assert.equal(init.headers.Authorization, 'Bearer test');
    if (init.method === 'GET') return response([{ name: 'London', iata_code: 'LON' }]);
    assert.deepEqual(JSON.parse(init.body).data, { slices: [{ origin: 'LON', destination: 'JFK', departure_date: '2027-06-01' }],
      passengers: [{ type: 'adult' }], cabin_class: 'economy' });
    return response({ offers: [{ ...offer, expires_at: '2000-01-01T00:00:00Z' }, offer] });
  });
  assert.deepEqual(calls, ['/places/suggestions', '/air/offer_requests']);
  assert.equal(results.length, 1);
  assert.equal(results[0].durationMinutes, 520);
  assert.equal(withDuration({ ...results[0], durationMinutes: null }).durationMinutes, null);
  assert.equal(results[0].airline, 'Flight sample');
  assert.equal(results[0].totalPrice, 418.5);
  assert.equal(summarizeOffers([...results, { ...results[0], currency: 'CNY' }]).lowestCompletePrice, null);
});

test('Duffel 含糊地点、缺币种、空金额和供应商异常不推断为有效价格', async () => {
  await assert.rejects(searchDuffelFlights('London', 'JFK', '2027-06-01', 'test',
    async () => response([{ name: 'London', iata_code: 'LON' }, { name: 'London', iata_code: 'YXU' }])), /IATA/);
  await assert.rejects(searchDuffelFlights('LHR', 'JFK', '2027-06-01', 'test',
    async () => response({ offers: [{ ...offer, total_currency: null }, { ...offer, total_amount: '' }] })), /币种/);
  await assert.rejects(searchDuffelFlights('LHR', 'JFK', '2027-06-01', 'test',
    async () => new Response('secret', { status: 403 })), /^Error: Duffel HTTP 403$/);
});

test('配置凭据仍需启用 Duffel，启用后也仅在 sources 指定时请求', async () => {
  const previous = process.env.TRAVEL_ENABLE_DUFFEL;
  try {
    delete process.env.TRAVEL_ENABLE_DUFFEL;
    assert.equal(providerAvailability({ duffel: 'test' }).duffel.configured, false);
    process.env.TRAVEL_ENABLE_DUFFEL = '1';
    assert.equal(providerAvailability({ duffel: 'test' }).duffel.configured, true);
    let calls = 0;
    const providers = { providerAvailability: () => ({ duffel: { configured: true, label: 'Duffel' } }),
      searchDuffelFlights: async () => { calls++; return []; } };
    const args = { originCity: 'LHR', destination: 'JFK', startDate: '2027-06-01', travelTypes: ['flight'] };
    await searchTransport(args, {}, providers);
    assert.equal(calls, 0);
    await searchTransport({ ...args, sources: ['duffel'] }, {}, providers);
    assert.equal(calls, 1);
  } finally {
    if (previous == null) delete process.env.TRAVEL_ENABLE_DUFFEL;
    else process.env.TRAVEL_ENABLE_DUFFEL = previous;
  }
});

test('OTA 请求只转发对应凭据，独立服务版与本地包使用相同依赖版本', async () => {
  const previous = process.env.TRAVEL_OTA_MCP_URL;
  process.env.TRAVEL_OTA_MCP_URL = 'https://example.invalid/mcp';
  try {
    for (const name of ['flyai_search_flight', 'tuniu_search_train', '']) {
      await callOtaMcp(name ? 'tools/call' : 'tools/list', { name }, {
        credentials: { flyai: 'f', tuniu: 't', dida: 'd' },
        fetchImpl: async (_, { headers, redirect }) => {
          assert.equal(redirect, 'error');
          assert.equal(headers['X-FlyAI-Key'], name.startsWith('flyai') ? 'f' : undefined);
          assert.equal(headers['X-Tuniu-Key'], name.startsWith('tuniu') ? 't' : undefined);
          assert.equal(headers['X-Dida-Key'], undefined);
          return Response.json({ id: 1, result: {} });
        },
      });
    }
  } finally {
    if (previous == null) delete process.env.TRAVEL_OTA_MCP_URL;
    else process.env.TRAVEL_OTA_MCP_URL = previous;
  }
  const deps = root => JSON.parse(readFileSync(new URL(root + 'package.json', import.meta.url))).dependencies;
  assert.deepEqual(deps('../'), { ...deps('../deploy/rail-mcp/'), ...deps('../deploy/ota-mcp/') });
});
