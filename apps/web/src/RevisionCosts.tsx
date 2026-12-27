import { calculateBudget, type Page } from '@travel/domain'
import { money } from '@travel/travel-ui'

function amounts(page: Page) {
  const { totals, items } = calculateBudget(page)
  const values = new Map<string, { currency: string; label: string; value: number }>()
  for (const { currency, quoted, estimated } of totals) {
    // A missing subtotal differs from a confirmed free option. Keep each basis
    // and currency separate even when another kind of price was supplied.
    for (const status of ['quoted', 'estimate'] as const) {
      if (!items.some((i) => i.quote.currency === currency && i.quote.status === status && i.total != null))
        continue
      values.set(currency + '/' + status, {
        currency,
        label: status === 'quoted' ? '报价小计' : '估算小计',
        value: status === 'quoted' ? quoted : estimated,
      })
    }
  }
  return values
}

export function RevisionCosts({ before, after }: { before: Page; after: Page }) {
  const previous = amounts(before)
  const current = amounts(after)
  const keys = [...new Set([...previous.keys(), ...current.keys()])]
  if (!keys.length) return null
  return (
    <section className="revision-costs" aria-label="费用对照">
      {keys.map((key) => {
        const a = previous.get(key)
        const b = current.get(key)
        const { currency, label } = b ?? a!
        const delta = a && b ? b.value - a.value : null
        return (
          <p key={key}>
            <span>{label}</span>
            <strong>
              {delta === 0 ? (
                money(b!.value, currency)
              ) : (
                <>
                  {a ? money(a.value, currency) : '未计入'} → {b ? money(b.value, currency) : '未计入'}
                </>
              )}
            </strong>
            {delta != null && (
              <small>
                {delta === 0 ? '未变' : (delta > 0 ? '+' : '−') + money(Math.abs(delta), currency)}
              </small>
            )}
          </p>
        )
      })}
      <small>起价和待核金额不计入小计。历史价格仅供对照。</small>
    </section>
  )
}
