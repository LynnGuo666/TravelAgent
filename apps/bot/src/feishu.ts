import * as Lark from '@larksuiteoapi/node-sdk'
import { TravelClient } from '@travel/sdk'
import { TravelBot, BotStore } from './index.js'

export function getBotConfig(env: NodeJS.ProcessEnv) {
  const appId = env.FEISHU_APP_ID?.trim()
  const appSecret = env.FEISHU_APP_SECRET?.trim()
  const apiKey = env.TRAVEL_API_KEY?.trim()
  if (!appId || !appSecret || !apiKey) {
    throw new Error('请设置 FEISHU_APP_ID、FEISHU_APP_SECRET 和 TRAVEL_API_KEY。')
  }
  const baseUrl = env.TRAVEL_API_URL ?? 'http://127.0.0.1:4180'
  const filename = env.TRAVEL_BOT_DB || '.data/feishu.sqlite'
  const allowedOpenIds = new Set((env.FEISHU_ALLOW_OPEN_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean))
  if (env.FEISHU_ALLOW_OPEN_IDS?.trim() && !allowedOpenIds.size) {
    throw new Error('FEISHU_ALLOW_OPEN_IDS 中没有有效的用户 ID。')
  }
  // Validate service configuration before opening the Feishu connection.
  new TravelClient({ baseUrl, apiKey })
  return { appId, appSecret, apiKey, baseUrl, filename, allowedOpenIds }
}

export async function startBot(env: NodeJS.ProcessEnv) {
  const { appId, appSecret, apiKey, baseUrl, filename, allowedOpenIds } = getBotConfig(env)
  const loggerLevel = Lark.LoggerLevel.fatal
  const sdk = new Lark.Client({ appId, appSecret, loggerLevel })
  const store = new BotStore(filename)
  const bot = new TravelBot({
    appId, allowedOpenIds, store,
    client: userId => new TravelClient({ baseUrl, apiKey, userId, timeoutMs: 15_000 }),
    send: async ({ replyTo, text, uuid }) => {
      const response = await sdk.im.v1.message.reply({
        path: { message_id: replyTo },
        data: { content: JSON.stringify({ text }), msg_type: 'text', uuid },
      })
      if (response.code !== 0) throw new Error('飞书回复未成功')
    },
    warn: message => console.warn(message),
  })

  let closing = false
  const dispatcher = new Lark.EventDispatcher({ loggerLevel }).register({
    'im.message.receive_v1': async event => {
      if (!closing) bot.receive(event)
    },
  })
  const ws = new Lark.WSClient({
    appId, appSecret, loggerLevel,
    autoReconnect: true, handshakeTimeoutMs: 15_000,
    onReady: () => console.log('旅笺已连接飞书。'),
    onError: () => {
      console.error('飞书连接失败，请检查应用配置。')
      process.exitCode = 1
      void close()
    },
  })

  const timer = setInterval(() => {
    void bot.tick().catch(() => console.error('飞书任务调度失败，请检查数据库。'))
  }, 1000)
  async function close() {
    if (closing) return
    closing = true
    clearInterval(timer)
    ws.close({ force: true })
    await bot.close()
  }
  try {
    await ws.start({ eventDispatcher: dispatcher })
    return close
  } catch (error) {
    await close()
    throw error
  }
}
