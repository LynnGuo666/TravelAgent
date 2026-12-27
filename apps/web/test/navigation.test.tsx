import type { Page } from '@travel/domain'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { TripHeading } from '../src/TripHeading'
import { TripNavigation, tripSections } from '../src/TripNavigation'

const page: Page = {
  title: '杭州两天',
  travellers: 2,
  destination: '杭州',
  startDate: '2027-01-05',
  endDate: '2027-01-06',
  subtitle: '行程说明',
  summary: '行程说明',
  blocks: [
    { type: 'text', title: '游玩建议', id: 'note', text: '步行' },
    { type: 'timeline', id: 'one', title: '第一天', items: [{ title: '西湖' }] },
    { type: 'timeline', id: 'two', title: '第二天', items: [{ title: '运河' }] },
    { type: 'budget', id: 'cost', title: '总价' },
  ],
}

it('相同的日程类型只有一个入口，按实际区块顺序定位，第二天仍属于日程', () => {
  const sections = tripSections(page)
  expect([...sections.targets]).toEqual([
    ['timeline', 'one'],
    ['budget', 'cost'],
  ])
  expect(sections.entries.get('two')).toBe('timeline')
  const single = { ...page, blocks: page.blocks.slice(0, -1) }
  expect(
    renderToStaticMarkup(<TripNavigation page={single} area={{ current: null }} onJump={() => {}} />),
  ).toBe('')
})

it('标题已有目的地时不再重复，保留可展开的原始简介', () => {
  const html = renderToStaticMarkup(<TripHeading page={page} demo={false} />)
  expect(html.match(/杭州/g)).toHaveLength(1)
  expect(html).toContain('2027.01.05 – 01.06')
  expect(html).toContain('aria-expanded="false"')
  expect(html.match(/行程说明/g)).toHaveLength(1)
})
