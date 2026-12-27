import test from 'node:test';
import assert from 'node:assert/strict';
import { numeric, parseCoordinate, parseCoordinateSystem } from '../server/providers/coordinates.mjs';

test('坐标仅接受有限数和十进制数字串，双轴共同检查', () => {
  for (const invalid of [null, undefined, '', ' ', true, false, NaN, Infinity, [], [1], {}, '0x10', '1e309', '10 km']) {
    assert.equal(numeric(invalid), null);
    assert.equal(parseCoordinate(invalid, 120), null);
    assert.equal(parseCoordinate(30, invalid), null);
  }
  assert.equal(parseCoordinate(90.001, 0), null);
  assert.equal(parseCoordinate(0, -180.01), null);
  assert.deepEqual(parseCoordinate(' -90 ', '180'), { lat: -90, lng: 180 });
  assert.deepEqual(parseCoordinate('3.1e1', 0), { lat: 31, lng: 0 });
  assert.deepEqual(parseCoordinate('0', '+.125'), { lat: 0, lng: 0.125 });
});

test('只标准化明确提供的坐标系，拒绝缺失、不支持和有歧义的标注', () => {
  for (const value of ['gcj02', ' GCJ-02 ', 'GCJ02']) assert.equal(parseCoordinateSystem(value), 'GCJ-02');
  for (const value of ['wgs84', ' WGS-84 ', 'WGS84']) assert.equal(parseCoordinateSystem(value), 'WGS-84');
  for (const value of ['GCJ-02/WGS-84', 'BD-09', '高德', '', null, {}]) assert.equal(parseCoordinateSystem(value), null);
});
