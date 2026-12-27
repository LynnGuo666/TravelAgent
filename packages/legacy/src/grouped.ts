import type { Block } from '@travel/domain'

import { group } from './choices.js'
import { dayOf, isRow, key, positive, row, rows, text, type Row, type Warnings } from './values.js'

/** Early snapshots stored rendered cards and daily lists, without provider quote fields. */
export function groupedSnapshot(input: Row, warnings: Warnings) {
  if (!Array.isArray(input.days) || !isRow(input.hero) || input.daysDetail != null || input.segments != null) return
  const hero = input.hero
  const options = row(input.options)
  const saved = row(rows(input.decisions).at(-1)?.selected)
  const choices: Block[] = []
  for (const [name, label] of [['outbound', '去程'], ['hotel', '住宿'], ['return', '返程']] as const) {
    const card = options[name]
    if (card == null) continue
    const offers = rows(isRow(card) ? card.items : card).map(item => {
      // A displayed price can include units, ranges or a party total. Keep it
      // visible without feeding even numeric strings to the quote calculator.
      const price = text(item.price)
      return {
        id: item.id, title: item.title, tags: item.tags, selected: item.selected, recommended: item.recommended,
        subtitle: [text(item.sub), price && '旧价 ' + price].filter(Boolean).join(' · '),
      }
    })
    if (!offers.length) continue
    choices.push(group(name === 'hotel' ? 'stay' : 'transport', { offers }, 'legacy-' + name,
      text(row(card).label) || label, key(saved[name]), warnings))
  }
  const daysDetail = rows(input.days).map(day => ({
    date: dayOf(day.date),
    title: [!dayOf(day.date) && text(day.date), text(day.title)].filter(Boolean).join(' · '),
    stops: rows(day.items).map(item => ({ name: item.text, arrive: item.time, note: item.note })),
  }))
  const startDate = daysDetail[0]?.date
  const travellers = positive(Number(text(hero.travelers).match(/^(\d+)\s*(?:人|位|名)?$/)?.[1]), 100)
  const trip: Row = {
    ...input, destCity: hero.destination, startDate, travellers, daysDetail,
    days: daysDetail.length || hero.days,
    subtitle: [text(input.subtitle), !startDate && text(hero.dates), !travellers && text(hero.travelers)]
      .filter(Boolean).join(' · '),
  }
  const breakdown = rows(row(input.budget).items)
    .map(item => [text(item.label), text(item.value)].filter(Boolean).join(' ')).filter(Boolean).join(' · ')
  return { trip, choices, breakdown: breakdown && '旧页明细（仅供参考） ' + breakdown }
}
