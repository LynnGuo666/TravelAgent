/** Values stored by this UI are untrusted input, just like a pasted URL. */
export function readSetting(key: string): string | null {
  try {
    return sessionStorage.getItem('travel:' + key)
  } catch {
    return null
  }
}

export function saveSetting(key: string, value: string | null) {
  try {
    if (value == null) sessionStorage.removeItem('travel:' + key)
    else sessionStorage.setItem('travel:' + key, value)
    return true
  } catch {
    return false
  }
}

export function localDate(date: Date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

export function shortDate(value: string): string {
  const [, month, day] = value.split('-').map(Number)
  return month && day ? `${month}/${day}` : ''
}

export function formatTime(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  })
}
