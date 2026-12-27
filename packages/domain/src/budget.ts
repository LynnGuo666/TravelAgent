import type { Page, Quote } from './index.js'

export type Budget = {
  items: {
    blockId: string
    title: string
    option: string
    quote: Quote
    quantity: number
    total: number | null
  }[]
  totals: { currency: string; quoted: number; estimated: number }[]
  missing: string[]
}

// Convert to integer minor units once per line. Never add currencies together.
function scale(currency: string): number {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits
  return 10 ** (digits ?? 2)
}

export function calculateBudget(page: Page): Budget {
  const items: Budget['items'] = []
  const missing: string[] = []
  const sums = new Map<string, { quoted: number; estimated: number; unit: number }>()
  for (const block of page.blocks) {
    if (block.type !== 'choices') continue
    const option = block.options.find((o) => o.id === block.selectedId)
    if (!option?.quote || option.quote.amount == null) {
      missing.push(block.title)
      continue
    }
    const quote = option.quote
    // Room totals and group prices are already complete. Even older drafts
    // may contain a model-generated quantity equal to the number of nights.
    const count =
      quote.basis === 'person' || quote.basis === 'ticket'
        ? (block.quantity ?? page.travellers ?? 1)
        : quote.basis === 'night'
          ? quote.nights
          : 1
    let total: number | null = null
    if (count && (quote.status === 'quoted' || quote.status === 'estimate')) {
      const { currency } = quote
      const bucket = sums.get(currency) ?? { quoted: 0, estimated: 0, unit: scale(currency) }
      const value = Math.round((option.quote.amount * count + Number.EPSILON) * bucket.unit)
      if (quote.status === 'quoted') bucket.quoted += value
      else bucket.estimated += value
      sums.set(currency, bucket)
      total = value / bucket.unit
    }
    items.push({
      blockId: block.id,
      title: block.title,
      option: option.title,
      quote,
      quantity: count ?? 1,
      total,
    })
  }
  const totals = [...sums].map(([currency, sum]) => ({
    currency,
    quoted: sum.quoted / sum.unit,
    estimated: sum.estimated / sum.unit,
  }))
  return { items, totals, missing }
}
