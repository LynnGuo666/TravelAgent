import { expect, it } from 'vitest'
import { settings, loadModelKey } from '../src/index.js'
it('默认只监听本机，外部部署需要显式安全配置', () => {
  expect(settings({}).host).toBe('127.0.0.1')
  expect(() => settings({ TRAVEL_HOST: '0.0.0.0' })).toThrow()
  expect(() => settings({ TRAVEL_PUBLIC_URL: 'http://outside.example' })).toThrow()
  const env = {
    TRAVEL_PUBLIC_URL: 'https://travel.example/',
    TRAVEL_API_KEY: 'A'.repeat(32),
    TRAVEL_HOST: '0.0.0.0',
  }
  expect(settings(env).base).toBe('https://travel.example')
})
it('直接提供的凭据优先于别名且与服务密钥隔离', () => {
  const env = {
    TRAVEL_AI_API_KEY: 'model',
    TRAVEL_AI_KEY_ENV: 'ALIAS',
    ALIAS: 'alias',
    TRAVEL_API_KEY: 'api',
  }
  loadModelKey(env)
  expect(env.TRAVEL_AI_API_KEY).toBe('model')
  env.TRAVEL_AI_API_KEY = ''
  loadModelKey(env)
  expect(env.TRAVEL_AI_API_KEY).toBe('alias')
  expect(env.TRAVEL_API_KEY).toBe('api')
})

it('本机可同时提供私有服务认证和隔离浏览器会话，对外监听不能开启此模式', () => {
  const opts = { TRAVEL_API_KEY: 'A'.repeat(30), TRAVEL_LOCAL_SESSIONS: 'true' }
  expect(settings(opts).apiKey).toBe(opts.TRAVEL_API_KEY)
  expect(settings(opts).webKey).toBeUndefined()
  expect(() =>
    settings({ ...opts, TRAVEL_HOST: '0.0.0.0', TRAVEL_PUBLIC_URL: 'https://travel.test' }),
  ).toThrow()
})

it('管理口令与供应商加密密钥须独立，未配置时不开放写入', () => {
  const api = 'a'.repeat(64)
  expect(() => settings({ TRAVEL_ADMIN_PASSWORD: 'short' })).toThrow()
  expect(() => settings({ TRAVEL_ADMIN_PASSWORD: api, TRAVEL_API_KEY: api })).toThrow()
  expect(() => settings({ TRAVEL_CREDENTIAL_KEY: api, TRAVEL_WEB_PASSWORD: api })).toThrow()
  expect(() => settings({ TRAVEL_CREDENTIAL_KEY: 'short' })).toThrow()
  expect(settings({}).vault.enabled).toBe(false)
  expect(() => settings({}).vault.seal({ dida: 'private' })).toThrow()
})
it('供应商密钥保存可跨重启读回，错误配置不得静默回退', () => {
  const env = { TRAVEL_CREDENTIAL_KEY: '12'.repeat(32) }
  const { vault } = settings(env)
  const credentials = { dida: 'sensitive-provider-key' }
  const saved = vault.seal(credentials)
  expect(saved).not.toContain(credentials.dida)
  expect(saved).not.toBe(vault.seal(credentials))
  expect(settings(env).vault.open(saved)).toEqual(credentials)
  expect(vault.open(vault.seal({}))).toEqual({})
  expect(() => settings({ TRAVEL_CREDENTIAL_KEY: '34'.repeat(32) }).vault.open(saved)).toThrow(/无法读取/)
})
