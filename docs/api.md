# 旅笺 API

默认地址为 `http://127.0.0.1:4180`。请求与响应使用 UTF-8 JSON。时间为 ISO 格式，班次保留当地车站或机场时间，查询时刻用带时区的时间戳。字段类型见 [领域契约](../packages/domain/src/index.ts)。接入示例见 [SDK](../packages/sdk/README.md) 和 [任务 MCP](../apps/mcp/README.md)。

## 一次规划

1. 用 `POST /v1/tasks` 提交自然语言需求。服务立即返回 202 和一个 Task。保存其 `id`、`tripId`，将私密 `url` 提供给发起人。
2. 订阅任务事件、轮询或等待签名回调。只要任务处于 `queued`、`running` 就仍在处理。中断订阅不影响运行。
3. `needs_input` 时将 `reply` 转给用户。收到补充后先读取行程当前 `revision`，再向同一行程的 `messages` 接口提交。每次追问生成独立任务，沿用同一个页面链接。
4. `completed` 后读取行程获取最新页面和消息。遇到 `cancelled` 或 `failed` 时保留原行程，失败原因在 `error`。取消由客户端显式发起。

下面的请求会调用实际模型。把 `TRAVEL_API_KEY` 放在发起请求的受信服务环境中。可在请求 JSON 中增加 `"demo":true` 进行不调用模型的演练。示例只能选择、确认和恢复，不能追问。

```sh
curl --fail-with-body -sS "${TRAVEL_API_URL:-http://127.0.0.1:4180}/v1/tasks" \
  -H "Authorization: Bearer $TRAVEL_API_KEY" \
  -H "X-Travel-User: example-user" \
  -H "Idempotency-Key: example-request-001" \
  -H "Content-Type: application/json" \
  --data '{"message":"下周从上海去杭州两天，喜欢散步，给我火车和酒店备选。"}'
```

## 通过对话查票和调整行程

网页、API 和任务 MCP 使用同一套对话。将用户原话传入 `message` 即可，无需传模式或拼接前缀。旧的网页链接仍可打开首页，其中的 `mode` 参数会被忽略。

```json
{"message":"下周二上海去北京出差，飞机和高铁哪个划算？下午三点前到机场或车站，各给两班直达的。"}
```

票价卡在 `page.blocks` 中对应 `type: "choices"` 且 `kind: "transport"` 的区段。可选字段 `transportMode` 为 `train` 或 `flight`，`durationMinutes` 为耗时，`transportLeg` 保存能核实的出发和到达城市。单程同日同向的空铁方案互斥，同一组只计所选项。往返分组计价。最晚到达指机场或车站当地时间，接驳到会议地点须另算。

追问、改票或追加住宿和游玩都向同一 `/v1/trips/{tripId}/messages` 提交 `message` 和最新 `revision`。结果可在不同版本间从班次扩展为完整行程，也可缩减。客户端应按当前页面内容渲染，保留原链接。

## 身份和数据范围

- **服务端** 采用 `Authorization: Bearer <TRAVEL_API_KEY>`。可加 `X-Travel-User` 标识隔离用户，默认 `default`。只能由受信服务从已验证身份生成。该密钥能指定其他用户，不能交给浏览器、终端用户或模型。
- **网页** 本机独立模式自动分配 HttpOnly 会话。口令模式通过 `POST /v1/session` 以 `{"key":"..."}` 换取会话，所有持有口令的人共用 `default`。注销使用 `DELETE /v1/session`。
- **私密链接** `/t/:id?k=:token` 的令牌通过 `X-Trip-Token` 发送。只可读写该行程及它的任务，不能创建另一条行程、访问列表或访问个人偏好。此方式不要同时发送 Bearer。Task.url 和 Trip.url 都含该令牌，避免写入日志或公开频道。
- 公共探活 `GET /healthz` 验证 API 和存储连接。`GET /v1/config` 返回 `aiConfigured`、`authRequired` 和 `authenticated`。前者仅表示模型配置通过本地校验。

## 任务和行程

