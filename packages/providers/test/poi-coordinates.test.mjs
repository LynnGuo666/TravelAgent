import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces } from '../server/mcp-data/places.mjs';
import { normalizeDidaHotels } from '../server/providers/dida.mjs';

const entry = (latitude, longitude, coordinateSystem) =>
  ({ id: '1', hotelId: 1, name: '测试位置', latitude, longitude, coordinateSystem });
const places = (itemList, data = {}, root = {}) => searchPlaces({ city: '杭州' }, {},
  async () => ({ status: 0, ...root, data: { itemList, ...data } }));
const broken = [[null, null], ['', 110], ['  ', 110], [30, undefined], [[], 110], [false, 0],
  [23, [122]], [-90.1, 115], [0, 180.1], [35, Infinity], [NaN, 110]].map(pair => entry(...pair));

test('飞猪不把缺失和越界坐标塞进地图，保留单轴为零的真实坐标', async () => {
  const result = await places([null, ...broken, entry(0, '-44.50'), entry('51.4', 0)]);
  assert.equal(result.count, 2);
  assert.deepEqual(result.places.map(p => [p.lat, p.lng]), [[0, -44.5], [51.4, 0]]);
  assert.ok(result.places.every(p => !Object.hasOwn(p, 'coordinateSystem')));
  assert.match(result.warnings[0], /^11 个地点缺少有效坐标/);
  assert.match(result.warnings[1], /未确认坐标系/);
});

test('飞猪保留明确的坐标系，逐条标注优先，未知制式不受批次默认值污染', async () => {
  const result = await places([entry(30, 120), entry(30, 120, 'wgs84'), entry(30, 120, 'BD-09')],
    { coordinateSystem: 'GCJ02' });
  assert.deepEqual(result.places.map(p => p.coordinateSystem), ['GCJ-02', 'WGS-84', undefined]);
  const top = await places([entry(30, 120)], {}, { coordinateSystem: 'WGS-84' });
  assert.equal(top.places[0].coordinateSystem, 'WGS-84');
  assert.ok(!top.warnings);
});

test('飞猪缺少列表和返回空列表的含义分开处理', async () => {
  await assert.rejects(places(null), /缺少列表/);
  assert.deepEqual((await places([])).places, []);
});

test('道旅按官方契约标注 WGS-84，显式响应覆盖默认值，不把未知标注当作 WGS-84', () => {
  const hotels = normalizeDidaHotels([entry('-0.3', 0), entry(0, -71), entry(31, 120, 'GCJ02'), entry(31, 120, 'other')]);
  assert.deepEqual(hotels.map(h => [h.lat, h.lng, h.coordinateSystem]), [
    [-0.3, 0, 'WGS-84'], [0, -71, 'WGS-84'], [31, 120, 'GCJ-02'], [31, 120, undefined],
  ]);
  assert.equal(normalizeDidaHotels([entry(30, 120)], 1, 'GCJ-02')[0].coordinateSystem, 'GCJ-02');
});

test('道旅缺失任一坐标时保留报价，但整对坐标和坐标系都不作为证据', () => {
  const price = { lowestPrice: 108.5, currency: 'CNY', hasPrice: true, message: '2晚总价：217CNY' };
  const hotels = normalizeDidaHotels(broken.map(row => ({ ...row, price })), 2);
  assert.equal(hotels.length, broken.length);
  for (const hotel of hotels) {
    assert.equal(hotel.lat, null);
    assert.equal(hotel.lng, null);
    assert.ok(!Object.hasOwn(hotel, 'coordinateSystem'));
    assert.equal(hotel.totalPrice, 217);
  }
});
