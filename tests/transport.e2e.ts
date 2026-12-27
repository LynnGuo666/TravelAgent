import { expect, test } from '@playwright/test'

const compareRequest = '1 月 5 日上海到北京，下午三点前到，坐高铁还是飞机划算？'

test('统一入口保留草稿，空铁排序不改选择，同段只计一张票', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/')
  const input = page.getByLabel('描述你的旅行需求')
  await input.fill(compareRequest)
  await expect(page.getByRole('button', { name: /^(行程规划|机票|火车票|空铁对比)$/ })).toHaveCount(0)
  await page.reload()
  await expect(input).toHaveValue(compareRequest)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await expect(page.getByRole('log').getByText(compareRequest, { exact: true })).toBeVisible()
  const results = page.getByRole('region', { name: '查票结果', exact: true })
  await expect(results.getByRole('heading', { name: '上海到北京' })).toBeVisible()
  await expect(results.locator('[data-travel-block]')).toHaveCount(2)
  await expect(results.getByRole('radiogroup')).toHaveCount(1)
  const row = results.locator('.tj-option-pick')
  await expect(row).toHaveCount(2)
  await expect(row.first()).toContainText('MU1000')
  await expect(row.first()).toContainText('2小时25分')
  const subtotal = page.locator('.cost-shortcut')
  await expect(subtotal).toContainText('¥550')
  const sort = results.getByRole('button', { name: /去程排序/ })
  for (const [label, number] of [
    ['低价优先', 'G100'],
    ['早到达', 'MU1000'],
    ['火车优先', 'G100'],
  ]) {
    await sort.click()
    await page.getByRole('menu').getByText(label, { exact: true }).click()
    await expect(row.first()).toContainText(number)
    await expect(subtotal).toContainText('¥550')
    await expect(page.locator('.plan-state')).toContainText('V1')
  }
  await row.first().click()
  await expect(subtotal).toContainText('¥520')
  await expect(page.locator('.plan-state')).toContainText('V2')
  await expect(page.locator('.tj-totals')).toContainText('¥520')
  await page.reload()
  await expect(row.filter({ hasText: 'G100' }).getByRole('radio')).toBeChecked()
  await expect(subtotal).toContainText('¥520')
  await page.getByRole('button', { name: '确认班次' }).click()
  const dialog = page.getByRole('dialog', { name: '确认所选班次？' })
  await expect(dialog).toContainText('不会预订或扣款')
  await dialog.getByRole('button', { name: '确认选择' }).click()
  await expect(page.locator('.confirmed')).toContainText('已确认选择')
  await page.getByRole('link', { name: '新对话' }).click()
  await expect(page).toHaveURL('/')
  await expect(input).toHaveValue('')
})

test('出发和到达时间按分钟取交集，排序与清空筛选不改变已选班次和预算', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByLabel('描述你的旅行需求').fill(compareRequest)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const results = page.getByRole('region', { name: '查票结果', exact: true })
  const rows = results.locator('.tj-option-pick')
  const flight = rows.filter({ hasText: 'MU1000' }).getByRole('radio')
  const filter = results.getByRole('button', { name: /去程时间筛选/ })
  const done = page.getByRole('button', { name: '完成', exact: true })
  const subtotal = page.locator('.cost-shortcut')
  await expect(flight).toBeChecked()

  // G100 departs at 07:00 and arrives at 12:00. The selected flight leaves at 08:30.
  await filter.click()
  await page.getByLabel('最早出发', { exact: true }).fill('07:00')
  await page.getByLabel('最晚出发', { exact: true }).fill('08:29')
  await page.getByLabel('最早到达', { exact: true }).fill('10:55')
  await page.getByLabel('最晚到达', { exact: true }).fill('12:00')
  await done.click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('G100')
  await expect(subtotal).toContainText('¥550')

  await results.getByRole('button', { name: /去程排序/ }).click()
  await page.getByRole('menu').getByText('早到达', { exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('G100')

  // The flight meets only the arrival window, the train only the departure window.
  await filter.click()
  await page.getByLabel('最晚到达', { exact: true }).fill('11:59')
  await done.click()
  await expect(results.getByText('没有符合时段的班次')).toBeVisible()
  await expect(rows).toHaveCount(0)
  await expect(subtotal).toContainText('¥550')
  await results.getByRole('button', { name: '清除时间筛选', exact: true }).click()
  await expect(rows).toHaveCount(2)
  await expect(flight).toBeChecked()
  await expect(subtotal).toContainText('¥550')
  await expect(page.locator('.plan-state')).toContainText('V1')
})

test('只说目的地，补充后查高铁，再在原页扩展行程', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('描述你的旅行需求').fill('我想去北京')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('什么时候去，有什么打算')
  await expect(page.getByText('什么时候去，有什么打算？', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '收起侧边栏' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '历史版本' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '工作区', includeHidden: true })).toHaveCount(0)
  const url = page.url()
  const chat = page.getByLabel('给旅笺发消息')
  const send = page.getByRole('button', { name: '发送消息' })
  const answer = '1 月 5 日从上海出发，找下午三点前到的高铁。'
  await chat.fill(answer)
  await send.click()
  const tickets = page.getByRole('region', { name: '查票结果' })
  await expect(tickets.locator('.tj-option-pick')).toContainText('G100')
  await expect(tickets.locator('[data-travel-block]')).toHaveCount(2)
  await expect(page.getByRole('button', { name: '历史版本' })).toBeVisible()
  await expect(log.getByText(answer, { exact: true })).toBeVisible()
  await expect(page).toHaveURL(url)

  await chat.fill('就坐这趟车，下午再帮我安排去景山公园走走。')
  await send.click()
  const plan = page.getByRole('region', { name: '旅行方案' })
  await expect(plan.getByRole('heading', { name: '北京半日游' })).toBeVisible()
  await expect(plan.locator('.tj-stop').first()).toContainText('G100')
  await expect(plan.locator('.tj-stop').last()).toContainText('景山公园散步')
  await expect(page.locator('.cost-shortcut')).toContainText('¥520')
  await expect(page.locator('.plan-state')).toContainText('V2')
  await expect(page).toHaveURL(url)
})

for (const [oldMode, request, number] of [
  ['train', '1 月 5 日上海飞北京，下午三点前落地的航班有哪些？', 'MU1000'],
  ['flight', '1 月 5 日上海去北京，哪趟高铁下午三点前能到？', 'G100'],
]) {
  test('手机打开旧链接仍按用户原话查票，忽略 mode=' + oldMode, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.goto('/?mode=' + oldMode)
    await page.getByLabel('描述你的旅行需求').fill(request)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    const tickets = page.getByRole('region', { name: '查票结果' })
    await expect(tickets.getByRole('radio')).toHaveCount(1)
    await expect(tickets.locator('.tj-option-pick')).toContainText(number)
    await expect(tickets.locator('[data-travel-block]')).toHaveCount(2)
    await expect(page.getByRole('link', { name: '新对话' })).toHaveAttribute('href', '/')
    await expect(page.getByRole('button', { name: '班次', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: '对话', exact: true }).click()
    await expect(page.getByRole('log').getByText(request, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '查看班次' }).click()
    await expect(tickets).toBeVisible()
  })
}
