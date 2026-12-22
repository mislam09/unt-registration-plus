import { expect } from '@playwright/test'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import type { Term } from '../shared/model'

/** The made-up term as the service lists it, beside any terms of UNT. */
export async function madeUpTerm(request: APIRequestContext) {
  const terms: Term[] = await (await request.get('/api/v1/terms')).json()
  const term = terms.find(({ kind }) => kind === 'synthetic')
  expect(term, 'Import the made-up term with: python -m planner_etl demo').toBeDefined()
  return term!
}

/**
 * Has the website plan the made-up term, whose few classes the tests know by number, even where the
 * service has terms of UNT, which the website would open instead. A route of the page itself, which a
 * test adds to answer in another way, goes before this one of its context.
 */
export async function planMadeUpTerm(context: BrowserContext) {
  const term = await madeUpTerm(context.request)
  await context.route('**/api/v1/terms', (route) => route.fulfill({ json: [term] }))
}

/**
 * Keeps the courses and pins of the example on screen as a schedule of the student's own, which other
 * courses join. Added to the example itself, they would take its place.
 */
export async function keepExample(page: Page) {
  await page.evaluate(() => {
    const key = 'planner:v1:demo'
    const plan = JSON.parse(localStorage.getItem(key)!)
    localStorage.setItem(key, JSON.stringify({ ...plan, example: false }))
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Weekly schedule' })).toBeVisible()
}
