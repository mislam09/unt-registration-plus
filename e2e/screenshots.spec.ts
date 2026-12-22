import { expect, test } from '@playwright/test'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { injected, launch, workerOf } from './extension-tools'

/**
 * Draws the five store images in docs/images/store, 1280 by 800 pixels each, and the two larger ones
 * that the README and the website show, from the product as a student meets it. `npm run screenshots`
 * runs this file after `npm run build`, with the API available as for `npm run test:e2e` and a real
 * term imported.
 *
 * One student compares instructors in myUNT's public class search, signed out, saves class options and
 * plans with them in the extension. The website's planner shows the term's example schedule. Every
 * class, seat, instructor and grade is what myUNT and the grade records say on the day of the run, so
 * the courses below need another choice when one of their sections fills up or the term changes. Look at
 * every image before publishing it.
 *
 * The file asks myUNT for one page at a time, about twenty in all, and waits some seconds before each.
 */
test.skip(process.env.SCREENSHOTS !== '1', 'Run with npm run screenshots')

/** The term as myUNT's class search writes it. */
const term = '2027 Spring'

/** The search whose results are drawn. */
const keywords = 'United States history'

/**
 * The courses of the plan and the sections whose options the student saves. The page of the last one
 * is drawn. The planner lists the course saved last first.
 */
const courses = [
  { code: 'CHEM 1430', sections: ['304', '310'] },
  { code: 'CHEM 1410', sections: ['204'] },
  { code: 'MATH 1710', sections: ['721'] },
  { code: 'ENGL 1320', sections: ['059', '052'] },
  { code: 'HIST 2620', sections: ['700', '435', '205'] },
]

const settings = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  locale: 'en-US',
  timezoneId: 'America/Chicago',
  colorScheme: 'light',
  reducedMotion: 'reduce',
} as const

/** For what waits on myUNT, which sometimes takes half a minute to answer. */
const slow = { timeout: 90_000 }

const images = resolve(process.env.SCREENSHOTS_DIR || 'docs/images')

/**
 * Draws the page as it is, or a part of it. A store image has single pixels. The README and the website
 * show their images smaller than drawn, so those have double pixels.
 */
async function capture(page: Page, name: string, clip?: { x: number; y: number } & Size) {
  const store = name.startsWith('store/')
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  const path = resolve(images, name)
  await mkdir(dirname(path), { recursive: true })
  await page.screenshot({
    path,
    clip,
    scale: store ? 'css' : 'device',
    animations: 'disabled',
    caret: 'hide',
  })
  const { width, height } = clip ?? page.viewportSize()!
  expect(await size(path)).toEqual(store ? [1280, 800] : [2 * width, 2 * height])
  // Playwright writes compressed PNGs. Keep each image small enough for a page that shows several.
  expect((await stat(path)).size).toBeLessThan(store ? 250_000 : 500_000)
}

type Size = { width: number; height: number }

/** The width and height a PNG file states in its header. */
async function size(path: string) {
  const header = await readFile(path)
  return [header.readUInt32BE(16), header.readUInt32BE(20)]
}

/** Expects every element of each part whole on screen, so that no image shows one cut off. */
async function whole(...parts: Locator[]) {
  for (const part of parts) {
    await expect(part.first()).toBeVisible()
    for (const element of await part.all()) await expect(element).toBeInViewport({ ratio: 1 })
  }
}

/** Waits until myUNT has finished the request it is working on, during which it ignores clicks. */
async function settled(page: Page) {
  await page.waitForTimeout(300)
  await page.waitForFunction(() => {
    const { loader } = window as { loader?: { GetInProcess(): boolean } }
    return !loader?.GetInProcess()
  })
}

/** Waits some seconds, asks myUNT for a page and waits until all of it is there. */
async function ask(page: Page, act: () => Promise<unknown>, arrives: Locator) {
  await page.waitForTimeout(4000 + Math.random() * 2000)
  await act()
  await arrives.first().waitFor()
  await settled(page)
}

/** Opens the class search of the term, and returns what searches in it for keywords. */
async function openSearch(page: Page) {
  const result = page.locator('li[id^="PTS_RSLTS_LIST$"]')
  const keyword = page.locator('#PTS_KEYWORDS3')
  await page.goto('https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL')
  const terms = page.locator('a[id^="SSR_CSTRMCUR_VW_DESCR"]').filter({ hasText: term })
  const start = page.getByText('Search for Classes', { exact: true }).first()
  await ask(page, () => start.click(), terms)
  await ask(page, () => terms.first().click(), keyword)
  await keyword.fill(keywords)
  await ask(page, () => page.locator('#PTS_SRCH_BTN').click(), result)
  const address = page.url()
  return (text: string) => {
    const next = address.replace(/(?<=[?&]SEARCH_TEXT=)[^&]*/, encodeURIComponent(text))
    return ask(page, () => page.goto(next), result)
  }
}

