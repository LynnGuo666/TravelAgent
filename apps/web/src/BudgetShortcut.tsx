import { useMemo } from 'react'
import { ChevronRight } from 'lucide-react'
import { calculateBudget, type Page } from '@travel/domain'
import { money } from '@travel/travel-ui'

export function BudgetShortcut({ page, onJump }: { page: Page; onJump: (id: string) => void }) {
  const block = page.blocks.find((part) => part.type === 'budget')
  const budget = useMemo(() => block && calculateBudget(page), [block, page])
  if (!block || !budget) return null

  // Mixed currencies and different levels of certainty stay separate. The
  // linked breakdown explains any missing, unverified or starting prices.
  const { totals, items } = budget
  const estimated = items.some((item) => item.total != null && item.quote.status === 'estimate')
  const quoted = items.some((item) => item.total != null && item.quote.status === 'quoted')
  const amount =
    totals.length === 1 && estimated !== quoted
      ? money(estimated ? totals[0].estimated : totals[0].quoted, totals[0].currency)
      : null

  return (
    <button type="button" className="cost-shortcut" onClick={() => onJump(block.id)}>
      {amount ? (
        <span>
          {estimated ? '估算小计' : '报价小计'} <strong>{amount}</strong>
        </span>
      ) : (
        '查看费用明细'
      )}
      <ChevronRight size={14} />
    </button>
  )
}
