import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4193'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  timeout: 30000,
  use: {
    baseURL,
    channel: process.platform === 'darwin' ? 'chrome' : undefined,
    launchOptions: { chromiumSandbox: true },
  },
  webServer: {
    command: 'node --import tsx apps/api/test/browser-server.ts',
    url: baseURL + '/healthz',
    reuseExistingServer: false,
  },
})
