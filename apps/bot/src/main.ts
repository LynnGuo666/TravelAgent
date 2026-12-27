import { startBot } from './feishu.js'

try {
  const close = await startBot(process.env)
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
} catch {
  console.error('飞书机器人未启动，请检查 FEISHU_APP_ID、FEISHU_APP_SECRET、TRAVEL_API_KEY、API 地址和状态目录。')
  process.exitCode = 1
}
