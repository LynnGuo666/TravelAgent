import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { localHosts, type Settings } from '@travel/config'
import { ServiceError, type Actor } from '@travel/store'

const cookieLife = 30 * 24 * 60 * 60
const digest = (data: string) => createHash('sha256').update(data).digest()
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
const sign = (key: string, value: string) =>
  createHmac('sha256', key)
    .update('travelsession:' + value)
    .digest('base64url')
const unauth = (): never => {
  throw new ServiceError(401, 'LOGIN', '请登录后继续。')
}

export function privateOwner(actor: Actor) {
  return 'owner' in actor ? actor.owner : unauth()
}

export function authentication(config: Settings) {
  const secure = config.base.startsWith('https:')
  const cookieName = secure ? '__Host-travel' : 'travel_' + config.port
  const cookieOptions = { path: '/', secure, httpOnly: true, sameSite: 'Lax' as const, maxAge: cookieLife }
  const logins = new Map<string, { count: number; expires: number }>()
  return {
    checkRequest(c: Context) {
      const origin = c.req.header('Origin')
      const host = new URL(c.req.url).hostname
      // Local browser mode must not be exposed through an arbitrary DNS name.
      if (!config.apiKey && !localHosts.has(host)) return false
      if (!origin || origin === config.base) return true
      return (
        localHosts.has(host) &&
        /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin) &&
        (!config.apiKey || origin === 'http://' + c.req.header('host'))
      )
    },
    login(c: Context, key: string) {
      if (!config.webKey) return unauth()
      const address = c.env?.incoming?.socket?.remoteAddress || 'local'
      const now = Date.now()
      for (const [ip, v] of logins) if (now > v.expires) logins.delete(ip)
      const attempt = logins.get(address) ?? { count: 0, expires: now + 60000 }
      if (attempt.count >= 12) throw new ServiceError(429, 'SLOW_DOWN', '登录尝试过多，请稍后再试。')
      if (!same(config.webKey, key)) {
        logins.set(address, { ...attempt, count: attempt.count + 1 })
        return unauth()
      }
      logins.delete(address)
      const stamp = String(now + cookieLife * 1000)
      setCookie(c, cookieName, stamp + '.' + sign(config.webKey, stamp), cookieOptions)
    },
    logout(c: Context) {
      setCookie(c, cookieName, '', { ...cookieOptions, maxAge: 0 })
    },
    actor(c: Context): Actor | undefined {
      const auth = c.req.header('Authorization')
      const token = c.req.header('X-Trip-Token')
      if (auth !== undefined) {
        if (token !== undefined || !config.apiKey || !same(auth, 'Bearer ' + config.apiKey)) return unauth()
        const owner = c.req.header('X-Travel-User') ?? 'default'
        if (!/^[a-zA-Z0-9_:@.-]{1,128}$/.test(owner))
          throw new ServiceError(422, 'USER_ID', '用户标识格式不正确。')
        return { owner }
      }
      if (token !== undefined) {
        if (!/^[A-Za-z0-9_-]{16,256}$/.test(token)) return unauth()
        return { token }
      }
      const cookie = getCookie(c, cookieName)
      if (config.webKey) {
        if (!cookie) return
        const [stamp, sig] = cookie.split('.')
        return stamp && Number(stamp) > Date.now() && sig && same(sig, sign(config.webKey, stamp))
          ? { owner: 'default' }
          : undefined
      }
      const secret =
        cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie) ? cookie : randomBytes(32).toString('base64url')
      if (!cookie || cookie !== secret) setCookie(c, cookieName, secret, cookieOptions)
      return { owner: 'local:' + digest(secret).toString('hex') }
    },
  }
}
