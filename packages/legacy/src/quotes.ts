import type { Quote } from '@travel/domain'
import { dayOf, positive, row, text, timestamp, type Row, type Warnings } from './values.js'

function amount(value: unknown): number | null {
  if (typeof value === 'string' && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) {
    value = Number(value.replaceAll(',', ''))
  }
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e9 ? value : null
}

/**
 * travel-ui v3 copied Dida's nightly minimum into totalPrice. Never multiply it
 * by trip.days or present it as a stay total. Trust an explicit priceNote total
 * only when its currency and any recorded night count agree.
 */
function stayPrice(item: Row, warnings: Warnings): Pick<Quote, 'amount' | 'basis' | 'currency' | 'nights' | 'note'> {
  const raw = row(item.price)
  const note = text(item.priceNote) || text(raw.message)
  const currency = (text(item.currency) || text(raw.currency)).toUpperCase()
  const nights = positive(item.stayNights ?? item.nights, 365)
  const nightly = amount(item.nightlyPrice ?? raw.lowestPrice ?? item.displayPrice ?? item.price)
  const explicit = note.match(/(?:^|[^\d])(\d+)\s*晚总价\s*[:：]\s*([\d,.]+)\s*([a-z]{3})\b/i)
  const count = positive(Number(explicit?.[1]), 365)
  const total = amount(explicit?.[2])
  const code = explicit?.[3]?.toUpperCase()
  const quoted = item.hasPrice !== false && raw.hasPrice !== false
  if (quoted && code && count && total !== null) {
    if ((!currency || code === currency) && (!nights || count === nights)) {
      return { amount: total, basis: 'stay', currency: code, nights: count, note }
    }
    warnings.add('住宿晚数或币种冲突，未引用总价')
    return { amount: null, basis: 'stay', currency, nights, note }
  }
  const ambiguous = item.totalPrice != null && nightly === null
  if (ambiguous) warnings.add('住宿总价缺少明确依据，未引用')
  return {
    amount: quoted ? nightly : null,
    basis: 'night', currency, nights,
    note: note || (ambiguous ? '旧记录未区分每晚均价和入住总价' : '旧记录每晚参考价'),
  }
}

export function historicalQuote(
  item: Row, kind: 'stay' | 'transport' | 'ticket', date: string | undefined,
  queriedAt: unknown, warnings: Warnings,
): Quote {
  const source = text(item.source_label) || text(item.provider) || '旧行程'
  const observedAt = timestamp(item.queried_at ?? item.observedAt ?? queriedAt) ?? ''
  // The old site displayed ¥ for every amount. If no explicit currency survived,
  // retain that display convention with a warning, never a confirmed price.
  const values = kind === 'stay' ? stayPrice(item, warnings) : {
    amount: amount(item.total_price ?? item.totalPrice ?? item.price ?? item.startPrice),
    currency: text(item.currency).toUpperCase(),
    basis: kind === 'ticket' ? 'ticket' as const : 'person' as const,
    note: text(item.price_basis) || text(item.priceBasis) ||
      (kind === 'transport' && item.seat_availability === '无可售席别' ? '无可售席别' : ''),
  }
  const validCurrency = /^[A-Z]{3}$/.test(values.currency)
  const starting = kind === 'ticket' && (item.startingPrice === true || item.startPrice != null)
  const priceDate = dayOf(item.priceDate ?? item.departsDate)
  const note = [
    values.note,
    values.amount !== null && !validCurrency && '旧页按人民币展示，原始币种待核',
    values.amount !== null && (item.price_complete === false || item.priceComplete === false) && '价格不完整',
    starting && '区间起价，指定日期价格待核',
    values.amount !== null && '历史报价，需重新查询',
  ].filter(Boolean).join(' · ')
  return {
    ...values, currency: validCurrency ? values.currency : 'CNY', source, observedAt, note,
    status: starting ? 'starting' : 'unverified',
    date: kind === 'ticket' ? priceDate : date,
  }
}
