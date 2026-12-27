import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMapkitSample } from '../scripts/mapkit-sample.mjs';

const response = (id, result) => JSON.stringify({ jsonrpc: '2.0', id, result });
const data = point => response(3, { content: [{ type: 'text', text: JSON.stringify({
  coordinateSystem: 'GCJ-02（测试）', results: [{ name: '外滩', ...point }],
}) }] });
const init = response(1, { serverInfo: { name: 'mapkit-mcp' } });
const list = response(2, { tools: ['mapkit_geocode', 'mapkit_reverse_geocode', 'mapkit_search_places', 'mapkit_directions'].map(name => ({ name })) });
const result = data({ latitude: 31.24, longitude: 121.49 });
const run = (...lines) => checkMapkitSample({ status: 0, stdout: lines.join('\n') });

test('MapKit 自检必须收到初始化、工具清单和位于上海的真实格式地点', () => {
  assert.deepEqual(run(init, list, result), { coordinateSystem: 'GCJ-02' });
  for (const input of [[], [init, list], [init, result], [init, list, result, result],
    [init, list, data({ latitude: null, longitude: null })], [init, list, data({ latitude: 30, longitude: 120 })],
    [init, list, response(3, { isError: true })]]) assert.throws(() => run(...input));
  assert.throws(() => checkMapkitSample({ status: 1, stdout: '' }), /异常退出/);
  assert.throws(() => checkMapkitSample({ error: { code: 'ETIMEDOUT' } }), /超时/);
});
