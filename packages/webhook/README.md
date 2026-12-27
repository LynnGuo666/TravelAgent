# @travel/webhook

部署者同时设置 `TRAVEL_WEBHOOK_URL` 和 `TRAVEL_WEBHOOK_SECRET` 即可启用。两项均留空时关闭，配置不完整时启动报错。接收端与发送端共享一个专用随机密钥，建议使用至少 32 个随机字节生成的字符串。地址固定为受信任的 HTTPS 接口，本地测试允许 `http://localhost`、`127.0.0.0/8` 或 `[::1]`。地址不可包含凭据、查询参数或片段。

一次 POST 最长等待 8 秒，禁止重定向，仅 2xx 视为成功。发送端队列负责重试，同一事件重复投递会保留 `id`。请求体仅包含事件、任务、行程的内部 ID、任务状态和更新时间。状态可为 `completed`、`needs_input`、`failed` 或 `cancelled`。接收方需要通过自己的授权访问任务详情。

```json
{"id":"evt_3642","taskId":"task_31b8","tripId":"tr_9057","status":"completed","updatedAt":"2026-12-24T23:30:00.000Z"}
```

## 接收端

`X-Travel-Timestamp` 是本次投递的 Unix 秒值。`X-Travel-Signature` 为 `v1=` 加小写十六进制 HMAC-SHA256。签名输入依次拼接时间戳字符串、一个 ASCII 句点和原始请求体字节。重新序列化 JSON 会改变签名输入。`verifyWebhook` 校验签名、事件格式及本机与投递时间不超过 300 秒的偏差。

以下接收函数适用于 Node.js 的 Web Request 接口。在入口限制请求体大小，例如 4 KiB。`saveOnce` 需要将事件写入持久收件箱，以 `id` 为唯一键并忽略重复插入，入库失败时抛错。重复事件也应返回 2xx。

```ts
import { verifyWebhook, type TerminalNotice } from '@travel/webhook'

export async function receive(request: Request, saveOnce: (notice: TerminalNotice) => Promise<void>) {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const secret = process.env.TRAVEL_WEBHOOK_SECRET
  if (!secret) return new Response(null, { status: 503 })
  const raw = new Uint8Array(await request.arrayBuffer())
  const notice = verifyWebhook(raw, request.headers, secret)
  if (!notice) return new Response(null, { status: 401 })
  await saveOnce(notice)
  return new Response(null, { status: 204 })
}
```
