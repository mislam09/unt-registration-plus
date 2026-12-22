import { expect } from '@playwright/test'
import type { APIRequestContext, BrowserContext } from '@playwright/test'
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
