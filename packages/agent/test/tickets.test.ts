import { expect, it } from 'vitest'
import { calculateBudget } from '@travel/domain'
import { EvidenceBook } from '../src/evidence.js'
import { composePage } from '../src/page.js'

const places = [
  { name: '宋城', id: 'first', visitDate: '2027-01-05' },
  { name: '宋城', id: 'second', visitDate: '2027-01-06' },
]
const ticket = {
  id: 'same-product', provider: '示例', name: '宋城', productName: '演出票',
  price: 200, currency: 'CNY', priceDate: '2027-01-06', priceComplete: true,
}

it('同一景区游玩两天时按 ID 匹配当日价，歧义和冲突结果不能获得引用', () => {
  const book = new EvidenceBook()
  const report = book.collect('travel_search_attractions', { places }, { offers: [
    { ...ticket, placeId: 'second' }, { ...ticket, placeId: 'first' }, ticket,
    { ...ticket, placeId: 'second', requestedDate: '2027-01-05' },
    { ...ticket, placeId: 'unknown' },
  ] })
  expect(report).toMatchObject({ count: 2 })
  expect(book.get('q1.1')?.option.quote).toMatchObject({ visitDate: '2027-01-06', status: 'quoted' })
  expect(book.get('q1.2')?.option.quote).toMatchObject({ visitDate: '2027-01-05', status: 'unverified' })
})

it('相同起价对应不同游玩日，均不计入预算，出行范围按游玩日判断', () => {
  const book = new EvidenceBook()
  book.collect('travel_search_attractions', { places }, { offers: places.map(p => ({
    ...ticket, placeId: p.id, name: '杭州宋城', priceDate: '2027-01-15', startingPrice: true,
  })) })
  const publish = (endDate: string) => composePage({
    title: '两天宋城', startDate: '2027-01-05', endDate, reply: '推荐票种',
    blocks: places.map((p, i) => ({
      type: 'choices', kind: 'ticket', title: '演出票 ' + p.visitDate, id: p.id,
      options: [{ id: 'option', ref: 'q1.' + (i + 1) }],
    })),
  }, null, book, '2026-12-28T01:30:00+08:00').page!
  const budget = calculateBudget(publish('2027-01-06'))
  expect(budget.totals).toHaveLength(0)
  expect(budget.items.map(i => i.quote.visitDate)).toEqual(places.map(p => p.visitDate))
  expect(budget.items.every(i => i.quote.date === '2027-01-15' && i.total == null)).toBe(true)
  expect(() => publish('2027-01-05')).toThrow(/旧日期/)
})
