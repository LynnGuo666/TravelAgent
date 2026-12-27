import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Page, Quote } from '@travel/domain'
import { RevisionCosts } from '../src/RevisionCosts'

type Price = [Quote['status'], string, number | null]

function page(...prices: Price[]): Page {
  return {
    title: '比价',
    travellers: 2,
    blocks: prices.map(([status, currency, amount], i) => ({
      type: 'choices',
      id: String(i),
      title: '选择',
      kind: 'other',
      selectedId: 'a',
      options: [
        {
          id: 'a',
          title: '备选',
          quote: {
            source: '样例',
            observedAt: '',
            amount,
            currency,
            basis: i ? 'person' : 'stay',
            status,
          },
        },
      ],
    })),
  }
}

const compare = (before: Page, after: Page) =>
  renderToStaticMarkup(<RevisionCosts before={before} after={after} />)

it('整段住宿不重复乘人数，按币种和费用类型展示两个版本的差额', () => {
  const html = compare(
    page(['quoted', 'CNY', 217], ['estimate', 'CNY', 80], ['quoted', 'USD', 40]),
    page(['quoted', 'CNY', 1174], ['estimate', 'CNY', 60], ['quoted', 'USD', 40]),
  )
  expect(html).toContain('¥217 → ¥1,174')
  expect(html).toContain('+¥957')
  expect(html).toContain('¥160 → ¥120')
  expect(html).toContain('−¥40')
  expect(html).toContain('USD 80')
  expect(html).toContain('未变')
})

it('不将失去报价、起价和新增币种当作免费，保留有依据的零元', () => {
  const html = compare(
    page(['quoted', 'CNY', 217], ['starting', 'CNY', 20]),
    page(['unverified', 'CNY', 1174], ['estimate', 'JPY', 0]),
  )
  expect(html).toContain('¥217 → 未计入')
  expect(html).toContain('未计入 → JPY 0')
  expect(html).not.toContain('−¥')
  expect(html).not.toContain('1,174')
  expect(compare(page(['starting', 'CNY', 20]), page(['unverified', 'CNY', null]))).toBe('')
})
