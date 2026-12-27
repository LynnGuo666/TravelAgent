# 旅笺 API

默认 http://127.0.0.1:4180 ，JSON 类型参考 packages/domain/src/index.ts。
客户端配置 TRAVEL_API_URL、TRAVEL_API_KEY。所有时间为 ISO 日期时间。
服务端调用用 Authorization: Bearer <TRAVEL_API_KEY>，可加 X-Travel-User 指定隔离用户（只对受信服务密钥生效，默认 default）。浏览器本机模式自动分配 HttpOnly 会话，公网模式需 POST /v1/session {key:string} 换 cookie（返回 {ok:true}）。分享页 /t/:id?k=:token 在请求中加 X-Trip-Token 授权对应行程及其任务（可读写，不能列出其它行程或管理偏好）。不要把该令牌发给外站。Task.url 和 Trip.url 是带令牌的绝对地址。
错误为 {error:{code:string,message:string}}，401 需要认证、404 行程或任务不可访问、409 冲突、422 输入错误。POST 创建/追问支持 Idempotency-Key。任务运行中对该行程的并行写入返回 409。

- GET /v1/config → {aiConfigured:boolean,authRequired:boolean,authenticated:boolean} 不需要登录
- DELETE /v1/session → {ok:true} 清除浏览器会话
- POST /v1/tasks {message:string,preferences?:Record<string,unknown>,demo?:boolean} → 202 Task；显式 demo 不调用 AI，可直接浏览独立样例
- GET /v1/tasks/:id → Task
- GET /v1/tasks/:id/events → SSE，event: task，data 为 TaskEvent，id 为 seq，支持 Last-Event-ID 或 ?after=0，终态关闭
- POST /v1/tasks/:id/cancel {} → Task
- GET /v1/trips → {trips:TripSummary[]} 最近更新优先
- GET /v1/trips/:id → Trip
- POST /v1/trips/:id/messages {message:string,revision:number} → 202 Task
- POST /v1/trips/:id/actions {revision:number,action:Action} → Trip
- GET /v1/trips/:id/versions → {versions:Version[]} 新版在前
- GET /v1/trips/:id/versions/:revision → {version:Version,page:Page,confirmed:boolean}
- POST /v1/trips/:id/restore {revision:number,targetRevision:number} → Trip，创建新版本
- GET /v1/preferences → {preferences:Record<string,unknown>}
- PUT /v1/preferences {preferences:Record<string,unknown>} → 同结构，整体覆盖

Task.status 仅 queued/running 为非终态，needs_input 表示需要用户补信息，原页面保留。revision 从 0 开始，任何页面变更（含选择、确认和恢复）都会递增。确认只记录意向，不会下单。示例方案可以自行勾选、切换、恢复，不支持 AI 追问。网页上提供入口另开真实会话。
