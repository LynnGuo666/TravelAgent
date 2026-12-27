# 旅笺 · TravelAgent

用一句话委托 AI 查票或规划旅行，立即获得可持续修改的专属页面。网页、飞书私聊、HTTP API 和任务 MCP 共用一套 Agent 和版本历史。模型自行决定查哪些资料、何时追问、如何组织页面。确认只保存选择，不订票、不扣款。

## 直接使用

打开[旅笺](http://127.0.0.1:4180/)，直接说想去哪儿。日期、人数和预算可以选填。网页将你的原话发给 AI，需要时它会追问。一次对话里可以随时改变主意。

1. 「我想去杭州。」先告诉旅笺目的地。
2. 「下周二从上海出发，哪几趟高铁上午十点前能到？」查看班次、席别和报价，点选一班车。
3. 「就坐这班，住一晚，安排两段西湖散步。」原页面保留去程并增加住宿和日程。
4. 「还是只留去程和票价。」页面收回到查票结果，历史版本仍可查看。

也可以一次说明需求，比如「明天上海飞深圳，十点前落地有哪些直飞？」或「下周二上海去北京出差，飞机和高铁哪个划算？」。

查票页可按当地出发和到达时间筛选，支持跨午夜和精确到分钟的范围。点「时间」设置两个时段，点已选条件旁的 × 清除。筛选和排序只改变当前视图。同一段只计所选班次，往返分别计算。

有航段数据时，列表会显示中转机场和等待分钟数，展开可核对各段当地时间。明确未查到可售席别的车次单独收起，缺少票价不会被当作售罄。继续说「保留去程，返程改到晚上八点后」，在原页面点「查看改动」核对差异。网页版使用 HeroUI v2 默认配色，右上角可选浅色、深色或跟随系统。

## 本机启动

需要 Node.js 24.14 或更新版本、pnpm 12.23.0。所有命令默认在工作区根目录执行。

```sh
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
chmod 600 .env
pnpm dev
```

打开 [旅笺](http://127.0.0.1:4180)。未配置模型时，可以用「示例行程」体验换房、预算变化、清单与版本恢复。真实规划需要在根目录的 `.env` 设置以下变量，改完重启服务。

| 变量 | 作用 |
| --- | --- |
| `TRAVEL_AI_BASE_URL`、`TRAVEL_AI_MODEL` | 支持函数调用的 Chat Completions 接口及模型名。地址可填到 `/v1` 或 `/chat/completions`。远端使用 HTTPS。 |
| `TRAVEL_AI_API_KEY` | 模型密钥。已经由宿主注入时可留空，改填 `TRAVEL_AI_KEY_ENV`，其值为环境变量名。 |
| `DIDA_API_KEY`、`FLYAI_API_KEY`、`TUNIU_API_KEY`、`AMAP_API_KEY` | 按需启用酒店、票务、地点和地图来源。铁路可直接使用包内 12306 客户端。 |
| `TRAVEL_API_KEY`、`TRAVEL_USER_ID` | API、SDK、MCP 和机器人之间的受信服务密钥与固定用户标识。服务密钥至少 24 字节，不交给模型或网页。 |
| `TRAVEL_WEB_PASSWORD`、`TRAVEL_LOCAL_SESSIONS` | 远程网页使用独立访问口令。仅回环地址可启用 `true`，让每个浏览器独立建会话，同时保留服务端密钥。 |
| `TRAVEL_ADMIN_PASSWORD`、`TRAVEL_CREDENTIAL_KEY` | 前者开启[管理后台](http://127.0.0.1:4180/admin)，至少 16 字节且独立于其他口令。后者用于加密保存供应商凭据覆盖值，API 与 worker 需一致。 |

`pnpm dev` 会构建网页并启动 API 与内置 worker。已有构建时用 `pnpm start`。修改前端可另开终端运行 `pnpm dev:web`，[本机开发页](http://localhost:5173)将 API 请求代理到 4180。配置清单见 [.env.example](./.env.example)，部署和迁移见[运行手册](./docs/operations.md)。

## 在同一页继续调整

1. 提交后立即获得专属链接。离开网页不会取消任务。需要补信息时在原对话回答，任务完成后页面自动刷新。
2. 点击车次或酒店选项，页面按每人、整段住宿、票张等口径重算。已核报价、估算、起价和待核金额分开处理，币种分列。价格和余量以预订时为准。
3. 继续说「第二天十点再出门，其他保持不变」。AI 可局部替换相关内容。每次提交、手动选择、勾选和恢复都保留历史版本。确认行程只记录选择。
4. 原链接授予这份行程的读写权限，包括对话、历史版本和继续委托研究。只交给可信的人。默认本机链接仅能在运行服务的机器上打开。

## 如何接入

- **其他 Agent** 可直接使用 [HTTP API](./docs/api.md)、[TypeScript SDK](./packages/sdk/README.md) 或 [9 个任务 MCP 工具](./apps/mcp/README.md)。根目录 `pnpm --silent run mcp` 加载本地配置并走 stdio。Hermes 是可选客户端。
- **飞书** 通过 `pnpm bot` 连接。先在[飞书接入说明](./apps/bot/README.md)中配置私聊权限、白名单和可访问的网页地址。该命令会连接真实账号并回复收到的消息。
- **异步通知** 支持 SSE 断点续接、状态轮询及[可选签名回调](./packages/webhook/README.md)。只有部署者可配置回调目标。
- **只查数据** 直接引入 [@travel/providers](./packages/providers/README.md)。也可独立运行原始查询 MCP 网关和调试台。Trip.com 在使用前先发现可用工具，未开放时不会显示其报价。Duffel 默认关闭，付费来源需显式启用。

## 在哪里改代码

| 工作区 | 职责 |
| --- | --- |
| [apps/web](./apps/web) 与 [@travel/travel-ui](./packages/travel-ui) | React 工作台、对话、移动端、地图、时间轴、对比和费用 |
| [apps/api](./apps/api) 与 [apps/worker](./apps/worker) | HTTP 授权、任务事件、页面读写、后台执行、续租和通知 |
| [@travel/agent](./packages/agent) 与 [@travel/ai](./packages/ai) | 自主工具循环、结果引用、增量修订、模型适配与校验纠错 |
| [@travel/providers](./packages/providers) | 统一 10 个只读查询工具，支持本地包和独立网关 |
| [@travel/domain](./packages/domain) 与 [@travel/store](./packages/store) | 共享数据契约、预算规则、SQLite 和 PostgreSQL 的版本、任务、通知 |
| [@travel/config](./packages/config) 与 [@travel/legacy](./packages/legacy) | 配置边界和旧行程导入 |
| [@travel/sdk](./packages/sdk)、[apps/mcp](./apps/mcp)、[apps/bot](./apps/bot)、[@travel/webhook](./packages/webhook) | 服务客户端、MCP、飞书、签名回调 |

新功能只在本仓库维护。各包通过 `workspace:*` 引用，无需从旧项目复制文件或启动旧机器人。模型可通过 `createAgent({ model })` 注入，新的旅行来源遵循 `@travel/domain` 的 Tool 接口。模型只提交结果引用，服务端从本次查询记录恢复报价和坐标，写入前再验证页面结构。

## 验证

| 命令 | 范围 |
| --- | --- |
| `pnpm check` | 类型检查、离线测试和生产构建。 |
| `pnpm test:e2e` | 构建后运行。Playwright 启动浏览器，配套临时 API、内存库、模拟模型和票源。 |
| `pnpm --silent run doctor` | 离线核对进程配置。增加 `--live` 后使用生效中的来源查 6 项样例，增加 `--live --extended` 查 12 项。联网查询可能消耗额度。 |
| `pnpm --filter @travel/providers run check:versions --live` | 联网核查 12306、飞猪和途牛客户端版本。 |

参见[实测记录](./docs/verification.md)。单个来源失败或返回空列表不能推断售罄。PostgreSQL 并发验证请使用独立测试库。
