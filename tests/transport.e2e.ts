import { expect, test } from '@playwright/test'

const request = '1 月 5 日上海到北京，下午三点前到'

test('切换查票方式保留草稿，空铁排序不改选择，同段只计一张票', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByLabel('描述你的旅行需求').fill(request)
  for (const name of ['火车票', '机票', '空铁对比']) {
    const button = page.getByRole('button', { name, exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('描述你的查票需求')).toHaveValue(request)
  }
  await page.reload()
  await expect(page.getByRole('button', { name: '空铁对比' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('描述你的查票需求')).toHaveValue(request)
  await page.getByRole('button', { name: '查票', exact: true }).click()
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
  await page.getByRole('link', { name: '再次查票' }).click()
  await expect(page.getByLabel('描述你的查票需求')).toHaveValue('')
})

for (const [mode, label, number] of [
  ['flight', '机票', 'MU1000'],
  ['train', '火车票', 'G100'],
]) {
  test('手机直接打开并单查' + label + '，不混入其他交通和旅行安排', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.goto('/?mode=' + mode)
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByLabel('描述你的查票需求').fill(request)
    await page.getByRole('button', { name: '查票', exact: true }).click()
    const tickets = page.getByRole('region', { name: '查票结果' })
    await expect(tickets.getByRole('radio')).toHaveCount(1)
    await expect(tickets.locator('.tj-option-pick')).toContainText(number)
    await expect(tickets.locator('[data-travel-block]')).toHaveCount(2)
    await expect(page.getByRole('link', { name: '再次查票' })).toHaveAttribute('href', '/?mode=' + mode)
    await expect(page.getByRole('button', { name: '班次', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: '对话', exact: true }).click()
    await expect(page.getByRole('log')).toContainText('只查' + label + '。' + request)
    await page.getByRole('button', { name: '查看班次' }).click()
    await expect(tickets).toBeVisible()
  })
}
