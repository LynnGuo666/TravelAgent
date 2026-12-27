import { TravelApiError, TravelClient } from '@travel/sdk'

export const client = new TravelClient({ baseUrl: location.origin })

export type Config = Awaited<ReturnType<TravelClient['getConfig']>>

export function errorMessage(error: unknown) {
  if (error instanceof TravelApiError) {
    if (error.status === 401) return '需要访问密钥。请重新打开首页登录。'
    if (error.status === 403 || error.status === 404)
      return '行程不存在或没有访问权限，请核对链接，或联系分享者。'
    if (error.status === 409) return '行程已有新的变动。我会重新加载，请核对后再试。'
    if (error.status === 429) return '请求过于频繁，请稍候再试。'
    if (error.status >= 500) return '旅行服务暂时不可用，请稍后重试。'
    return error.message || '未能完成操作，请稍后重试。'
  }
  return '暂时连不上旅行服务，请检查网络后重试。'
}

export function newKey() {
  // randomUUID is unavailable in some non-secure development contexts.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
}

/** Only a relative path can leave this function. Never send tokens to an input URL. */
export function tripPath(text: string) {
  try {
    const url = new URL(text.trim(), location.origin)
    if (!/^https?:$/.test(url.protocol) || !/^\/t\/[\w-]+\/?$/.test(url.pathname)) return null
    const token = url.searchParams.get('k')
    return url.pathname.replace(/\/$/, '') + (token ? '?k=' + encodeURIComponent(token) : '')
  } catch {
    return null
  }
}
