import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { serverFromEnv } from './index.js'

// stdout is reserved for the MCP transport.
try {
  const server = serverFromEnv(process.env)
  await server.connect(new StdioServerTransport())
} catch {
  console.error('Travel MCP 启动失败，请检查 TRAVEL_API_URL、TRAVEL_API_KEY 和 TRAVEL_USER_ID。')
  process.exitCode = 1
}
