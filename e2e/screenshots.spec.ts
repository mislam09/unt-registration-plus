import { chromium, expect, test } from '@playwright/test'
import { extensionArgs } from './launch'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { BrowserContextOptions, Locator, Page } from '@playwright/test'
import { noticeKey, noticeVersion } from '../shared/consent'
import type { Grades } from '../shared/model'
import { classPage, classPages } from './class-pages'

/**
 * Draws the two README images in docs/images and the five store images, 1280 by 800 pixels each, in
 * docs/images/store. `npm run screenshots` runs this file after `npm run build`, with the API and the
 * demo term available as for `npm run test:e2e`. Each test starts from a fresh profile with a fixed
 * window, locale, time zone and color scheme and waits until the page has settled, so a rerun on the
 * same platform redraws the same pixels. Fonts outside the planner come from the platform.
 *
 * The store images follow one student: the panel on a class options page, then the extension's own
 * planner with the four courses saved from such pages. The first image says that its page is a sample,
 * because myUNT's looks different. The planner in the others is the one that students get.
 *
 * Sections, seats and instructors are invented. The grades are UNT's, so that the credit beside them
 * holds, and no instructor is named with them.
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
const store = { ...settings, viewport: { width: 1224, height: 765 }, deviceScaleFactor: 160 / 153 }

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

/** Expects every element of each part whole on screen, so that no image shows one cut off. */
async function whole(...parts: Locator[]) {
  for (const part of parts) {
    await expect(part.first()).toBeVisible()
    for (const element of await part.all()) await expect(element).toBeInViewport({ ratio: 1 })
  }
}

/** The width and height a PNG file states in its header. */
async function size(path: string) {
  const header = await readFile(path)
  return [header.readUInt32BE(16), header.readUInt32BE(20)]
}

/** Waits until the planner shows its first schedule and nothing on it changes any more. */
async function settled(page: Page) {
  await expect(page.locator('.option-bar b')).toHaveText(/^Option 1 of \d+$/)
  await expect(page.locator('.option-bar')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.plan-view')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.event').first()).toBeVisible()
}

test('the website’s demo, for the README', async ({ browser }) => {
  const context = await browser.newContext(readme)
  const page = await context.newPage()
  await page.goto('/demo')
  await settled(page)
  await expect(page.getByText(/fictional/i).first()).toBeVisible()
  // The course list loads apart from the plan. Wait until it lists the demo courses.
  const courses = page.locator('.course-list')
  await expect(courses.locator('[data-course="ART 1300"]')).toBeVisible()
  await expect(courses.getByRole('status')).toHaveCount(0)
  await capture(page, 'planner-week.png')
  await context.close()
})

/** A fresh profile with the extension, turned on, and the grades above for the course they are of. */
async function install(options: BrowserContextOptions) {
  const extension = resolve('dist/extension')
  const context = await chromium.launchPersistentContext('', {
    ...options,
    channel: 'chromium',
    headless: true,
    args: extensionArgs(extension),
  })
  // The extension stays off until the student agrees to its data notice.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await worker.evaluate(([key, version]) => chrome.storage.local.set({ [key]: { version } }), [
    noticeKey,
    noticeVersion,
  ] as const)
  await context.route('**/api/v1/grades?code=CSCE+1030', (route) => route.fulfill({ json: grades }))
  return { context, worker, page: await context.newPage() }
}

/** Answers the address of myUNT's class options with this page and opens it. */
async function openClass(page: Page, body: string) {
  const url = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
  await page.unroute(url)
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body }))
  await page.goto(url)
}

/** Expands the grades of CSCE 1030 in the panel. */
async function showGrades(page: Page) {
  await press(page, /^Grade.* CSCE 1030$/)
  await expect.poll(() => texts(page)).toContainEqual(expect.stringMatching(/^31\.4%?$/))
}

test('the extension from a class page to a registration list, for the store', async () => {
  test.setTimeout(60_000)
  const { context, worker, page } = await install(store)
  // The planner lists the course saved last first, so the one in the first image comes last.
  const [first, ...others] = classPages
  const save = async (count: number) => {
    await press(page, new RegExp(`^Save ${count} options$`))
    await expect.poll(() => texts(page)).toContainEqual('Saved on this device.')
  }
  for (const course of others.toReversed()) {
    await openClass(page, classPage(course))
    await save(course.options.length)
  }
  await openClass(page, classPage(first))
  await expect.poll(() => texts(page)).toContainEqual('3 credits')
  await showGrades(page)
  await whole(page.getByText('Sample class page'))
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(765)
  await capture(page, 'store/1-class-options.png')
  await save(first.options.length)

  // The planner shows the day of each save, which must not change with the day of the drawing.
  await worker.evaluate(async () => {
    const all = await chrome.storage.local.get<Record<string, { collected: string }>>(null)
    const listings = Object.entries(all).filter(([key]) => key.startsWith('listing:'))
    listings.sort(([, a], [, b]) => a.collected.localeCompare(b.collected))
    for (const [i, [, listing]] of listings.entries()) listing.collected = `2026-12-21T18:00:0${i}.000Z`
    await chrome.storage.local.set(Object.fromEntries(listings))
  })
  await page.clock.setFixedTime('2026-12-21T19:00:00Z')
  await page.goto(new URL('index.html', worker.url()).href)
  await page.getByRole('button', { name: 'Add 4 saved courses' }).click()
  await settled(page)
  await whole(page.locator('.course-row'), page.locator('.event'))
  await capture(page, 'store/2-week.png')

  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await dialog.getByRole('button', { name: 'Option 2', exact: true }).click()
  await whole(dialog.locator('.ranking'))
  await capture(page, 'store/3-compare.png')
  await page.keyboard.press('Escape')

  await page.locator('[data-course="CSCE 1030"] .course-link').click()
  await dialog.getByRole('button', { name: 'Grade history', exact: true }).click()
  await whole(
    dialog.getByRole('heading', { name: '423 students · Fall 2025' }),
    dialog.locator('.bar'),
    dialog.getByText('Grades from 6 sections of this course'),
    dialog.getByRole('link', { name: 'Source: UNT public records' }),
  )
  await capture(page, 'store/4-grade-history.png')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Registration list' }).click()
  await whole(dialog.getByRole('button', { name: 'Calendar' }), dialog.locator('.dialog-body > p.muted'))
  await capture(page, 'store/5-registration-list.png')
  await context.close()
})

test('the panel on a sample class page, for the README', async () => {
  // The image is as tall as the page.
  const { context, page } = await install({ ...readme, viewport: { width: 1100, height: 400 } })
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
  await openClass(
    page,
    '<!doctype html><html lang="en"><head>' +
      style +
      '</head><body><p class="note">Sample class search page with fictional sections</p><main>' +
      fixture +
      '</main></body></html>',
  )
  await expect.poll(() => texts(page)).toContainEqual('3 credits')
  await showGrades(page)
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
