import { expect, test } from '@playwright/test'
import type { BrowserContext, Locator, Page, Route } from '@playwright/test'
import { launch, workerOf } from './extension-tools'
import { planMadeUpTerm } from './made-up-term'
import { calculus, history, serveGrades, stored } from './saved-courses'

/**
 * A plan while the service cannot be reached, is busy or fails, once it answers again, and in a browser
 * whose storage is full.
 */

const refuse = (status: number) => (route: Route) =>
  route.fulfill({ status, contentType: 'application/json', body: '{}' })
const failures: [name: string, answer: (route: Route) => Promise<void>][] = [
  ['cannot be reached', (route) => route.abort('connectionrefused')],
  ['is busy', refuse(429)],
  ['fails', refuse(500)],
  ['restarts', refuse(503)],
]
const heading = (page: Page) => page.getByRole('heading', { name: 'Weekly schedule' })
const again = (within: Page | Locator) => within.getByRole('button', { name: 'Try again' }).first()
const unsaved = (page: Page) => page.getByRole('alert').filter({ hasText: 'not saving changes' })

test.describe('in the extension', () => {
  const key = 'planner:v1:public-2027-Spring'
  let context: BrowserContext
  let page: Page

  test.beforeEach(async () => {
    ;({ context, page } = await launch())
    await page.setViewportSize({ width: 1366, height: 844 })
    await serveGrades(context)
    await put({ ...stored(calculus, history), [key]: plan })
  })
  test.afterEach(async () => {
    await context?.close()
  })

  const plan = {
    codes: ['MATH 1710', 'HIST 2610'],
    option: 0,
    prefs: { pinned: ['90102'], excluded: [], blocked: [], preferredInstructors: [], latest: 1080 },
  }
  const put = async (entries: object) =>
    (await workerOf(context)).evaluate((entries) => chrome.storage.local.set(entries), entries)
  const kept = async () =>
    (await workerOf(context)).evaluate(
      async (key) => (await chrome.storage.local.get<Record<string, unknown>>(key))[key],
      key,
    )
  const open = async () => page.goto(new URL('index.html', (await workerOf(context)).url()).href)

  for (const [name, answer] of failures)
    test(`keeps the plan while the service ${name} and shows it afterwards`, async () => {
      await context.route('**/api/v1/schedules/preview', answer)
      await open()
      const alert = page.locator('.schedule').getByRole('alert')
      await expect(alert).toBeVisible()
      await expect(page.locator('.course-row')).toHaveCount(2)
      expect(await kept()).toMatchObject(plan)
      // A second failure is no dead end.
      await again(alert).click()
      await expect(alert).toBeVisible()
      await context.unroute('**/api/v1/schedules/preview', answer)
      await again(alert).click()
      await expect(page.locator('.event')).toHaveCount(4)
      await expect(alert).toHaveCount(0)
      expect(await kept()).toMatchObject(plan)
    })

  test('stays usable while the service is slow', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await context.route('**/api/v1/schedules/preview', async (route) => {
      await held
      await route.continue()
    })
    await open()
    await expect(page.getByRole('status').filter({ hasText: 'schedules…' })).toBeVisible()
    await page.locator('.course-row[data-course="MATH 1710"] .course-link').click()
    const pin = page.getByRole('dialog').getByRole('button', { name: 'Pin section 001' })
    await pin.click()
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    release()
    // The answer to the pin of before does not take the place of the newer one.
    await expect(page.locator('.event', { hasText: 'MATH 1710' })).toHaveCount(2)
    await expect(page.locator('.event', { hasText: 'Okonkwo-Lindqvist' })).toHaveCount(2)
    expect(await kept()).toMatchObject({ prefs: { pinned: ['90101'] } })
  })

  test('says that a full storage keeps no changes, and saves them once it has room', async () => {
    await open()
    await expect(page.locator('.event')).toHaveCount(4)
    await (
      await workerOf(context)
    ).evaluate(async () => {
      const { local } = chrome.storage
      const free = local.QUOTA_BYTES - (await local.getBytesInUse())
      await local.set({ filler: 'x'.repeat(free - 12) })
    })
    await page.getByRole('button', { name: 'Preferences' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: 'Ravi Castellan' }).check()
    await dialog.getByRole('checkbox', { name: 'Bernadette Okonkwo-Lindqvist' }).check()
    await dialog.getByRole('button', { name: 'Apply preferences' }).click()
    await expect(unsaved(page)).toBeVisible()
    await expect(page.locator('.event')).toHaveCount(4)
    expect(await kept()).toMatchObject({ prefs: { preferredInstructors: [] } })

    await (await workerOf(context)).evaluate(() => chrome.storage.local.remove('filler'))
    await page.locator('.course-row[data-course="MATH 1710"] .course-link').click()
    await dialog.getByRole('button', { name: 'Pin section 001' }).click()
    await expect(unsaved(page)).toHaveCount(0)
    expect(await kept()).toMatchObject({
      prefs: { pinned: ['90101'], preferredInstructors: ['90102-0', '90101-0'] },
    })
  })
})

