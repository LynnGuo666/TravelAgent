# @travel/providers

提供 10 个只读查询工具。主应用直接引入该包即可使用，独立网关、调试台和 stdio 均为可选入口。查询不会预订、下单或支付。默认安装方式是在工作区根目录运行 `pnpm install`，需要 Node.js 22.12 或更新版本。

## 在 Agent 内调用

```js
import { createProviders } from '@travel/providers'

const tools = createProviders()
const transport = tools.find(tool => tool.name === 'travel_search_transport')
const result = await transport.execute({
  originCity: '上海',
  destination: '杭州',
  startDate: departureDate,
  travelTypes: ['train'],
  oneWay: true,
  sources: ['rail12306'],
  arriveBy: '15:00',
  includeTransfers: false,
}, AbortSignal.timeout(45_000))
```

- 工具实现 `@travel/domain` 的 `Tool` 接口。使用 `inputSchema` 获取参数。以 `queriedAt` 标识查询时间。遇到 `ok: false`、`warnings`、部分失败或调用异常时，保留来源与失败原因，不能推断为无票。
- 本地默认从宿主进程读环境变量，可传 `createProviders({ credentials: { tuniu, dida, flyai, amap, duffel } })` 为本次工具集覆盖。传 `baseUrl: null` 强制本地执行。默认超时 90 秒，可传 `timeoutMs` 覆盖。
- 设置 `TRAVEL_MCP_BASE` 或传 `baseUrl` 切换到可信 HTTP 网关，路径可包含末尾的 `/mcp`。客户端使用 `TRAVEL_MCP_TOKEN` 或 `gatewayToken`，供应商凭据留在网关。客户端拒绝缺少 `queriedAt` 的旧查询响应。

### 应用端来源策略

由宿主为每次任务创建独立工具集。使用 `@travel/domain` 的 `SourcePolicy`，每组保留完整排序，禁用项统一放进 `disabled`。下面的示例关闭 Trip.com 和飞猪，火车先查途牛，必要时再查 12306。

```js
const tools = createProviders({
  baseUrl: null,
  policy: {
    disabled: ['trip', 'flyai'],
    priorities: {
      trains: ['tuniu', 'rail12306', 'flyai'],
      flights: ['flyai', 'tuniu', 'duffel'],
      attractions: ['flyai', 'tuniu'],
      map: ['amap', 'mapkit', 'osm'],
    },
  },
})
```

- 可禁用上述各组中的来源，以及酒店 `dida` 和独立的 `trip`。禁用飞猪也会停用其 POI 搜索。禁用来源在发起请求前被排除，不能用工具参数重新启用。
- 未改动的组保留默认行为。自定义的火车组按启用且已配置的顺序逐个查询，仅为失败、直达不完整或没有匹配结果的方向回退。显式指定 `sources` 时，只在指定范围内比价。航班、门票按来源顺序展示，明确指定交通排序时仍以该字段为准。Duffel 仍须单独启用并显式指定。
- 地图自动回退仅尝试支持本次查询的启用来源。路线含途经点时仅支持高德驾车，最多 16 个。其他方式请拆成多段查询。单独指定已禁用地图来源会返回错误。
- `TRAVEL_MCP_BASE` 或 `baseUrl` 指定的远程聚合网关无法保证遵守应用端策略。传入自定义策略会在创建工具集时抛错，不会发送查询。可省略策略、保留全部默认值，或传 `baseUrl: null` 在本机执行自定义策略。

## 数据与报价

