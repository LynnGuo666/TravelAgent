import { expect, test, type Page } from '@playwright/test'

async function choose(page: Page, name: '浅色' | '深色' | '跟随系统') {
  // The theme menu closes on blur. Only interact with the foreground tab.
  await page.bringToFront()
  const button = page.getByRole('button', { name: /切换外观/ })
  await button.click()
  const menu = page.getByRole('menu', { name: '外观' })
  await menu.getByText(name, { exact: true }).click()
  await expect(menu).not.toBeVisible()
  await expect(button).toHaveAccessibleName('切换外观，当前' + name)
}

async function theme(page: Page, value: 'light' | 'dark') {
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-theme', value)
  await expect(root).toHaveCSS('color-scheme', value)
  await expect(root).toHaveCSS('background-color', value === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    'content',
    value === 'dark' ? '#000000' : '#ffffff',
  )
  await expect(page.locator('button:is(.primary, .bg-primary)').first()).toHaveCSS(
    'background-color',
    'rgb(0, 111, 238)',
  )
}

test('外观跟随各端系统，手选后同步其他标签页并跨刷新保留', async ({ page, context }) => {
  const admin = await context.newPage()
  await page.emulateMedia({ colorScheme: 'dark' })
  await admin.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await admin.goto('/admin')
  await theme(page, 'dark')
  await theme(admin, 'light')
  await choose(admin, '浅色')
  await theme(page, 'light')
  await page.reload()
  await theme(page, 'light')
  await choose(page, '深色')
  await theme(admin, 'dark')
  await choose(page, '跟随系统')
  await theme(admin, 'light')
  await theme(page, 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await theme(page, 'light')
  await admin.close()
})

test('隐私窗口不能写入浏览器存储时仍可切换主题', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('storage disabled', 'SecurityError')
      },
    })
  })
  await page.goto('/')
  await choose(page, '深色')
  await theme(page, 'dark')
  await choose(page, '浅色')
  await theme(page, 'light')
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled()
})

test('窄屏深色行程可导航、看简介、勾选和切回浅色，选择保持不变', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
  await page.goto('/')
  await choose(page, '深色')
  await page.getByRole('button', { name: '示例行程', exact: true }).click()
  const intro = page.getByRole('button', { name: '简介', exact: true })
  await expect(intro).toBeVisible()
  await theme(page, 'dark')
  await intro.click()
  await expect(page.locator('.trip-intro')).toBeVisible()
  await intro.click()
  await expect(page.locator('.trip-intro')).not.toBeVisible()
  const list = page.getByRole('navigation', { name: '行程定位' }).getByRole('button', { name: '清单' })
  await list.click()
  await expect(list).toHaveAttribute('aria-current', 'location')
  const check = page.getByRole('checkbox', { name: '核对博物馆的开放时间' })
  await expect(page.locator('.tj-list')).toBeInViewport()
  // The checkbox is controlled by the version acknowledged by the API.
  await check.click()
  await expect(check).toBeChecked()
  await expect(page.locator('.plan-state')).toContainText('V2')
  await choose(page, '浅色')
  await theme(page, 'light')
  await expect(check).toBeChecked()
  await page.reload()
  await expect(check).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
