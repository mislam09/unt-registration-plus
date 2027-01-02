import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { access, readFile } from 'node:fs/promises'

// The planner's development server does not serve the website, so this reads its files from the
// folders that the image build copies, under the policy that the API sends with every response.
const folders = ['site/public', 'frontend/public', 'shared', 'docs']
const font = 'node_modules/@fontsource-variable/inter/files'

async function find(path: string) {
  for (const file of [...folders.map((folder) => folder + path), path.replace('/fonts', font)])
    if (
      await access(file).then(
        () => true,
        () => false,
      )
    )
      return file
}

test.beforeEach(async ({ page, request }) => {
  const policy = (await request.get('/api/v1/health')).headers()['content-security-policy']
  expect(policy).toContain("default-src 'self'")
  const headers = { 'Content-Security-Policy': policy }
  await page.route('**', async (route) => {
    const { pathname } = new URL(route.request().url())
    const file = pathname.includes('.') && (await find(pathname))
    if (file) return route.fulfill({ path: file, headers })
    const name = pathname === '/' ? 'index' : pathname.slice(1)
    const known = ['index', 'privacy', 'legal', 'support', '4xx', '5xx'].includes(name)
    const html = await readFile('site/pages/' + (known ? name : '404') + '.html', 'utf8')
    return route.fulfill({
      status: known ? 200 : 404,
      contentType: 'text/html;charset=UTF-8',
      headers,
      // Without a configured address the server leaves these lines out.
      body: html.replace(/^.*\{\{site\}\}.*\n/gm, ''),
    })
  })
})

for (const path of ['/', '/privacy', '/legal', '/support', '/missing', '/4xx', '/5xx'])
  test('the page at ' + path + ' is accessible and fits narrow and wide windows', async ({ page }) => {
    const problems: string[] = []
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
    page.on('response', (r) => r.url().endsWith(path) || r.ok() || problems.push(r.url()))
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      for (const image of await page.getByRole('img').all()) {
        await image.scrollIntoViewIfNeeded()
        await expect
          .poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth))
          .toBeGreaterThan(0)
      }
      // The line above the footer starts and ends with the content above it.
      const edges = (selector: string) =>
        page
          .locator(selector)
          .evaluateAll((all) =>
            all.map((e) => [e.getBoundingClientRect().left, e.getBoundingClientRect().right]),
          )
      const [[brand], [link], [footer]] = await Promise.all([
        edges('header .brand'),
        edges('header nav'),
        edges('footer'),
      ])
      expect(footer[0]).toBe(brand[0])
      if (width === 1280) expect(footer[1]).toBe(link[1])
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze()
      expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
    }
    const expected = path === '/missing' ? [expect.stringContaining('404')] : []
    expect(problems.filter((p, i) => problems.indexOf(p) === i)).toEqual(expected)
    // The narrowest window that WCAG 1.4.10 names, with the text spacing that 1.4.12 names.
    await page.setViewportSize({ width: 320, height: 800 })
    await page.route('**/text-spacing.test.css', (route) =>
      route.fulfill({
        contentType: 'text/css',
        body: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
      }),
    )
    await page.addStyleTag({ url: '/text-spacing.test.css' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  })

test('the keyboard reaches the content first and shows where it is', async ({ page }) => {
  await page.goto('/')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  const get = page.getByRole('link', { name: 'Add to Chrome' }).first()
  await expect(get).toBeFocused()
  await expect(get).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Tab')
  const planner = page.getByRole('link', { name: 'Open the planner' }).first()
  await expect(planner).toBeFocused()
  await expect(planner).toHaveAttribute('href', '/planner')
})

test('the support page leads to the steps that install the extension', async ({ page }) => {
  await page.goto('/support')
  await page.getByRole('link', { name: 'the steps' }).click()
  await expect(page.getByRole('heading', { name: 'Install the extension' })).toBeInViewport()
  await expect(page.locator('#install').getByRole('listitem')).toHaveCount(3)
})

test('a link to a part of a page leaves space above it', async ({ page }) => {
  // Short enough that every one of these parts can reach the top of the window.
  await page.setViewportSize({ width: 1280, height: 400 })
  for (const link of ['/#install', '/legal#grade-data', '/support#update']) {
    await page.goto(link)
    const part = page.locator(link.slice(link.indexOf('#')))
    const top = () => part.evaluate((e) => e.getBoundingClientRect().top)
    await expect.poll(top, link).toBeGreaterThan(20)
    expect(await top(), link).toBeLessThan(40)
  }
})

test('a short page keeps its footer at the bottom of the window', async ({ page }) => {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto('/missing')
    const bottom = await page.locator('footer').evaluate((e) => e.getBoundingClientRect().bottom)
    expect(bottom).toBe(height)
  }
})
