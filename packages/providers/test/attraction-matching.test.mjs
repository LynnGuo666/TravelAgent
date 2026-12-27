import test from 'node:test';
import assert from 'node:assert/strict';
import { searchAttractions } from '../server/mcp-data/attractions.mjs';
import { searchAttractionProducts } from '../server/providers/ota.mjs';

const first = { id: 'a', name: '宋城', visitDate: '2027-01-05' };
const second = { ...first, id: 'b', visitDate: '2027-01-06' };
const input = { city: '杭州市', places: [first, second] };
const tuniu = { scenicName: '杭州宋城', resName: '双人票', startPrice: 499, departsDate: '2027-01-15', scenicId: 7 };
const flyai = { id: 8, name: '杭州宋城风景区', latitude: 30.2, longitude: 120.1, ticketInfo: { ticketName: '普通票', price: 200 } };
const poi = (...itemList) => ({ status: 0, data: { itemList, coordinateSystem: 'wgs84' } });
const withRunner = runner => ({
  searchAttractionProducts: (city, places, sources, fail) =>
    searchAttractionProducts(city, places, runner, true, sources, fail),
});

test('门票在两层匹配中保留真实景区名，按游玩日期分组，子景点及异地同名商品不串入', async () => {
  const result = await searchAttractions(input, {}, withRunner(async binary => binary === 'flyai'
    ? poi(null, flyai, { ...flyai, name: '杭州宋城-怪街' })
    : { tickets: [null, tuniu, { ...tuniu, scenicName: '三亚宋城' }] }));
  assert.deepEqual(result.offers.map(o => [o.placeId, o.requestedDate, o.name, o.requestedName]), [
    ['a', '2027-01-05', '杭州宋城风景区', '宋城'], ['a', '2027-01-05', '杭州宋城', '宋城'],
    ['b', '2027-01-06', '杭州宋城风景区', '宋城'], ['b', '2027-01-06', '杭州宋城', '宋城'],
  ]);
  assert.equal(result.offers[0].coordinateSystem, 'WGS-84');
  assert.equal(result.offers[1].providerPlaceId, '7');
  assert.equal(result.offers[1].priceDate, '2027-01-15');
  assert.ok(result.offers.every(o => !o.priceComplete));
});

test('同名多日缺少标识、标识和查询日冲突、空泛景区名不匹配，重复 ID 在查询前拒绝', async () => {
  const row = { name: '宋城', price: 10, provider: '测试' };
  const provider = { searchAttractionProducts: () => [row, { ...row, placeId: 'a', requestedDate: second.visitDate },
    { ...row, placeId: 'unknown' }, { ...row, name: '杭州景区' }, { ...row, placeId: 'b' }] };
  const result = await searchAttractions({ ...input, places: [...input.places, { ...first, id: 'c', name: '景区' }] }, {}, provider);
  assert.deepEqual(result.offers.map(o => o.placeId), ['b']);
  await assert.rejects(searchAttractions({ ...input, places: [first, { ...second, id: 'a' }] }, {}, {
    searchAttractionProducts: () => assert.fail('不得向供应商发送重复 ID'),
  }), /ID 不能重复/);
});

test('未返回有效坐标时保留门票，部分供应商失败时向调用方提示缺口且隐藏原始错误', async () => {
  const result = await searchAttractions({ ...input, places: [first] }, {}, withRunner(async binary => {
    if (binary === 'tuniu') throw new Error('不可显示的原始响应');
    return poi({ ...flyai, longitude: 300, ticketInfo: { price: 0 } });
  }));
  assert.equal(result.offers[0].price, 0);
  assert.equal(result.offers[0].priceComplete, false);
  assert.equal(result.offers[0].lat, undefined);
  assert.equal(result.offers[0].coordinateSystem, undefined);
  assert.match(result.warnings[0], /途牛.*失败/);
  assert.doesNotMatch(JSON.stringify(result), /原始响应/);
});
