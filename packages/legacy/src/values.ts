/** Only fixed messages are safe to include in a batch report. */
export class LegacyInputError extends Error {
  override name = 'LegacyInputError'
}

export type Row = Record<string, unknown>
export type Warnings = Set<string>

export function isRow(input: unknown): input is Row {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
}

export function row(input: unknown): Row {
  return isRow(input) ? input : {}
}

export function rows(input: unknown): Row[] {
  if (input == null) return []
  if (!Array.isArray(input) || !input.every(isRow)) {
    throw new LegacyInputError('旧行程中的对象列表格式无效，请检查交通、住宿、日程和反馈')
  }
  return input
}

export function text(input: unknown): string {
  if (typeof input !== 'string') return ''
  return input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/([?&](?:k|token|access_token|api_key)=)[^&#\s]+/gi, '$1***')
    .trim()
}

export function strings(input: unknown): string[] {
  return (Array.isArray(input) ? input : [input]).map(text).filter(Boolean)
}

export function key(input: unknown): string {
  return typeof input === 'number' && Number.isSafeInteger(input) ? String(input) : text(input)
}

export function positive(input: unknown, maximum: number): number | undefined {
  return typeof input === 'number' && Number.isInteger(input) && input > 0 && input <= maximum
    ? input : undefined
}

export function dayOf(input: unknown): string | undefined {
  const value = text(input).match(/^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/)?.[1]
  if (!value || Number.isNaN(Date.parse(value))) return
  return new Date(value).toISOString().slice(0, 10) === value ? value : undefined
}

export function addDays(day: string | undefined, offset: number): string | undefined {
  if (!day) return
  return new Date(Date.parse(day) + offset * 86_400_000).toISOString().slice(0, 10)
}

export function timestamp(input: unknown): string | undefined {
  const raw = text(input)
  if (!dayOf(raw) || !/^\d{4}-\d{2}-\d{2}[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/.test(raw)) return
  // Original travel-ui timestamps are in China Standard Time. Keep a stable instant in any TZ.
  const time = Date.parse(raw.replace(' ', 'T') + (/(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? '' : '+08:00'))
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}
