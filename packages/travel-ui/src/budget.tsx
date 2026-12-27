import { calculateBudget, type Page } from "@travel/domain"
import { ChevronDown } from "lucide-react"
import { basisText, money, quoteBasis, quoteStatus } from "./format.js"

export function Budget({ page, note }: { page: Page; note?: string }) {
  const { items, totals, missing } = calculateBudget(page)
  const excluded = items.filter(item => item.total == null)
  return (
    <div className="tj-budget">
      <dl>
        {items.map(({ blockId, title, option, quote, quantity, total }) => (
          <div className="tj-budget-row" key={blockId}>
            <dt>
              <strong>{title}</strong>
              <span>{option}</span>
              {quote.amount != null && total != null && (
                <span>{quote.basis === "stay" && quantity === 1
                  ? quoteBasis(quote)
                  : (quantity === 1 ? "" : money(quote.amount, quote.currency) + " × ") +
                    quantity + " " + basisText[quote.basis]}</span>
              )}
            </dt>
            <dd>
              <strong>{total == null ? "未计入" : money(total, quote.currency)}</strong>
              <span>{quoteStatus[quote.status]}</span>
            </dd>
          </div>
        ))}
      </dl>
      <div aria-live="polite" className="tj-totals">
        {totals.map(({ currency, quoted, estimated }) => {
          const available = items.filter(item => item.quote.currency === currency && item.total != null)
          if (!available.length) return null
          return (
            <div key={currency}>
              {available.some(item => item.quote.status === "quoted") && (
                <p><span>查询价小计</span><strong>{money(quoted, currency)}</strong></p>
              )}
              {available.some(item => item.quote.status === "estimate") && (
                <p><span>另计估算</span><strong>{money(estimated, currency)}</strong></p>
              )}
            </div>
          )
        })}
        {!items.some(item => item.total != null) && <p>暂无可计入的报价</p>}
      </div>
      {!!excluded.length && <p className="tj-budget-note">起价、待核实的报价和缺少晚数的每晚价格均未计入。</p>}
      {!!missing.length && <p className="tj-budget-note">{missing.join("、")}尚未选择或缺少报价。</p>}
      {!!totals.length && <p className="tj-budget-note">实际费用以预订时为准。</p>}
      {note && (
        <details className="tj-budget-details">
          <summary>费用说明 <ChevronDown size={14} aria-hidden /></summary>
          <p className="tj-note">{note}</p>
        </details>
      )}
    </div>
  )
}