/** Opens a course in the search results and saves these sections with the credits of the course. */
async function save(page: Page, { code, sections }: (typeof courses)[number]) {
  const ui = injected(page)
  const options = page.locator('tr[id^="SSR_CLS_DTLS_VW$"]')
  const title = page.locator('a[id^="PTS_LIST_TITLE$"]').filter({ hasText: code })
  await ask(page, () => title.click(), options)
  await expect.poll(ui.status, slow).toContain('Grades from ')
  // The page shows the credits when its course information is open.
  const information = page.locator('a#SSR_CLSRCH_F_WK_SSR_GROUP_BOX_3')
  const units = page.locator('#SSR_CLSRCH_F_WK_UNITS_RANGE')
  await ask(page, () => information.click(), units)
  await expect.poll(async () => (await ui.spoken()).join(), slow).toMatch(/\d credits?/)
  await information.click()
  await units.waitFor({ state: 'hidden' })
  await settled(page)
  await expect.poll(() => ui.count(/^Save option \d+,/), slow).toBe(await options.count())
  // The search lists open classes only, so a section that has filled up since is not there.
  const open = []
  for (const section of sections) {
    const button = new RegExp(`^Save option \\d+, .*\\b${section}$`)
    if (!(await ui.count(button))) continue
    await ui.click(button)
    await expect.poll(async () => (await ui.state(button))?.pressed).toBe(true)
    open.push(section)
  }
  expect(open, `open sections of ${code} among ${sections.join(', ')}`).not.toEqual([])
}

/** Scrolls the class page until the panel comes this far below myUNT's header, and returns its place. */
async function showPanel(page: Page, below: number) {
  const [place] = await injected(page).each<{ x: number; y: number }>(
    `function () {
      return [...this.querySelectorAll('.panel')].map((panel) => {
        panel.style.scrollMarginTop = '${below}px'
        panel.scrollIntoView()
        const { x, y } = panel.getBoundingClientRect()
        return { x, y }
      })
    }`,
  )
  return place
}

/** Waits until the planner shows its first schedule with all grades. */
async function planned(page: Page) {
  await expect(page.locator('.option-bar b')).toHaveText(/^Schedule 1 of \d+$/)
  await expect(page.locator('.option-bar')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.plan-view')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.event').first()).toContainText('GPA')
  await page.waitForLoadState('networkidle')
}

test('the extension from the class search to a registration list', async () => {
  test.setTimeout(900_000)
  const { context, page } = await launch(settings)
  page.setDefaultTimeout(slow.timeout)
  const ui = injected(page)

  const search = await openSearch(page)
  await expect.poll(async () => (await ui.spoken()).join(), slow).toContain('average GPA')
  await capture(page, 'store/2-search-results.png')

  for (const course of courses) {
    await search(course.code)
    await save(page, course)
  }
  const options = page.locator('tr[id^="SSR_CLS_DTLS_VW$"]')
  await showPanel(page, 0)
  await whole(options.nth(0), options.nth(1), options.nth(2).locator('.INSTRUCTOR > :last-child'))
  await capture(page, 'store/1-class-options.png')

  // The panel and the first two options, without the menu at the left of myUNT's page. The page
  // fits itself to a taller window, in which the panel lists more instructors.
  await page.setViewportSize({ width: 1280, height: 895 })
  await page.waitForTimeout(3000)
  const panel = await showPanel(page, 10)
  const part = { x: Math.round(panel.x) - 14, y: Math.round(panel.y) - 10, width: 992, height: 640 }
  await whole(options.nth(0), options.nth(1))
  const second = (await options.nth(1).boundingBox())!
  expect(second.y + second.height).toBeLessThanOrEqual(part.y + part.height)
  await capture(page, 'extension-panel.png', part)
  await page.setViewportSize(settings.viewport)

  await page.goto(new URL('index.html', (await workerOf(context)).url()).href)
  await page.getByRole('button', { name: `Add ${courses.length} saved courses` }).click()
  await planned(page)
  await whole(page.locator('.event'))
  await capture(page, 'store/3-week.png')

  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: /^Compare/ }).click()
  await dialog.getByRole('button', { name: 'Schedule 2', exact: true }).click()
  await whole(dialog.getByRole('table'), dialog.getByRole('button'))
  await capture(page, 'store/4-compare.png')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Registration list' }).click()
  await whole(dialog.getByRole('button'), dialog.getByRole('link'))
  await capture(page, 'store/5-registration-list.png')
  await context.close()
})

test.describe('on the website', () => {
  test.use({ ...settings, viewport: { width: 1120, height: 700 } })

  test("the planner with the term's example schedule", async ({ page }) => {
    await page.goto('/')
    await planned(page)
    await expect(page.getByRole('heading', { name: 'Example schedule' })).toBeVisible()
    await page.getByRole('button', { name: /^(My courses|In schedule)/ }).click()
    await whole(page.locator('.event'))
    await capture(page, 'planner-week.png')
  })
})
