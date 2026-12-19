import { chromium, expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'

const extension = resolve('dist/extension')
const directory = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/'
const detail = directory + 'SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
const search = directory + 'SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL'
let context: BrowserContext
let page: Page

test.beforeEach(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  page = await context.newPage()
  page.setDefaultTimeout(8000)
})
test.afterEach(async () => {
  await context?.close()
})

async function fixture(url: string, file: string) {
  const body = await readFile('extension/fixtures/' + file + '.html', 'utf8')
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="en"><body><main>' + body + '</main></body></html>',
    }),
  )
  await page.goto(url)
}

test('injects once through PeopleSoft re-renders without changing the native listing', async () => {
  await fixture(search, 'search')
  const history = page.getByRole('button', { name: 'Grade history for CSCE 1030' })
  await expect(history).toHaveCount(1)
  await history.click()
  await expect(page.getByRole('status')).toContainText(/outcomes|No verified grade/)
  await page.evaluate(() => {
    const li = document.querySelector('li')!
    const next = li.cloneNode(true) as HTMLElement
    next.querySelector('unt-planner')?.remove()
    li.replaceWith(next)
  })
  await expect(history).toHaveCount(1)
  await expect(page.locator('a[id^=PTS_LIST_TITLE]')).toHaveText('CSCE 1030')
  await page.locator('li').evaluate((row) => row.remove())
  await expect(history).toHaveCount(0)
})

test('reports unavailable grade history without disturbing myUNT', async () => {
  await context.route('**/api/v1/grades*', (route) => route.abort())
  await fixture(search, 'search')
  const history = page.getByRole('button', { name: 'Grade history for CSCE 1030' })
  await history.click()
  await expect(page.getByRole('status')).toHaveText(
    'Grade history unavailable. You can still use myUNT.',
  )
  await expect(page.locator('a[id^=PTS_LIST_TITLE]')).toHaveText('CSCE 1030')
  await expect(page.getByText('2 Class Options Available')).toBeVisible()
})

test('preserves public options offline and opens the right term with a real solver', async () => {
  await fixture(detail, 'class-options')
  const save = page.getByRole('button', { name: 'Save 3 options' })
  await expect(save).toBeVisible()
  await context.setOffline(true)
  await save.click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  await context.setOffline(false)
  await expect(page.locator('tr')).toHaveCount(3)
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  await expect(planner.locator('.event')).toHaveCount(3)
  await planner.getByRole('button', { name: 'Registration list' }).click()
  await expect(planner.getByText('#90004')).toBeVisible()
  await expect(planner.getByText('#90005')).toBeVisible()
  await planner.reload()
  await expect(planner.locator('.event')).toHaveCount(3)
  const popup = await context.newPage()
  await popup.goto(new URL('popup.html', planner.url()).href)
  await expect(popup.getByRole('button', { name: 'CSCE 1030 · 2027 Spring' })).toBeVisible()
  await popup.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await expect(popup.getByText(/Open a course/)).toBeVisible()
})

test('never injects outside the supported page paths', async () => {
  await fixture(directory + 'UNSUPPORTED.GBL', 'class-options')
  await expect(page.locator('tr')).toHaveCount(3)
  await page.waitForTimeout(400)
  await expect(page.locator('unt-planner')).toHaveCount(0)
})

test('signed-out public myUNT class search', async () => {
  test.skip(process.env.LIVE_MYUNT !== '1', 'Opt-in check against the public registrar')
  test.setTimeout(85000)
  page.setDefaultTimeout(20000)
  await page.goto('https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL')
  await page.getByText('Search for Classes', { exact: true }).first().click()
  await page.locator('a[id^="SSR_CSTRMCUR_VW_DESCR"]').first().click()
  await page.locator('#PTS_KEYWORDS3').fill('CSCE 1030')
  await page.locator('#PTS_SRCH_BTN').click()
  const title = page.locator('a[id^="PTS_LIST_TITLE"]').first()
  await title.waitFor()
  const history = page.getByRole('button', { name: 'Grade history for CSCE 1030' })
  await expect(history).toHaveCount(1)
  await history.click()
  await expect(page.getByRole('status').filter({ hasText: /outcomes|No verified grade/ })).toHaveCount(1)
  await title.click()
  await page.locator('tr[id^="SSR_CLS_DTLS_VW"]').first().waitFor()
  const save = page.getByRole('button', { name: /^Save \d+ options?$/ })
  await expect(save).toHaveCount(1)
  await save.click()
  await expect(page.locator('unt-planner').getByRole('status')).toContainText('Saved on this device')
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue(/^public-/)
  await expect(planner.getByRole('button', { name: /Inspect CSCE 1030/ })).toBeVisible()
  await expect(planner.locator('.event').first()).toBeVisible()
  await page.locator('a[id^="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_"]').first().click()
  await expect(
    page
      .frameLocator('iframe[name^=ptModFrame]')
      .first()
      .getByText('Class Information', { exact: true })
      .first(),
  ).toBeVisible()
})
