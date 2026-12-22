import { chromium, expect, test } from '@playwright/test'
import { extensionArgs } from './launch'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { noticeKey, noticeVersion } from '../shared/consent'
import {
  classInstructors,
  classPage,
  classPages,
  gradesOf,
  searchGrades,
  searchPage,
} from './class-pages'

/**
 * Draws the five store images in docs/images/store, 1280 by 800 pixels each, and the two of them that
 * the README and the website show in docs/images. `npm run screenshots` runs this file after
 * `npm run build`, with the API available as for `npm run test:e2e`. It starts from a fresh profile with
 * a fixed window, locale, time zone and color scheme and waits until the page has settled, so a rerun on
 * the same platform redraws the same images. Fonts outside the planner come from the platform.
 *
 * The images follow one student: the class options of a course, the search results that lead to
 * it, then the extension's own planner with the four courses saved from such pages. Every section, seat,
 * instructor and grade in them is invented, and each image says so. The first two do because their
 * pages stand in for myUNT's, and the others in a line that this file adds to the planner's header.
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

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  const path = resolve(images, name)
  await mkdir(dirname(path), { recursive: true })
  await page.screenshot({ path, animations: 'disabled', caret: 'hide' })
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
  await expect(page.locator('.option-bar b')).toHaveText(/^Schedule 1 of \d+$/)
  await expect(page.locator('.option-bar')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.plan-view')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.event').first()).toBeVisible()
}

/** A fresh profile with the extension, turned on. The service knows only the grades of these pages. */
async function install() {
  const extension = resolve('dist/extension')
  const context = await chromium.launchPersistentContext('', {
    ...settings,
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
  await context.route('**/api/v1/grades?*', (route) =>
    route.fulfill({ json: gradesOf(new URL(route.request().url()).searchParams.get('code')!) }),
  )
  for (const [route, json] of [
    ['grades/summary?*', { courses: searchGrades }],
    ['instructors?*', { instructors: classInstructors }],
  ] as const)
    await context.route('**/api/v1/' + route, (request) => request.fulfill({ json }))
  return { context, worker, page: await context.newPage() }
}

/** Answers one of myUNT's class search addresses with this page and opens it. */
async function openSample(page: Page, component: string, body: string) {
  const url = `https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.${component}.GBL`
  await page.unroute(url)
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body }))
  await page.goto(url)
}

const openClass = (page: Page, body: string) => openSample(page, 'SSR_MD_SP_FL', body)

/** Says in the planner's header that its classes, instructors and grades are samples. */
const labelled = (page: Page) =>
  page.locator('.term-select').evaluate((term) => {
    const label = document.createElement('small')
    label.textContent = 'Sample with fictional classes, instructors and grades'
    label.style.color = 'var(--muted)'
    term.after(label)
  })

test('the extension from a class page to a registration list', async () => {
  test.setTimeout(60_000)
  const { context, worker, page } = await install()
  // The planner lists the course saved last first, so the one in the first image comes last.
  const [first, ...others] = classPages
  const said = (text: string) => expect.poll(() => texts(page)).toContainEqual(text)
  const saveAll = async ({ options }: (typeof classPages)[number]) => {
    await press(page, /^Save all$/)
    await said(`${options.length} of ${options.length} options saved`)
  }
  // The pages show the day of each save, which must not change with the day of the drawing.
  const setDates = () =>
    worker.evaluate(async () => {
      const all = await chrome.storage.local.get<Record<string, { collected: string }>>(null)
      const listings = Object.entries(all).filter(([key]) => key.startsWith('listing:'))
      listings.sort(([, a], [, b]) => a.collected.localeCompare(b.collected))
      for (const [i, [, listing]] of listings.entries())
        listing.collected = `2026-12-21T18:00:0${i}.000Z`
      await chrome.storage.local.set(Object.fromEntries(listings))
    })
  for (const course of others.toReversed()) {
    await openClass(page, classPage(course))
    await saveAll(course)
  }
  await openClass(page, classPage(first))
  await said('3 credits')
  await said('Grades from Fall 2024 to Fall 2025')
  await press(page, /^Save option 2, /)
  await said('1 of 4 options saved')
  await setDates()
  await said('Saved seats from 12/21/2026')
  await page.evaluate(() => scrollTo(0, 0))
  // The lower edge falls between the third option and the fourth.
  await whole(page.getByText('Sample class page'), page.locator('tbody tr:nth-child(-n + 3)'))
  await capture(page, 'store/1-class-options.png')
  await capture(page, 'extension-panel.png')
  await saveAll(first)
  await setDates()

  await openSample(page, 'SSR_CLSRCH_ES_FL', searchPage)
  await said('Hollowell')
  await whole(page.getByText('Sample search page'), page.locator('li'))
  await capture(page, 'store/2-search-results.png')

  await page.clock.setFixedTime('2026-12-21T19:00:00Z')
  await page.goto(new URL('index.html', worker.url()).href)
  await page.getByRole('button', { name: 'Add 4 saved courses' }).click()
  await settled(page)
  await labelled(page)
  // The list of courses scrolls.
  await whole(page.locator('.course-row').first(), page.locator('.event'))
  await capture(page, 'store/3-week.png')
  await capture(page, 'planner-week.png')

  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await dialog.getByRole('button', { name: 'Schedule 2', exact: true }).click()
  await whole(dialog.locator('.ranking'))
  await capture(page, 'store/4-compare.png')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Registration list' }).click()
  await whole(dialog.getByRole('button', { name: 'Calendar' }), dialog.locator('.dialog-body > p.muted'))
  await capture(page, 'store/5-registration-list.png')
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
