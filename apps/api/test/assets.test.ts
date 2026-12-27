import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { settings } from '@travel/config'
import { Store } from '@travel/store'
import { createApi } from '../src/index.js'

const script = '/assets/rolldown-runtime-3_BB9ymo.js'
const style = '/assets/index-il2AM0q-.css'
const directory = '/assets/folder-ABCDEFGH.js'
const other = ['/appearance.js', '/assets/main.js', '/assets/old-ab12.css', '/index-ABCDEFGH.js']
const config = settings({ TRAVEL_API_KEY: 'u'.repeat(32) })
let store: Store
let api: ReturnType<typeof createApi>
let webRoot: string

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'travel-assets-'))
  await mkdir(join(webRoot, directory), { recursive: true })
  for (const path of [script, style, ...other, '/index.html', directory + '/index.html']) {
    await writeFile(join(webRoot, path), 'sample')
  }
  store = await Store.open(':memory:', config.base)
  api = createApi(store, { ...config, webRoot }, { aiConfigured: false })
})

afterAll(async () => {
  await store.close()
  await rm(webRoot, { recursive: true, force: true })
})

it('只在完整返回带构建哈希的脚本或样式时允许浏览器复用', async () => {
  for (const path of [script, style]) {
    const response = await api.request(path)
    expect(await response.text()).toBe('sample')
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable')
    expect(response.headers.get('Vary')).toBe('Authorization, X-Trip-Token')
  }
})

it('入口、行程、后台、API、未版本化资源、查询参数和目录首页始终不缓存', async () => {
  for (const path of [
    '/',
    '/admin',
    '/admin/',
    '/t/demo?k=sample',
    '/v1/config',
    ...other,
    directory,
    script + '?k=sample',
    style + '?v=1',
  ]) {
    const response = await api.request(path)
    await response.text()
    expect(response.status, path).toBe(200)
    expect(response.headers.get('Cache-Control'), path).toBe('no-store')
  }
})

it('带凭据的请求、部分内容和异常响应不缓存', async () => {
  const cases: [string, HeadersInit, number][] = [
    [script, { Authorization: 'Bearer sample' }, 200],
    [style, { 'X-Trip-Token': 'sample' }, 200],
    [script, { Range: 'bytes=0-2' }, 206],
    [style, { Origin: 'https://untrusted.example' }, 403],
    ['/assets/missing-12345678.js', {}, 404],
    ['/v1/trips', {}, 401],
  ]
  for (const [path, headers, status] of cases) {
    const response = await api.request(path, { headers })
    await response.text()
    expect(response.status, path).toBe(status)
    expect(response.headers.get('Cache-Control'), path).toBe('no-store')
  }
})
