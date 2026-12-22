import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { madeUpTerm } from './made-up-term'
import type { Term } from '../shared/model'

/** What the website does with plans in the browser once the service has other terms or classes. */

/**
 * The service after its catalog changed: it has a term of UNT alone, whose classes are those of the
 * made-up term.
 */
async function serveSpring(page: Page) {
  const { id, ...made } = await madeUpTerm(page.request)
  const spring: Term = {
    ...made,
    id: 'spring-2027',
    label: 'Spring 2027',
    kind: 'official',
    source: 'UNT class search',
  }
  await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [spring] }))
  await page.route(/\/api\/v1\/(courses|schedules)/, (route) => {
    const known = (text: string) => text.replace(spring.id, id)
    const body = route.request().postData()
    return route.continue({ url: known(route.request().url()), ...(body && { postData: known(body) }) })
  })
}

type Plan = { codes: string[]; option: number; prefs: Record<string, unknown> }
const plan = (codes: string[], prefs = {}): Plan => ({
  codes,
  option: 0,
  prefs: { pinned: [], excluded: [], blocked: [], preferredInstructors: [], ...prefs },
})
const keep = (page: Page, entries: Record<string, unknown>) =>
  page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries))
      if (!(key in localStorage)) localStorage.setItem(key, JSON.stringify(value))
  }, entries)
const kept = (page: Page, term: string): Promise<Plan> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), 'planner:v1:' + term)
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const notice = (page: Page) => page.locator('.notice').filter({ hasText: /no longer list/ })

test.beforeEach(({ page }) => serveSpring(page))

test('a plan of the demo term stays out of the plan for a term of UNT', async ({ page }) => {
  // As version 1.0.0 stored a plan of the website's demo and the term chosen last.
  const demo = { ...plan(['BIOL 1710'], { pinned: ['11002'], latest: 900 }), sample: false }
  await keep(page, {
    'planner:v1:demo': demo,
    'planner:term': { term: 'demo', at: '2026-12-20T18:00:00.000Z' },
  })
  await page.goto('/planner')
  await expect(heading(page, 'Example schedule')).toBeVisible()
  // One term needs no menu.
  await expect(page.locator('.term-select')).toHaveText('Spring 2027')
  await expect(page.locator('.event').first()).toBeVisible()
  await expect(page.locator('.schedule').getByText('BIOL 1710')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
  await expect(heading(page, 'Weekly schedule')).toBeVisible()
  await expect(page.locator('.event', { hasText: 'BIOL 1710' }).first()).toBeVisible()
  expect(await kept(page, 'spring-2027')).toMatchObject({ codes: ['BIOL 1710'], prefs: { pinned: [] } })
  expect(await kept(page, 'demo')).toEqual(demo)
})

test('a plan loses only what the next catalog no longer has', async ({ page }) => {
  // The classes that were chosen and the preferred instructor are gone, and both courses are not.
  const old = plan(['HIST 2610', 'MATH 1710'], {
    pinned: ['99999'],
    excluded: ['99998'],
    preferredInstructors: ['unt-class-search:someone-else'],
    latest: 1080,
  })
  await keep(page, { 'planner:v1:spring-2027': old })
  await page.goto('/planner')
  await expect(heading(page, 'Weekly schedule')).toBeVisible()
  await expect(page.locator('.event', { hasText: 'HIST 2610' }).first()).toBeVisible()
  await expect(page.locator('.event', { hasText: 'MATH 1710' }).first()).toBeVisible()
  await expect(notice(page)).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await kept(page, 'spring-2027')).toMatchObject({
    codes: ['HIST 2610', 'MATH 1710'],
    prefs: { pinned: [], excluded: [], latest: 1080 },
  })
  // It says so once.
  await page.reload()
  await expect(page.locator('.event').first()).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
})

test('a plan whose every course is gone starts anew and names them', async ({ page }) => {
  await keep(page, { 'planner:v1:spring-2027': plan(['ZZZZ 9998', 'ZZZZ 9999']) })
  await page.goto('/planner')
  await expect(heading(page, 'Build your week')).toBeVisible()
  await expect(notice(page)).toContainText('ZZZZ 9998')
  await expect(notice(page)).toContainText('ZZZZ 9999')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Load example schedule' }).click()
  await expect(page.locator('.event').first()).toBeVisible()
})
