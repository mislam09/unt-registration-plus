import { chromium, expect, test } from '@playwright/test'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { noticeKey, noticeVersion } from '../shared/consent'
import type { Grades } from '../shared/model'

/**
 * Draws the two README images in docs/images and the five store images, 1280 by 800 pixels each, in
 * docs/images/store. `npm run screenshots` runs this file after `npm run build`, with the API and the
 * demo term available as for `npm run test:e2e`. Each capture starts from a fresh profile with a
 * fixed window, locale, time zone and color scheme and waits until the page has settled, so a rerun
 * on the same platform redraws the same pixels. Fonts outside the planner come from the platform.
 *
 * The classes, seats and instructors shown are fictional and labelled so. The grades are UNT's, so
 * that the credit beside them holds, and no instructor is named with them.
 */
test.skip(process.env.SCREENSHOTS !== '1', 'Run with SCREENSHOTS=1, as npm run screenshots does')

const images = resolve('docs/images')
const settings = {
  locale: 'en-US',
  timezoneId: 'America/Chicago',
  colorScheme: 'light',
  reducedMotion: 'reduce',
} as const
const readme = { ...settings, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
// The store shows its images at half size, so theirs draw a smaller window with larger text.
const store = { ...settings, viewport: { width: 1152, height: 720 }, deviceScaleFactor: 10 / 9 }
// The demo's label, the grade chart and its credit fit one above the other only in a taller window.
const tall = { ...settings, viewport: { width: 1344, height: 840 }, deviceScaleFactor: 20 / 21 }

/**
 * The grades of CSCE 1030 in Fall 2025 as UNT released them, summed over its six sections with
 * grades. The same release lists 15 more sections without any.
 */
const release = {
  source: 'University of North Texas, via Grades LLC',
  url: 'https://foia.grades.llc/schools/unt/requests/2e79c251',
  convention: 'UNT 2023–25 grade codes',
  period: '2025 Fall',
}
const grades: Grades = {
  records: [
    {
      ...release,
      instructor: 'Six sections',
      counts: { A: 133, B: 97, C: 58, D: 30, F: 64, W: 41 },
      sample: 423,
    },
  ],
  coverage: [
    { ...release, shown: 6, excluded: [{ reason: 'no_grades', sections: 15, students: null }] },
  ],
}

async function capture(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  const path = resolve(images, name)
  await mkdir(dirname(path), { recursive: true })
  await page.screenshot({ path, fullPage, animations: 'disabled', caret: 'hide' })
  if (name.startsWith('store/')) expect(await size(path)).toEqual([1280, 800])
  // Playwright writes compressed PNGs. Keep each image small enough for a page that shows several.
  expect((await stat(path)).size).toBeLessThan(250_000)
}

/** The width and height a PNG file states in its header. */
async function size(path: string) {
  const header = await readFile(path)
  return [header.readUInt32BE(16), header.readUInt32BE(20)]
}

/** The planner's demo with its sample schedule, once everything has loaded. */
async function demo(browser: Browser, options: BrowserContextOptions) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  await page.route('**/api/v1/grades*', (route) => route.fulfill({ json: grades }))
  await page.goto('/demo')
  await expect(page.locator('.option-bar b')).toHaveText(/^Option 1 of \d+$/)
  await expect(page.locator('.option-bar')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.plan-view')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.event').first()).toBeVisible()
  await expect(page.getByText(/fictional/i).first()).toBeVisible()
  // The course list loads apart from the plan. Wait until it lists the demo courses.
  const courses = page.locator('.course-list')
  await expect(courses.locator('[data-course="ART 1300"]')).toBeVisible()
  await expect(courses.getByRole('status')).toHaveCount(0)
  return page
}

test('week view with the sample schedule', async ({ browser }) => {
  for (const [name, options] of [
    ['planner-week.png', readme],
    ['store/2-week.png', store],
  ] as const) {
    const page = await demo(browser, options)
    // The smaller window is scrolled past the empty first hour, so that every class is in view.
    if (options === store)
      await page.locator('.calendar-scroll').evaluate((week) => (week.scrollTop = week.scrollHeight))
    await capture(page, name)
    await page.context().close()
  }
})