test.describe('on the website', () => {
  test.beforeEach(({ context }) => planMadeUpTerm(context))

  const key = 'planner:v1:demo'
  const plan = {
    codes: ['BIOL 1710', 'ART 1300'],
    option: 0,
    prefs: { pinned: [], excluded: [], blocked: [], preferredInstructors: [], latest: 1080 },
  }
  const kept = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key)
  const start = (page: Page) =>
    page.addInitScript(
      ([key, plan]) => {
        if (!(key in localStorage)) localStorage.setItem(key, plan)
      },
      [key, JSON.stringify(plan)],
    )

  for (const [name, answer] of failures)
    test(`opens a stored plan after a service that ${name}`, async ({ page }) => {
      await start(page)
      await page.route('**/api/v1/**', answer)
      await page.goto('/planner')
      const alert = page.getByRole('alert')
      await expect(alert).toBeVisible()
      // The list of terms answers first, and the rest of the service fails a little longer.
      await page.unroute('**/api/v1/**', answer)
      await page.route(/\/api\/v1\/(courses|schedules|grades)/, answer)
      await again(alert).click()
      await expect(heading(page)).toBeVisible()
      await expect(again(page.locator('.schedule'))).toBeVisible()
      expect(await kept(page)).toMatchObject(plan)
      await page.unroute(/\/api\/v1\/(courses|schedules|grades)/, answer)
      await again(page.locator('.schedule')).click()
      await expect(page.locator('.event', { hasText: 'BIOL 1710' }).first()).toBeVisible()
      await expect(page.locator('.event', { hasText: 'ART 1300' }).first()).toBeVisible()
      expect(await kept(page)).toMatchObject(plan)
    })

  test('says that a full storage keeps no changes, and saves them once it has room', async ({
    page,
  }) => {
    await start(page)
    await page.goto('/planner')
    await expect(page.locator('.event', { hasText: 'BIOL 1710' }).first()).toBeVisible()
    await page.evaluate(() => {
      // The browser gives a site five megabytes. Halving fills the last of them.
      let text = 'x'.repeat(5 * 2 ** 20)
      for (let i = 0; text; i++)
        try {
          localStorage.setItem('filler' + i, text)
        } catch {
          text = text.slice(0, text.length / 2)
        }
    })
    await page.getByRole('button', { name: 'Add CSCE 1030' }).click()
    await expect(unsaved(page)).toBeVisible()
    await expect(page.locator('.event', { hasText: 'CSCE 1030' }).first()).toBeVisible()
    expect((await kept(page)).codes).toEqual(plan.codes)

    await page.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.startsWith('filler')) localStorage.removeItem(key)
    })
    await page.getByRole('button', { name: 'Remove ART 1300' }).click()
    await expect(unsaved(page)).toHaveCount(0)
    expect((await kept(page)).codes).toEqual(['BIOL 1710', 'CSCE 1030'])
  })
})
