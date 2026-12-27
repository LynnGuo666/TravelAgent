import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDidaHotels } from '../server/providers/dida.mjs';

function hotel(message, lowestPrice = 108.5, nights = 2) {
  return normalizeDidaHotels([{ hotelId: 1, price: { lowestPrice, hasPrice: true, currency: 'CNY', message } }], nights)[0];
}

test('道旅仅有间夜参考价时不乘晚数，金额、币种或总价文案矛盾时保持待核', () => {
  for (const message of [
    '查价成功。', '1.2晚总价：217CNY', '-2晚总价：217CNY',
    '2晚总价：217CNY起', '预计2晚总价：217CNY',
    '2晚总价：217CNY（约100CNY/晚）', '2晚总价：217CNY（约108.5USD/晚）',
    '2晚总价：217CNY，2晚总价：800CNY', '2晚总价：217CNY，3晚总价：325.5CNY',
    '2晚总价：217CNY' + ' '.repeat(450) + '实际2晚总价：800CNY',
  ]) {
    const result = hotel(message);
    assert.equal(result.totalPrice, null, message);
    assert.equal(result.priceComplete, false);
    assert.equal(result.nightlyPrice, 108.5);
    assert.match(result.priceBasis, /每晚参考价/);
  }
});

test('道旅保留唯一完整报价，允许每晚参考价按分四舍五入，核对原始每晚说明', () => {
  assert.equal(hotel('查价成功。2晚总价：1,883CNY（约941.5CNY/晚）', 941.5).totalPrice, 1883);
  assert.equal(hotel('查价成功。2晚总价：2,822CNY（约1,411CNY/晚）', '1,411').totalPrice, 2822);
  assert.equal(hotel('3 晚总价: 100.00 CNY (约 33.33 CNY / 晚)', 33.33, 3).totalPrice, 100);
  assert.equal(hotel('3晚总价：100.01CNY', 33.33, 3).totalPrice, null);
  assert.equal(hotel('查价成功。', 130, 1).totalPrice, 130);
  assert.equal(hotel('1晚总价：130CNY', 130, 1).totalPrice, 130);
  assert.equal(hotel('1晚总价：131CNY', 130, 1).totalPrice, null);
  assert.equal(hotel('最低130CNY起', 130, 1).totalPrice, null);
});

test('道旅结构化间夜价拒绝异常分隔符和不能安全精确到分的数字', () => {
  for (const invalid of ['10 8.50', '1,08.5', '108.500', 1e18]) {
    const result = hotel('2晚总价：217CNY', invalid);
    assert.equal(result.hasPrice, false);
    assert.equal(result.nightlyPrice, null);
    assert.equal(result.totalPrice, null);
  }
});
