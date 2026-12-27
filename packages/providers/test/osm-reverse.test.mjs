import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeNominatimReverse, reverseGeocode } from '../server/providers/osm.mjs';
import { callLocalTool } from '../server/tools.mjs';

const env = 'TRAVEL_NOMINATIM_URL';
const input = { provider: 'osm', lat: 30.25, lng: 120.13, coordinateSystem: 'WGS-84' };
const query = () => callLocalTool('travel_map_reverse_geocode', input);
function configure(t, value) {
  const previous = process.env[env];
  t.after(() => {
    if (previous === undefined) delete process.env[env];
    else process.env[env] = previous;
  });
  process.env[env] = value;
}

test('OSM 反查拒绝错误、空白、非文本字段与仅回显的坐标', () => {
  for (const payload of [null, {}, [], { display_name: ' ' }, { display_name: '30.25, 120.13' },
    { display_name: {}, address: { state: [], road: 42, city: '  ' } },
    { address: { house_number: '310' } }]) {
    assert.throws(() => normalizeNominatimReverse(payload, 30.25, 120.13), /没有返回可用的地址/);
  }
  assert.throws(() => normalizeNominatimReverse({ error: 'private response', display_name: '残留地址' }),
    { message: 'Nominatim 反查未成功' });
});

test('OSM 反查保留来源和近似位置提示，优先使用完整地址并兼容地址分项', () => {
  const address = { state: '浙江省', city: '  ', town: '杭州市 ', city_district: '西湖区', road: '北山街' };
  const value = normalizeNominatimReverse({ display_name: ' 北山街，杭州市 ', address });
  assert.equal(value.address, '北山街，杭州市');
  assert.equal(value.components.city, '杭州市');
  assert.equal(value.coordinateSystem, 'WGS-84');
  assert.match(value.attribution, /OpenStreetMap contributors/);
  assert.match(value.warnings[0], /附近/);
  assert.equal(normalizeNominatimReverse({ address }).address, '浙江省杭州市西湖区北山街');
});

test('OSM 反查默认关闭，非法服务地址和坐标不会外发', async t => {
  configure(t, '');
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(query(), /未启用 OSM 地址反查/);
  for (const bad of ['private', 'http://example.test/private', 'http://localhost.example.test',
    'https://private@example.test/', 'https://example.test?private', 'https://example.test#private']) {
    process.env[env] = bad;
    await assert.rejects(query(), error => /TRAVEL_NOMINATIM_URL/.test(error.message) && !error.message.includes('private'));
  }
  await assert.rejects(reverseGeocode(null, 120), /坐标无效/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('OSM 单点反查限制并发与频率，成功结果按服务与坐标短期缓存', async t => {
  configure(t, 'http://127.0.0.1:8080/geocoding/');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 10000;
  t.mock.method(performance, 'now', () => now);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ display_name: '测试地址' }));
  const pending = query();
  await assert.rejects(query(), /每秒最多一次/);
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.inputCoordinateSystem, 'WGS-84');
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url.pathname, '/geocoding/reverse');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    'accept-language': 'zh-CN', format: 'jsonv2', lat: '30.25', lon: '120.13',
  });
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.match(options.headers['User-Agent'], /TravelAgent/);
  result.components.city = '用户已修改';
  assert.equal((await query()).components.city, null);
  now += 999;
  await assert.rejects(reverseGeocode(30.26, 120.13), /每秒最多一次/);
  assert.equal(fetch.mock.callCount(), 1);
  now++;
  process.env[env] = 'https://another.test/reverse';
  await query();
  assert.equal(fetch.mock.calls[1].arguments[0].pathname, '/reverse');
  now += 59999;
  t.mock.timers.tick(59999);
  await query();
  assert.equal(fetch.mock.callCount(), 2);
  now++;
  t.mock.timers.tick(1);
  await query();
  assert.equal(fetch.mock.callCount(), 3);
});

test('OSM 反查不重试、不缓存错误，也不转发上游原文或服务地址', async t => {
  configure(t, 'https://private.test/');
  let now = 100000;
  t.mock.method(performance, 'now', () => now);
  const cases = [
    [() => new Response('private', { status: 429 }), /HTTP 429/],
    [() => new Response('private'), /响应格式无效/],
    [() => Response.json({ error: 'private' }), /反查未成功/],
    [() => { throw new TypeError('private'); }, /连接失败/],
    [() => { throw new DOMException('private', 'TimeoutError'); }, /反查超时/],
  ];
  let next;
  const fetch = t.mock.method(globalThis, 'fetch', async () => next());
  for (const [index, [response, expected]] of cases.entries()) {
    now += 1000;
    next = response;
    await assert.rejects(query(), error => expected.test(error.message) && !error.message.includes('private'));
    assert.equal(fetch.mock.callCount(), index + 1);
  }
});
