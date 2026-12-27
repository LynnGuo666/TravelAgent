# @travel/sdk

TypeScript 工作区包，使用标准 Fetch。请求与事件格式见 [API 约定](../../docs/api.md)。

## 服务端

```ts
import { TravelClient, isTerminal } from '@travel/sdk'

const client = new TravelClient({
  baseUrl: process.env.TRAVEL_API_URL ?? 'http://127.0.0.1:4180',
  apiKey: process.env.TRAVEL_API_KEY,
  // 由应用从已验证的身份生成。禁止让模型、消息正文或 URL 指定。
  userId: 'account-42',
})

const job = await client.createTask(
  { message: '五一去杭州两天，喜欢散步，两个人。' },
  { idempotencyKey: 'account-42-request-001' },
)
let latest = job
if (!isTerminal(job.status)) {
  for await (const { seq, task } of client.taskEvents(job.id, {
    signal: AbortSignal.timeout(180_000),
  })) {
    latest = task
    console.log(seq, task.status)
  }
}
if (latest.status === 'needs_input') {
  // 将 latest.reply 展示给发起人。收到补充后先读取最新 revision。
  const trip = await client.getTrip(job.tripId)
  await client.sendMessage(
    trip.id,
    { revision: trip.revision, message: '从上海出发，人均预算 1500 元。' },
    { idempotencyKey: 'account-42-request-002' },
  )
}
```

网络中断后用 `taskEvents(id, { after: lastSeq })` 从最近已处理的事件继续，也可以 `getTask(id)` 单次查询。JSON 操作默认 30 秒超时，事件流由调用者提供 `AbortSignal`。停止监听不取消后台任务，显式使用 `cancelTask(id)` 取消。

创建和追问支持幂等键，每次独立操作使用新键，重试复用原键和原请求体。遇到 `TravelApiError` 可读取 `status` 和 `code`。409 时重新读取行程并核对意图，避免覆盖别人的选择。

## 浏览器

```ts
const web = new TravelClient({ baseUrl: location.origin })
const shared = new TravelClient({ baseUrl: location.origin, tripToken: tokenFromPrivateLink })
```

普通浏览器实例携带同源会话 Cookie。私密链接实例只用 `X-Trip-Token`，请求不附带其他 Cookie。服务密钥仅供受信服务使用。任务和行程的 `url` 含私密凭据，只发给获授权的用户，避免记入日志。