test('planner dialogs with the sample schedule', async ({ browser }) => {
  const page = await demo(browser, store)
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await dialog.getByRole('button', { name: 'Option 2', exact: true }).click()
  await capture(page, 'store/3-compare.png')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByRole('button', { name: 'Calendar' })).toBeVisible()
  await capture(page, 'store/5-registration-list.png')
  await page.context().close()
})

test('past grades with their label and credit', async ({ browser }) => {
  const page = await demo(browser, tall)
  await page.locator('.course-list [data-course="CSCE 1030"] .course-link').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history', exact: true }).click()
  const credit = dialog.getByRole('link', { name: 'Source: UNT public records' })
  await credit.scrollIntoViewIfNeeded()
  for (const part of [
    dialog.getByText('Past grades and instructors of the real CSCE 1030 at UNT.'),
    dialog.getByRole('heading', { name: '423 students at UNT · Fall 2025' }),
    dialog.locator('.bars'),
    dialog.getByText('Grades from 6 sections of this course'),
    credit,
  ])
    await expect(part).toBeInViewport({ ratio: 1 })
  await capture(page, 'store/4-grade-history.png')
  await page.context().close()
})

/** The sample class options page with the extension's panel on it, its grades expanded. */
async function panel(options: BrowserContextOptions) {
  const extension = resolve('dist/extension')
  const context = await chromium.launchPersistentContext('', {
    ...options,
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  // The extension stays off until the student agrees to its data notice.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await worker.evaluate(([key, version]) => chrome.storage.local.set({ [key]: { version } }), [
    noticeKey,
    noticeVersion,
  ] as const)
  await context.route('**/api/v1/grades*', (route) => route.fulfill({ json: grades }))
  const page = await context.newPage()
  const url = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
  // Course Information expanded, as a student expands it before saving. Without myUNT's styles a
  // collapsed group still shows its fields, while the panel would ask the student to expand it.
  const fixture = (await readFile('extension/fixtures/class-options.html', 'utf8'))
    .replace('aria-expanded="false"', 'aria-expanded="true"')
    .replace(
      /(id="SSR_CRSE_INFO_V_DESCRLONG"\s*>)[^]*?(<\/span)/,
      '$1' +
        '1030. Computer Science I. 3 hours. Design and test small programs using functions, ' +
        'control flow, arrays and files.$2',
    )
  // Plain styles line up the fields and the section grid, and a note names the page as a sample.
  const style =
    '<style>body{margin:16px;font:14px/1.4 sans-serif}h2{margin:10px 0 4px;font-size:16px}' +
    '.note{margin:0 0 12px;padding:8px 12px;background:#eef1fe;border-radius:6px;font-weight:600}' +
    '.ps_detail-group>div{display:flex;gap:12px;margin:2px 0}' +
    '.ps_box-label{flex:0 0 110px;color:#555}' +
    'table{margin-top:12px;border-collapse:collapse;font-size:12.5px}' +
    'td{padding:4px 10px 4px 0;border-top:1px solid #ddd;vertical-align:top;white-space:nowrap}</style>'
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<!doctype html><html lang="en"><head>' +
        style +
        '</head><body><p class="note">Sample class search page with fictional sections</p><main>' +
        fixture +
        '</main></body></html>',
    }),
  )
  await page.goto(url)
  await expect.poll(() => texts(page)).toContainEqual('3 credits')
  await press(page, /^Grade.* CSCE 1030$/)
  await expect.poll(() => texts(page)).toContainEqual(expect.stringMatching(/^31\.4%?$/))
  return page
}

test('extension panel on a sample class options page', async () => {
  const page = await panel(store)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(720)
  await capture(page, 'store/1-class-options.png')
  await page.context().close()
  // The README image is as tall as the page.
  const whole = await panel({ ...readme, viewport: { width: 1100, height: 400 } })
  await capture(whole, 'extension-panel.png', true)
  await whole.context().close()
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
async function press(page: Page, name: RegExp) {
  const matching = async () => (await named(page, 'button')).filter((b) => name.test(b.name))
  await expect.poll(async () => (await matching()).length).toBe(1)
  const [{ node }] = await matching()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.getDocument', { depth: -1, pierce: true })
  await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
  const { quads } = await cdp.send('DOM.getContentQuads', { backendNodeId: node })
  await cdp.detach()
  const [x1, y1, , , x3, y3] = quads[0]
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2)
}
