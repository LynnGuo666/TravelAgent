import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeNominatimReverse } from '../server/providers/osm.mjs';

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
