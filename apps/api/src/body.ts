import type { Context } from 'hono'
import type { z } from 'zod'
import { ServiceError } from '@travel/store'

export async function body<S extends z.ZodType>(c: Context, schema: S) {
  if (c.req.header('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new ServiceError(422, 'CONTENT_TYPE', '请发送 JSON 数据。')
  }
  const data = await c.req.json().catch(() => undefined)
  return schema.parse(data)
}
