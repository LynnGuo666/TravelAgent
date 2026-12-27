// Explicit browser check only. Run after building console. On macOS request
// permission for the browser launch outside Codex Seatbelt before execution.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../deploy/travel-data-mcp/server.mjs';

const server = createServer();
const sample = {
  travel_search_stays: {
    ok: true, configured: true, count: 2, pricedCount: 1, query: { checkInDate: '2027-01-05', stayNights: 2, budget: null, size: 5 },
    hotels: [
      { id: 'sample', name: '示例酒店', checkInDate: '2027-01-05', stayNights: 2, priceComplete: true,
        nightlyPrice: 108.5, totalPrice: 217, currency: 'CNY', priceBasis: '2 晚总价' },
      { id: 'wrong-day', name: '日期不符', checkInDate: '2027-01-07', stayNights: 2, priceComplete: true,
        nightlyPrice: 150, totalPrice: 300, currency: 'CNY' },
    ],
  },
  travel_search_attractions: {
    ok: true, count: 1, pricedCount: 1,
    offers: [{ id: 'sample', name: '杭州宋城', productName: '演出票', price: 458, currency: 'CNY',
      requestedDate: '2027-01-05', priceDate: '2027-01-15', startingPrice: true, priceComplete: false }],
  },
  travel_map_reverse_geocode: { ok: true, provider: 'OpenStreetMap', coordinateSystem: 'WGS-84', address: '示例站点' },
  travel_map_directions: { ok: true, provider: 'OpenStreetMap', coordinateSystem: 'WGS-84', mode: 'transit',
    estimated: true, durationMinutes: 32, distanceMeters: null, warnings: ['输入坐标系未确认，请核对位置。'] },
  travel_trip_discover: { ok: false, available: false, tools: [], warnings: ['Trip.com 暂未开放所需搜索工具。'] },
};
const errors = [];
const mapInputs = [];
process.env.TRAVEL_MCP_TOKEN = 'console-local-check';
let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 920 } });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== '/api/call') return route.continue();
    const { tool, args } = request.postDataJSON();
    if (tool.startsWith('travel_map_')) mapInputs.push(args);
    assert.ok(sample[tool], 'Unexpected tool: ' + tool);
    assert.equal(request.headers().authorization, 'Bearer console-local-check');
    return route.fulfill({ json: { ok: true, tool, args, status: 200, tookMs: 20, responseBytes: 1024, json: sample[tool] } });
  });
  await page.goto(origin);
  await page.getByLabel('网关访问令牌').fill('console-local-check');
  await page.getByRole('button', { name: '连接' }).click();
  const tab = name => page.getByRole('tab', { name, exact: true }).click();
  const submit = () => page.getByRole('button', { name: '运行', exact: true }).click();
  const text = value => page.getByText(value, { exact: true }).first().waitFor();
  await tab('酒店');
  await page.locator('#checkInDate').fill('2027-01-05');
  await page.locator('#stayNights').fill('2');
  await submit();
  await text('每晚参考价');
  await text('CNY 108.5');
  await text('2 晚总价');
  await text('CNY 217');
  await text('总价待核');
  assert.equal(await page.getByText('CNY 300', { exact: true }).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await tab('门票');
  await submit();
  await text('起价');
  await text('2027-01-05');
  await text('2027-01-15');
  await text('需核实当日价格');
  const checkWidth = async panel => {
    const overflow = await page.evaluate(() => {
      if (document.documentElement.scrollWidth <= innerWidth) return [];
      return Array.from(document.body.querySelectorAll('*'))
        .filter(node => node.getBoundingClientRect().right > innerWidth && !node.closest('table'))
        .map(node => [node.tagName, node.getAttribute('data-slot'), node.offsetWidth, node.className]).slice(0, 5);
    });
    assert.deepEqual(overflow, [], panel + ' has horizontal overflow');
  };
  await checkWidth('门票');
  await tab('Trip.com');
  await page.getByRole('button', { name: '检查可用工具' }).click();
  await text('Trip.com 暂未开放所需搜索工具。');
  assert.equal(await page.getByRole('button', { name: '查询', exact: true }).count(), 0);
  await checkWidth('Trip.com');
  for (const panel of ['交通', '酒店', '地点', '地图', '来源与配额']) {
    await tab(panel);
    await checkWidth(panel);
  }
  await tab('地图');
  const choose = async (id, name) => {
    await page.locator('#' + id).click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await choose('mapAction', '逆地理编码');
  await page.locator('#mapLat').fill('');
  await submit();
  await page.getByText(/请填写有效的纬度/).waitFor();
  await page.locator('#mapLat').fill('22.539');
  await choose('mapCoordinateSystem', 'WGS-84');
  await choose('mapProvider', '高德');
  await submit();
  await page.getByText(/输入坐标系与供应商不匹配/).waitFor();
  assert.equal(mapInputs.length, 0);
  await choose('mapProvider', '自动选择');
  await submit();
  await text('示例站点');
  await page.getByRole('link', { name: '© OpenStreetMap contributors' }).waitFor();
  assert.equal(mapInputs[0].coordinateSystem, 'WGS-84');
  await choose('mapAction', '路线');
  await choose('mapMode', '公交');
  await submit();
  await text('估算');
  await text('输入坐标系未确认，请核对位置。');
  assert.equal(mapInputs[1].coordinateSystem, undefined);
  await checkWidth('路线');
  await choose('mapAction', '逆地理编码');
  assert.equal(await page.locator('#mapCoordinateSystem').innerText(), 'WGS-84');
  assert.deepEqual(errors, []);
  console.log('Console: authentication, hotel totals, date-specific ticket warnings, map coordinates, mobile layout and Trip availability passed.');
} finally {
  await browser?.close();
  server.close();
}
