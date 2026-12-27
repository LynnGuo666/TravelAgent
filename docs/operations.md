# 旅笺运行手册

## 先跑本机

使用 Node.js 24.14 或更高版本及 pnpm 12.23.0。以下命令从仓库根目录执行。

```sh
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
chmod 600 .env
pnpm dev
```

`pnpm dev` 先构建网页，再启动 API 和内置 worker。打开[本机首页](http://127.0.0.1:4180)体验「示例行程」，改选一个方案并刷新，确认选择和版本已保存。示例不调用模型或票务服务。另开终端检查进程。

```sh
curl -fsS http://127.0.0.1:4180/healthz
curl -fsS http://127.0.0.1:4180/v1/config
pnpm --silent run doctor
```

`/healthz` 检查 API 与数据库，`aiConfigured` 只检查模型配置格式。已构建网页时可用 `pnpm start` 重启服务。开发网页时保留 API，另开终端运行 `pnpm dev:web`，Vite 默认在 5173 端口将 `/v1` 代理到 4180。

## 配置真实查询

服务脚本加载根目录的 `.env`，可用变量见[配置示例](../.env.example)。进程环境中已有的值优先。改动环境后重启相关进程。不要把配置文件、凭据、带令牌的行程链接放入前端代码、日志或版本库。

1. 选择支持工具调用的 Chat Completions 模型。设置 `TRAVEL_AI_MODEL` 和 `TRAVEL_AI_BASE_URL`，地址保留服务所需的路径，如 `/v1` 或完整的 `/v1/chat/completions`。远程地址使用 HTTPS 和 `TRAVEL_AI_API_KEY`，本机回环服务可用 HTTP 且可不设密钥。宿主已有密钥时，可把该变量名填进 `TRAVEL_AI_KEY_ENV`，直接密钥留空。模型会看到请求、部分对话、偏好、页面摘要和候选信息。
2. 默认直接调用 [`@travel/providers`](../packages/providers/README.md)。铁路优先查 12306，飞猪支持试用。按需设置 `TUNIU_API_KEY`、`FLYAI_API_KEY`、`DIDA_API_KEY`、`AMAP_API_KEY`。Duffel 需启用服务端开关、配置密钥并在查询中明确指定，可能产生费用。
3. 在[空铁对比](http://127.0.0.1:4180/?mode=transport)输入「下周三上海到北京，只比较机票和高铁，下午三点前到站或落地」。核对来源与查询时间，改选后检查费用只计算所选班次。再说「只看火车，保留到达时限」，核对同一链接的新版本。这会消耗模型和供应商额度。

macOS 可用 `pnpm --filter @travel/providers run build:mapkit` 构建[地图助手](../packages/providers/deploy/mapkit-mcp/README.md)。OSM 单点反查默认关闭，`TRAVEL_NOMINATIM_URL` 仅填写自托管或获授权的地址。留空仍可使用地点和路线功能。参见[地图来源配置](../packages/providers/README.md#地图定位与路线)与[坐标约定](./provider-coordinates.md)。

## 访问与凭据

| 入口 | 配置及权限 |
| --- | --- |
| 本机浏览器 | 默认绑定 `127.0.0.1`。没有网页口令和服务密钥时，浏览器按 Cookie 分配独立身份。清除 Cookie 会失去原列表入口。已配服务密钥且网页口令留空时，可设 `TRAVEL_LOCAL_SESSIONS=true` 保持此模式，监听和公开地址都须在回环。 |
| 网页口令 | 部署时另设 `TRAVEL_WEB_PASSWORD`，否则非独立会话模式会使用服务密钥登录。所有持有网页口令的人共用 `default` 的行程和偏好。 |
| 受信服务 | `TRAVEL_API_KEY` 至少 24 字节。持有者可用 `X-Travel-User` 指定用户，由服务端根据已验证身份填写。单条行程的私密链接含编辑权限，不能代替此密钥访问其他行程。 |
| [管理后台](http://127.0.0.1:4180/admin) | 设置独立的 `TRAVEL_ADMIN_PASSWORD`，至少 16 字节，留空时管理接口返回 404。管理会话有效期 8 小时，独立登录。来源开关、优先级和凭据影响之后启动的任务。 |

管理页可以直接调整策略。要保存供应商密钥，另用 `openssl rand -hex 32` 生成 64 位十六进制的 `TRAVEL_CREDENTIAL_KEY`，仅交给相关服务端进程，API 与 worker 使用同一值并与数据库分开备份。数据库中的加密覆盖值优先于环境变量，管理页只显示来源。选择「恢复环境值」可清除单个覆盖，也可通过[管理接口](./api.md#管理接口)把对应项设为 `null`。轮换保管密钥前使用旧密钥清除覆盖，换钥并重启后重新录入。若旧密钥丢失，先恢复密钥备份。

**改用独立数据网关**时，先在本地模式下恢复所有覆盖值，启用全部来源并恢复[默认优先级](../packages/domain/src/admin.ts)，保存后再设置 `TRAVEL_MCP_BASE` 和网关要求的 `TRAVEL_MCP_TOKEN`。指向可信的同版本聚合网关，地址可带 `/mcp`。此后在网关维护来源和凭据。本地残留自定义策略或凭据时，worker 会拒绝执行查询。切回本地须清空网关地址并重启。

## 分离 worker 与部署

单机默认数据库为 `.data/travel.sqlite`。拆分进程时，在根目录配置 `TRAVEL_EMBED_WORKER=false`，一个终端运行 `pnpm dev`，另一个运行 `pnpm worker`。两个进程须访问同一数据库，使用一致的公开地址、模型和来源配置。跨主机可把 `TRAVEL_DATABASE_URL` 设为同一 PostgreSQL 连接串。

每个 worker 的 `TRAVEL_CONCURRENCY` 默认 2，范围 1 到 12，控制同时运行的任务数。单次 Agent 请求默认最多 14 轮、36 次研究工具调用，时限 6 分钟，最后 3 轮预留给提交和校验纠错。计算上游配额时还要考虑每个任务内部最多 4 路并行查询。

[Docker Compose](../compose.yml) 已配置 PostgreSQL 17、API 和独立 worker。在 `.env` 中分别生成并设置 `POSTGRES_PASSWORD` 和 `TRAVEL_API_KEY`，可各运行一次 `openssl rand -hex 24`。数据库口令需要适合直接放入 URL。配置独立网页口令。容器直接读取 `TRAVEL_AI_API_KEY`，宿主机的密钥别名不会自动传入。

```sh
docker compose up -d --build --wait
docker compose ps
docker compose logs --tail=60 api worker
docker compose exec -T worker node --import tsx apps/api/src/doctor.ts
```

默认仅发布到宿主机 `127.0.0.1:4180`。若该端口已占用，同时调整 `TRAVEL_PORT` 与 `TRAVEL_PUBLIC_URL`。容器内的回环地址指向容器自身。对外服务应在反向代理上终止 TLS，将根路径和 `/v1` 转发给 API，保留 Host 与 Origin，为 SSE 关闭缓冲，访问日志排除查询串。将 `TRAVEL_PUBLIC_URL` 设为访问者实际使用的 HTTPS 站点根地址，不能含子路径、参数或片段。更新环境后重新执行 `docker compose up -d --wait`。停服可用 `docker compose stop`，保留数据卷。

## 其他入口

- [HTTP API](./api.md) 和 [SDK](../packages/sdk/README.md) 支持创建、追问、版本恢复和 SSE。接入[任务 MCP](../apps/mcp/README.md)时，为每个受信身份设置 `TRAVEL_API_URL`、`TRAVEL_API_KEY` 和固定的 `TRAVEL_USER_ID`，让宿主在项目根目录执行 `pnpm --silent run mcp`。该 stdio 进程连接旅笺 API，与上游查询网关分开运行。
- [飞书私聊](../apps/bot/README.md)需要应用权限、长连接事件订阅和用户可访问的公开地址。配置 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、可选的 `FEISHU_ALLOW_OPEN_IDS` 及服务端 API 连接信息。准备好接收并回复真实消息后，运行 `pnpm bot` 或 `docker compose --profile feishu up -d bot`。每个机器人使用一个进程和独立持久化的会话库。
- [签名回调](../packages/webhook/README.md)默认关闭。启用时为 API 和 worker 设置相同的固定 `TRAVEL_WEBHOOK_URL`，给执行投递的进程配置独立 `TRAVEL_WEBHOOK_SECRET`。单次请求限时 8 秒，最多尝试 8 次。接收端验证原始请求体签名并按事件 `id` 去重，另行授权读取任务。

## 备份与迁移

备份包含私密行程和编辑令牌。以下示例在仓库外创建独立目录，按实际数据库选择其中一组执行。SQLite 启用 WAL，运行期间使用在线备份。

```sh
umask 077
backup=$(mktemp -d "$HOME/travel-backup.XXXXXXXX")

# 默认本机 SQLite
sqlite3 .data/travel.sqlite ".backup '$backup/travel.sqlite'"
sqlite3 "$backup/travel.sqlite" 'PRAGMA integrity_check'

# Compose 的 PostgreSQL
docker compose exec -T db pg_dump -U travel -d travel -Fc > "$backup/travel.dump"
docker compose exec -T db pg_restore --list < "$backup/travel.dump"
```

另存机器人状态库，默认路径为机器人工作目录的 `.data/feishu.sqlite`，Compose 使用独立 `bot` 卷。还原演练使用隔离的库和相应保管密钥，关闭外部消息与回调，核对行程、版本及凭据状态。PostgreSQL 的目录清单只能检查归档能否读取，实际恢复请将归档用 `pg_restore` 导入新空库。应用启动会创建缺少的表和索引，切换连接串不会搬迁已有数据，SQLite 与 PostgreSQL 间没有内置整库转换命令。

**旧站快照**单独导入。复制旧站行程目录后，先运行第一条命令预览，核对文件、用户归属和目标库并完成备份后，再运行第二条。

```sh
pnpm --silent run import:legacy /path/to/trips
pnpm --silent run import:legacy /path/to/trips --apply --user default
```

预览不会连接目标库，写入时同 ID 跳过。每次导入只归属一个用户。宿主机命令读取宿主的 `TRAVEL_DATABASE_URL`，不会自动使用 Compose 内的 PostgreSQL。使用 Compose 时，可将快照只读挂载到 API 容器，在容器内用 `node --import tsx apps/api/src/import.ts` 代替上面的 pnpm 命令，传入容器内路径和相同选项。逐项核对 `failed`、`skipped` 和旧链接 `/t/<id>?k=<token>`，确认新站的报价状态和地图提示后再切换域名。详见[导入规则](../packages/legacy/README.md)。

## 验证与排障

| 操作 | 验证范围 |
| --- | --- |
| `pnpm check` | 类型检查、离线自动化测试和生产构建。 |
| `pnpm test:e2e` | 在构建网页后运行。Playwright 使用 4193 端口、内存数据库和模拟模型及供应商。macOS 使用本机 Chrome，Codex 首次启动前应按本机开发约定检查调用链并申请沙盒外执行。 |
| `pnpm --filter @travel/store test --no-file-parallelism` | 若已在当前终端导出 `TRAVEL_TEST_POSTGRES`，同时测试 SQLite 和 PostgreSQL。务必使用独立空测试库，测试会写入数据、领取任务和投递记录。 |
| `pnpm --filter @travel/providers run check:versions` | 比对本地查询客户端版本。加 `--live` 联网核对 npm，不自动安装更新。 |
| `pnpm --silent run doctor` | 只核对当前进程配置与工具注册，不读取管理覆盖值，不请求供应商或模型。 |
| `pnpm --silent run doctor --live` | 从数据库加载生效中的来源，查询 6 项公开样例。再加 `--extended` 扩至 12 项，可能消耗供应商额度。两种实查都不调用模型或 Duffel。 |

自检有一项返回有效数据即可成功退出，须逐行核对。Trip.com「已连接」只说明能力发现请求完成。无工具、查询失败或未返回匹配项时无法判断库存。报价待核或仅有起价时不计入预算。

| 现象 | 先检查 |
| --- | --- |
| 任务一直排队 | 核对 worker 是否运行、双方是否连接同一库。进程中断后，后台可重新领取租约到期的任务。 |
| 模型配置通过，任务仍失败 | 检查模型地址、账户额度及工具调用支持。可临时给 worker 设置 `TRAVEL_AI_DIAGNOSTICS=1` 并重启，查看工具名、错误类别与校验路径。详见 [Agent 限制](../packages/agent/README.md#运行与诊断)。 |
| 管理页报 409 或 429 | 409 时核对是否使用远程网关或配置版本已变化。429 时等待当前自检结束，并确保两次启动至少相隔 30 秒。 |
| 飞书链接打不开或网页报 403 | 核对公开地址、代理转发的主机与来源，以及访问者能否到达该域名。 |