| 方法与路径 | 请求体或参数 | 成功响应 |
| --- | --- | --- |
| POST `/v1/tasks` | `{message,preferences?,demo?}` | 202 Task |
| GET `/v1/tasks/:id` | — | Task |
| GET `/v1/tasks/:id/events` | `Last-Event-ID` 或 `?after=0` | SSE，终态后关闭 |
| POST `/v1/tasks/:id/cancel` | `{}` | Task |
| GET `/v1/trips` | — | `{trips:TripSummary[]}`，最近更新的 100 条 |
| GET `/v1/trips/:id` | — | Trip，含最新任务、页面与最近 200 条对话 |
| POST `/v1/trips/:id/messages` | `{message,revision}` | 202 Task |
| POST `/v1/trips/:id/actions` | `{revision,action}` | Trip |
| GET `/v1/trips/:id/versions` | — | `{versions:Version[]}`，新版在前 |
| GET `/v1/trips/:id/versions/:revision` | — | `{version,page,confirmed}` |
| POST `/v1/trips/:id/restore` | `{revision,targetRevision}` | Trip，新增一版 |
| GET / PUT `/v1/preferences` | PUT 传 `{preferences}`，整体替换 | `{preferences}` |

每个 SSE 事件为 `event: task`，`id` 为递增的 `seq`，`data` 为 `{seq,task}`。断线后从最后处理的序号续接。可选的 [Webhook](../packages/webhook/README.md) 只通知终态，采用固定的部署级接收地址。任务终态与通知记录同时入库。投递失败从 5 秒开始指数退避，最多尝试 8 次。接收方按事件 `id` 去重，收到后使用自己原有的受信身份查询任务。

## 修改与冲突

版本从 0 开始，新页面、选择、勾选、确认和恢复都会递增。每种动作分别提交。确认仅记录意向。改选会撤销确认，恢复旧版也需重新确认。

```json
{"revision":1,"action":{"type":"select","blockId":"out","optionId":"first"}}
```

清单使用 `{"type":"check","blockId":"todo","itemId":"id","checked":true}`，确认使用 `{"type":"confirm"}`。ID 以返回的页面为准。时间轴的 `choiceId` 指向交通或住宿备选组，改选时重新解析日程。若与相邻时间相冲突，向用户展示 `conflict` 字段。地图中关联的住宿点随之变化，缺失坐标时暂存于 `unlocated`。预算用 `@travel/domain` 的 `calculateBudget(page)` 按币种、整段住宿和出行人数计算。

创建与追问可指定 `Idempotency-Key`，重试复用相同标识和请求体。一次新操作使用新标识。请求体最大 64 KiB，消息最长 8000 字符。错误返回 `{error:{code,message}}`。401 需认证，403 来源被拒绝，404 无访问权限或记录不存在，409 表示有任务在处理、版本已改变或幂等键冲突。收到 409 时重新读取行程并核对改动。413、422 分别表示请求过大或字段无效。

## 核对报价

报价中的 `observedAt` 是实际获取时间，`date` 是价格对应日。门票另有计划游玩日 `visitDate`。例如 1 月 5 日出游，供应商只返回 1 月 15 日的起价，页面仍可展示票种与两个日期，合计会排除它。请使用 `calculateBudget` 的分币种结果。不要对列表中的 `amount` 直接求和。整段房价已包含 `nights` 晚，`starting`、`unverified` 和缺价项均不计入合计。

## 管理接口

管理页使用单独的管理口令和 HttpOnly Cookie。关闭时管理 API 返回 404。请求中不能附带 Bearer 或行程令牌。即使在本机也须登录。管理更新会影响所有用户后续发起的查询。

| 方法与路径 | 请求体 | 成功响应 |
| --- | --- | --- |
| POST `/v1/admin/session` | `{key}` | `{ok:true}` 并设置会话 |
| GET `/v1/admin` | — | [AdminOverview](../packages/domain/src/admin.ts)，含来源、策略版本、汇总统计及近期任务状态 |
| PUT `/v1/admin/sources` | `{revision,policy,credentials?}` | 更新后的 AdminOverview |
| POST `/v1/admin/diagnostics` | `{}` 或 `{"extended":true}` | `{ok,lines}`，默认 6 项，扩展 12 项，分别报告状态 |
| DELETE `/v1/admin/session` | — | 清除会话 |

更新时先读出 `revision` 和完整的 `policy`，保留各优先级组的所有成员，通过 `disabled` 表示停用。请求携带的版本过期会收到 409。可选的 `credentials` 只含需要更改的键，支持 `dida`、`flyai`、`tuniu`、`amap`、`duffel`。值设为 `null` 可移除数据库中的覆盖值，恢复从环境读取。返回值只包含配置来源。未设置保管密钥时仍可改策略，保存凭据返回 422。

实查会发起只读的公开样例查询。单个进程只允许同时运行一次，每次启动至少间隔 30 秒，过快会返回 429。`ok` 表示至少一项产生了有效数据，判断单个来源时请查看对应行。远程网关模式下由网关管理策略及凭据，本机更新返回 409。