| 工具 | 使用须知 |
| --- | --- |
| `travel_search_transport` | 默认优先使用 12306 查询火车，失败时回退 OTA。显式传 `sources` 可按来源交叉查询。未指定返程日期及天数时按单程处理。按出发日切换车次命名规则。按币种分别比较，仅将 `priceComplete: true` 的完整价格计入合计。 |
| `travel_search_stays` | 道旅返回的 `nightlyPrice` 是每晚参考价，`totalPrice` 是全程总价。入住日期、晚数、金额和币种无法核实时保留原始线索，避免把每晚参考价当作总价。 |
| `travel_search_attractions` | 区分请求日期 `requestedDate` 和实际起价日期 `priceDate`。标记 `startingPrice` 或 `priceComplete: false` 的价格需要另行核实。 |
| `travel_search_places` | 飞猪 POI 搜索，按供应商返回提供名称、地址和票务信息。 |
| `travel_map_geocode`、`travel_map_reverse_geocode`、`travel_map_search_places`、`travel_map_directions` | 读取 `coordinateSystem` 和 `fallbackFrom`。高德为 GCJ-02，OSM 为 WGS-84。地理编码与路线查询应使用同一来源。OSM 公交耗时标为 `estimated`，不能作换乘指引。 |
| `travel_trip_discover`、`travel_trip_search` | 先向 [Trip.com 官方端点](https://ext-agent-api.trip.com/mcp) 发现只读能力，按返回的 `inputSchema` 提交公开查询条件。只允许酒店、机票、铁路、租车搜索。工具列表为空时不可提供 Trip.com 报价。 |

12306 社区 MCP、飞猪 CLI 和途牛 CLI 版本固定在本包及独立服务各自的依赖清单。服务端可设置 `FLYAI_API_KEY`、`TUNIU_API_KEY`、`DIDA_API_KEY`、`AMAP_API_KEY`。飞猪有无密钥试用模式，结果取决于上游。macOS 可执行 `pnpm build:mapkit` 启用本地 Apple MapKit。可分别设置 `TRAVEL_12306_MCP_URL`、`TRAVEL_OTA_MCP_URL`、`TRAVEL_DIDA_MCP_URL` 指向可信独立服务的完整 `/mcp` 地址。

### 差旅查票

- 只查飞机指定 `travelTypes: ['flight']`，只查火车指定 `['train']`，两者比价传 `['flight', 'train']`。省略 `sources` 时按启用来源查询。上例只选铁路，改查飞机时应同时去掉 `sources: ['rail12306']`。
- 单程可传 `arriveBy: '15:00'`，保留出发当日按目的地当地时间 15:00 及以前到站或落地的班次。中转按最后一段到达时间判断。跨日、到达时间不明的班次不满足该条件。需要赶会时另留出机场、出站及接驳时间。
- 有来回时限时分两次单程查，回程对调城市。铁路可用 `earliestStartTime`、`latestStartTime` 过滤出发时段。时限在汇总和截取之前生效。返回的 `query.arriveBy` 必须与请求一致，老网关缺少回显时本包会拒绝该响应。
- 比价前核对日期、席别、人数、币种及税费。飞猪隐藏的数字和缺失税费的航班不能作为完整报价。只在相同口径内比较，保留 `providerStatus` 和 `warnings`，未匹配不代表售罄。

### Trip.com

先运行 `pnpm run smoke:trip`。连接成功但工具列表为空时，不向用户报告价格或余票。官方说明搜索功能暂时停用，恢复进度见 [Trip.com 服务公告](https://github.com/Trip-com-Group/trip-deals-plugin#readme)。即使发现工具，原始结果仅作为线索，不自动纳入核实价。

Duffel 默认关闭。需在服务端同时设置 `TRAVEL_ENABLE_DUFFEL=1`、`DUFFEL_API_KEY`，且查询显式传 `travelTypes: ['flight'], sources: ['duffel']`。优先传大写三位 IATA 代码。仅调用官方[地点建议](https://duffel.com/docs/api/v2/places/get-place-suggestions)和[机票报价](https://duffel.com/docs/api/offer-requests/create-offer-request)，按 1 位成人经济舱单程查询。展示各航段实际承运方及原币种，报价可能过期。

### 地图定位与路线

从地点或地址查询结果取出经纬度和原始 `coordinateSystem`。高德使用 `GCJ-02`，OpenStreetMap 使用 `WGS-84`。Apple MapKit 依据[本地助手](./deploy/mapkit-mcp/main.swift)的区域规则区分两种制式，返回缺少有效标注时保留未知状态。未确认制式的地点可按名称和城市重新查询。

```js
// start 和 end 是核对过名称、城市与坐标系的地点查询结果。
const signal = AbortSignal.timeout(30_000)
const point = ({ lat, lng, coordinateSystem }) => ({ lat, lng, coordinateSystem })
const reverse = tools.find(t => t.name === 'travel_map_reverse_geocode')
const directions = tools.find(t => t.name === 'travel_map_directions')
await reverse.execute(point(start), signal)
await directions.execute({
  mode: 'walking', origin: point(start), destination: point(end),
}, signal)
```

- 反查在顶层传 `coordinateSystem`。路线在起点、终点和各途经点分别传同一制式，也可在顶层统一声明。制式混用、标记不全或与指定来源冲突时会报错。自动选择只会回退到启用且兼容的来源。切换制式须重新定位，单独修改标签会导致位置偏移。
- 兼容完全未声明制式的旧调用。此时 `inputCoordinateSystem` 为 `null`，`warnings` 会提示风险。结果中的 `coordinateSystem` 只表示返回数据的制式，无法证明输入位置正确。
- OpenStreetMap 的公交耗时根据驾车时间估算，`estimated` 为 `true`。秒和分钟使用同一估值，公交里程、换乘和导航步骤不可用。

**反查地址默认关闭。** OSM 地点搜索和路径规划仍可独立使用。需要反查时，把 `TRAVEL_NOMINATIM_URL` 设为自托管或获授权的 Nominatim 兼容 HTTPS 基址，也支持以 `/reverse` 结尾。仅回环地址允许 HTTP。地址不得包含凭据、查询参数或片段。每个进程单次仅查一个点，限制每秒一次，相同结果缓存 60 秒。

**公共实例有严格使用限制。** 部署者须先阅读并明确接受 [OSMF Nominatim 使用政策](https://operations.osmfoundation.org/policies/nominatim/)。只适用于适量、由用户直接触发的查询。所有用户和实例合计每秒最多一次，须标识应用、清楚署名、缓存结果并保留切换服务能力。禁止自动补全和系统性遍历，请勿提交隐私数据。单进程限流无法覆盖多实例部署，常规自动化或批量场景请另用自有服务。

### 12306 MCP 0.3.11 的铁路查询

- 社区客户端每个方向只需一次直达查询。上游设置 `limitedNum: 0`，在本地按出发日期、精确到分钟的时段和车次规则筛选后再排序。早期版本只读取前 30 班，会遗漏热门线路的晚班车。中转仍使用独立上限，默认 10 条，需要在本地判断新车次字头时最多 30 条，可用 `includeTransfers: false` 关闭。
- `summary.outboundTrains.count` 和 `summary.returnTrains.count` 为筛选和去重后的匹配数，最低完整价和最短耗时均从全部匹配结果计算。包内调用 `createProviders()` 时，Agent 收到全部匹配班次，给模型的摘要单独控制长度。
- 通过独立 MCP 网关查询时，每方向明细最多 60 条、192 KiB。超限时优先保留排序靠前的班次、完整报价的最早与最晚班次、各币种最低完整价及最短耗时，再分小时补足。此时 `summary` 对应方向的 `returnedCount` 表示实际返回条数，`warnings` 会标明截取情况。
- 查询晚班可单独指定 `oneWay: true, earliestStartTime: 18.5, latestStartTime: 23`，即 18:30 至 23:00 前出发。往返同查时两个方向使用相同时段，若希望早去晚回请分两次查询。
- 12306 的 HTTP 响应和单次车次文本上限均为 4 MiB。直达失败时保留可用的中转，并在未指定 `sources` 时仅对受影响的方向回退至已配置的 OTA。中转失败时保留直达。部分失败可查看 `providerStatus.rail12306.partialError` 与 `warnings`，不能当作无票。

## 独立运行

以下命令在本包目录执行。将服务配置放在本包未跟踪的 `.env`，勿将密钥写入前端或版本库。直接引入包时由宿主加载配置。

```sh
# 可选。生成调试台静态文件，网关与镜像均可复用
pnpm console:install
pnpm console:build

# 方式一。单个 HTTP 网关，默认使用本地供应商
PORT=4189 pnpm gateway

# 方式二。独立 stdio 数据服务，客户端直接执行此命令
node scripts/stdio-bridge.mjs

# 方式三。四个独立 HTTP 服务，可运行自检后停止
pnpm start
pnpm smoke
pnpm stop

# 方式四。Docker Compose，打包前可先构建调试台
docker compose up -d --build
docker compose down
```

四服务默认使用本机 4176（OTA）、4177（铁路）、4178（酒店）、4179（聚合网关）端口。只需连接聚合网关的 `/mcp`，调试台在 `/`。设置 `TRAVEL_MCP_TOKEN` 后，`/mcp` 和 `/api/*` 要求 Bearer 鉴权。不要公开暴露下游独立服务。日志与进程文件保存在本包 `.run`。月度本地限额见 [config.yml](./config.yml)，默认进程内统计，可通过 `TRAVEL_USAGE_FILE` 指定可写文件。四服务本机模式默认使用 `.run/usage.json`，容器默认使用临时文件，重建后清空。

## 验证

- `pnpm test` 运行离线测试。调试台已构建时会验证静态资源服务。
- `pnpm run check:versions` 检查 12306、飞猪和途牛在包内、安装目录、独立服务及锁文件中的版本。加 `--live` 可比对 npm latest。退出码 0 表示一致，1 表示不一致或无法核实，2 表示发现更新。该命令不会安装软件。
- `pnpm smoke` 检查本机四服务的工具列表。`node scripts/smoke.mjs --call` 会实际查询站点和酒店，可能消耗配额。
- `pnpm smoke:trip` 实际发现官方能力，退出码 2 表示已连接但没有开放的只读工具。
- `npm --prefix console run typecheck` 检查调试台类型。构建后可运行 `pnpm smoke:console`，它会启动本机 Chrome，仅访问临时本地服务，使用固定样例验证鉴权、酒店总价、门票日期、停服提示和手机布局。macOS 下由 Codex 运行时，先按本机开发约定为此浏览器命令申请沙盒外执行。
