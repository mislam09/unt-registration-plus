import { chromium, expect, test } from '@playwright/test'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import type { Grades } from '../shared/model'

/**
 * Regenerates the README images in docs/images. `npm run screenshots` runs this file after
 * `npm run build`, with the API and the demo term available as for `npm run test:e2e`. Each
 * capture starts from a fresh profile with a fixed window, locale, time zone and color scheme,
 * shows only synthetic data and waits until the page has settled, so a rerun on the same
 * platform redraws the same pixels. Fonts outside the planner come from the platform.
 */
test.skip(process.env.SCREENSHOTS !== '1', 'Run with SCREENSHOTS=1, as npm run screenshots does')

const images = resolve('docs/images')
const settings = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  locale: 'en-US',
  timezoneId: 'America/Chicago',
  colorScheme: 'light',
  reducedMotion: 'reduce',
} as const

async function capture(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  await mkdir(images, { recursive: true })
  const path = resolve(images, name)
  await page.screenshot({ path, fullPage, animations: 'disabled', caret: 'hide' })
  // Playwright writes compressed PNGs. Keep each image small enough for the README.
  expect((await stat(path)).size).toBeLessThan(250_000)
}

test('planner week view with the demo schedule', async ({ browser }) => {
  const context = await browser.newContext(settings)
  const page = await context.newPage()
  await page.goto('/')
  await expect(page.getByLabel('Academic term')).toHaveValue('demo-2027')
  await expect(page.getByText('Fictional classes and seats')).toBeVisible()
  await expect(page.locator('.option-bar b')).toHaveText(/^Option 1 of \d+$/)
  await expect(page.locator('.option-bar')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.plan-view')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.event').first()).toBeVisible()
  // The course list loads apart from the plan. Wait until it lists the demo courses.
  const courses = page.locator('.course-list')
  await expect(courses.locator('[data-course="ART 1300"]')).toBeVisible()
  await expect(courses.getByRole('status')).toHaveCount(0)
  await capture(page, 'planner-week.png')
  await context.close()
})

test('extension panel on a sanitized myUNT fixture', async () => {
  const extension = resolve('dist/extension')
  const context = await chromium.launchPersistentContext('', {
    ...settings,
    viewport: { width: 1100, height: 400 },
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  // A synthetic grade series with its coverage, so the image does not depend on imported data.
  const series = { source: 'Synthetic grade release', url: '', convention: 'Synthetic codes' }
  const grades: Grades = {
    records: [
      {
        ...series,
        period: '2025 Fall',
        instructor: 'Synthetic Instructor',
        counts: { A: 8, B: 4, C: 3 },
        sample: 15,
      },
    ],
    coverage: [{ ...series, period: '2025 Fall', shown: 1, excluded: [] }],
  }
  await context.route('**/api/v1/grades*', (route) => route.fulfill({ json: grades }))
  const page = await context.newPage()
  const url = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
  // Course Information expanded, as a student expands it before saving. Without myUNT's styles a
  // collapsed group still shows its fields, while the panel would ask the student to expand it.
  const fixture = (await readFile('extension/fixtures/class-options.html', 'utf8')).replace(
    'aria-expanded="false"',
    'aria-expanded="true"',
  )
  // Plain styles line up the fields and the section grid, and a note names the fixture, so the
  // image cannot pass for a myUNT page.
  const style =
    '<style>body{margin:16px;font:14px/1.4 sans-serif}h2{margin:12px 0 4px;font-size:16px}' +
    '.ps_detail-group>div{display:flex;gap:12px;margin:2px 0}' +
    '.ps_box-label{flex:0 0 110px;color:#555}' +
    'table{margin-top:12px;border-collapse:collapse;font-size:13px}' +
    'td{padding:4px 10px 4px 0;border-top:1px solid #ddd;vertical-align:top;white-space:nowrap}</style>'
  const note =
    '<p style="margin:0 0 12px;padding:8px 12px;background:#fff4d6;border:1px solid #d8b35a">' +
    'Test fixture: a reduced copy of the public myUNT class options structure with synthetic ' +
    'sections, as used by the extension tests. Not a UNT page.</p>'
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<!doctype html><html lang="en"><head>' +
        style +
        '</head><body>' +
        note +
        '<main>' +
        fixture +
        '</main></body></html>',
    }),
  )
  await page.goto(url)
  await expect.poll(() => texts(page)).toContainEqual('3 credits')
  const history = 'Grade history for CSCE 1030'
  await press(page, history)
  await expect.poll(() => texts(page)).toContainEqual(expect.stringContaining('Past grades do not'))
  await capture(page, 'extension-panel.png', true)
  await context.close()
})

/** Names of the accessibility tree's nodes with this role, closed shadow roots included. */
async function named(page: Page, role: string) {
  const cdp = await page.context().newCDPSession(page)
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true })
  const { nodes } = await cdp.send('Accessibility.queryAXTree', {
    backendNodeId: root.backendNodeId,
    role,
  })
  await cdp.detach()
  return nodes
    .filter((n) => !n.ignored)
    .map((n) => ({ name: String(n.name?.value ?? ''), node: n.backendDOMNodeId! }))
}

const texts = async (page: Page) => (await named(page, 'StaticText')).map((t) => t.name)

/** Clicks the panel's button with this name with a real input event, once there is one. */
async function press(page: Page, name: string) {
  await expect
    .poll(async () => (await named(page, 'button')).filter((b) => b.name === name).length)
    .toBe(1)
  const [{ node }] = (await named(page, 'button')).filter((b) => b.name === name)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.getDocument', { depth: -1, pierce: true })
  await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
  const { quads } = await cdp.send('DOM.getContentQuads', { backendNodeId: node })
  await cdp.detach()
  const [x1, y1, , , x3, y3] = quads[0]
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2)
}
