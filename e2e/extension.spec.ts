import { chromium, expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import type { Capture } from '../shared/public'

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

async function fixture(url: string, file: string, edit = (body: string) => body) {
  const body = edit(await readFile('extension/fixtures/' + file + '.html', 'utf8'))
  await page.unroute(url)
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="en"><body><main>' + body + '</main></body></html>',
    }),
  )
  await page.goto(url)
}

async function popup() {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const view = await context.newPage()
  await view.goto(new URL('popup.html', worker.url()).href)
  return view
}

const stored = (view: Page) =>
  view.evaluate(() => chrome.storage.local.get(null)) as Promise<Record<string, Capture>>

test('injects once through PeopleSoft re-renders without changing the native listing', async () => {
  await fixture(search, 'search')
  const history = page.getByRole('button', { name: 'Grade history for CSCE 1030' })
  await expect(history).toHaveCount(1)
  // The live region is exposed before its first message so the result is announced.
  await expect(page.getByRole('status')).toHaveText('')
  await expect(history).toHaveAttribute('aria-expanded', 'false')
  await history.click()
  await expect(page.getByRole('status')).toContainText(/outcomes|No verified grade/)
  await expect(history).toBeFocused()
  await expect(history).toHaveAttribute('aria-expanded', 'true')
  const details = page.locator('unt-planner .details')
  await expect(details).toBeVisible()
  await expect(details).toContainText(/Past grades do not predict a future section|No verified grade/)
  await history.click()
  await expect(details).toBeHidden()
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
  await expect(history).toBeFocused()
  await expect(history).toHaveAttribute('aria-expanded', 'false')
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
  await expect(page.getByRole('button', { name: 'Saved ✓' })).toBeFocused()
  await context.setOffline(false)
  await expect(page.locator('tr')).toHaveCount(3)
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  // The online lecture listed as "None" is asynchronous, so all three options can be scheduled.
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 3')
  await expect(planner.locator('.event')).toHaveCount(1)
  await expect(planner.locator('.async')).toContainText('CSCE 1030 · 400')
  await planner.getByRole('button', { name: 'Registration list' }).click()
  await expect(planner.getByText('#90001')).toBeVisible()
  await expect(planner.getByText('#90002')).toBeVisible()
  await planner.reload()
  await expect(planner.locator('.event')).toHaveCount(1)
  await expect(planner.locator('.async')).toContainText('CSCE 1030 · 400')
  // The general popup button opens the planner without re-adding a course the student removed.
  await planner.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await expect(planner.getByRole('heading', { name: 'Build your week' })).toBeVisible()
  await planner.close()
  const view = await popup()
  await expect(view.getByRole('button', { name: 'CSCE 1030 · 2027 Spring' })).toBeVisible()
  const reopened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'Open planner' }).click()
  const fresh = await reopened
  await expect(fresh.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  await expect(fresh.getByRole('heading', { name: 'Build your week' })).toBeVisible()
  const manage = await popup()
  await manage.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await expect(manage.getByText(/Open a course/)).toBeVisible()
})

test('reuses the planner tab and drops pins for a removed listing', async () => {
  await fixture(detail, 'class-options')
  await page.getByRole('button', { name: 'Save 3 options' }).click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await planner.getByRole('button', { name: /^CSCE 1030 COMPUTER SCIENCE I / }).click()
  await planner.getByRole('dialog').getByRole('button', { name: 'Pin section 002' }).click()
  await planner.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(planner.locator('.event')).toHaveCount(3)
  const tabs = context.pages().length

  await fixture(detail, 'class-options', (body) =>
    body.replaceAll('CSCE 1030', 'CSCE 1040').replaceAll('Class Nbr 9000', 'Class Nbr 9100'),
  )
  await page.getByRole('button', { name: 'Save 3 options' }).click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  await page.getByRole('button', { name: 'Open planner' }).click()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1030' })).toBeVisible()
  await expect(planner.locator('.event')).toHaveCount(4)
  expect(context.pages()).toHaveLength(tabs)

  const view = await popup()
  await view.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await expect(view.getByRole('button', { name: 'CSCE 1040 · 2027 Spring' })).toBeVisible()
  await planner.reload()
  await expect(planner.locator('.event')).toHaveCount(1)
  await expect(planner.locator('.event')).toHaveAccessibleName(/^CSCE 1040 · Section 301 · Monday/)
  await expect(planner.locator('.async')).toContainText('CSCE 1040 · 400')
  await expect(planner.getByRole('alert')).toHaveCount(0)
})

test('reads multi-line fields and seat states in Chromium and discloses unread rows', async () => {
  await fixture(detail, 'class-states')
  const link = page.getByText('Section 005 - Class Nbr 91005')
  await expect(page.getByRole('button', { name: 'Save 5 options' })).toBeVisible()
  await link.evaluate((a) => (a.textContent = 'Lecture 005 - Class Nbr 91005'))
  const partial = page.getByRole('button', { name: 'Save 4 of 5 options' })
  await expect(partial).toBeVisible()
  await expect(partial).toHaveAccessibleDescription(
    '1 shown option could not be read and will not be saved. Review it in myUNT.',
  )
  await page
    .getByText('Lecture 005 - Class Nbr 91005')
    .evaluate((a) => (a.textContent = 'Section 005 - Class Nbr 91005'))
  const save = page.getByRole('button', { name: 'Save 5 options' })
  await expect(save).toBeVisible()
  // Page scripts can reach the open shadow root, but their synthetic clicks are ignored.
  const tabs = context.pages().length
  await page.evaluate(() => {
    for (const button of document.querySelector('unt-planner')!.shadowRoot!.querySelectorAll('button'))
      button.click()
  })
  const history = page.getByRole('button', { name: 'Grade history for CSCE 1030' })
  await history.click()
  await expect(history).toHaveAttribute('aria-expanded', 'true')
  const details = page.locator('unt-planner .details')
  await expect(details).toContainText('Not saved on this device yet.')
  await expect(save).toBeVisible()
  expect(context.pages()).toHaveLength(tabs)
  await save.click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  const today = await page.evaluate(() => new Date().toLocaleDateString())
  await expect(details).toContainText('Saved on this device · snapshot dated ' + today + '.')

  const view = await popup()
  const sections = Object.fromEntries(
    (await stored(view))['listing:public-2027-Spring:CSCE 1030'].course.sections.map((s) => [
      s.classNumber,
      s,
    ]),
  )
  expect(sections['91001'].instructors.map((i) => i.name)).toEqual([
    'Instructor Sample',
    'Teacher Example',
  ])
  expect(sections['91001'].meetings.map((m) => [m.day, m.room, m.campus])).toEqual([
    [2, 'NTDP B185', 'Discovery Park'],
    [4, 'NTDP B185', 'Discovery Park'],
    [5, 'GAB 105', 'Denton'],
  ])
  expect(Object.values(sections).map((s) => [s.status, s.seats, s.timing])).toEqual([
    ['Open', 12, 'scheduled'],
    ['Closed', 0, 'scheduled'],
    ['Waitlist', null, 'scheduled'],
    ['Closed', null, 'scheduled'],
    ['Open', 5, 'unknown'],
  ])

  // A malformed entry is skipped; the popup and planner keep working.
  await view.evaluate(() =>
    chrome.storage.local.set({ 'listing:public-2027-Spring:MATH 1710': { term: 1 } }),
  )
  await view.reload()
  await expect(view.getByRole('button', { name: 'CSCE 1030 · 2027 Spring' })).toBeVisible()
  await expect(view.getByRole('alert')).toHaveCount(0)
  const opened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'CSCE 1030 · 2027 Spring' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  // Only the open section with confirmed times can be scheduled while open seats are required.
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 1')
  await expect(planner.locator('.event')).toHaveCount(3)
})

test('keeps eight-week dates from the listing in the planner and its calendar export', async () => {
  await fixture(detail, 'class-sessions')
  await page.getByRole('button', { name: 'Save 3 options' }).click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  const view = await popup()
  const { sections } = (await stored(view))['listing:public-2027-Spring:CSCE 1030'].course
  expect(
    sections.map((s) => [s.classNumber, ...s.meetings.map((m) => m.starts + ' ' + m.ends)]),
  ).toEqual([
    ['92001', '2027-01-11 2027-05-07', '2027-01-11 2027-05-07'],
    ['92081', '2027-01-11 2027-03-05', '2027-01-11 2027-03-05'],
    ['92082', '2027-03-08 2027-05-07', '2027-03-08 2027-05-07'],
  ])
  await view.close()
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  const course = planner.getByRole('button', { name: /^CSCE 1030 COMPUTER SCIENCE I / })
  await expect(course).toBeVisible()
  // Extension pages default to a smaller system font, which the planner overrides.
  expect(
    await planner.evaluate(() => {
      const body = getComputedStyle(document.body)
      return [body.fontSize, body.fontFamily.split(',')[0]]
    }),
  ).toEqual(['14px', 'Inter'])
  await course.click()
  const dialog = planner.getByRole('dialog')
  const row = (number: string) => dialog.locator('.section-row', { hasText: 'Section ' + number })
  await expect(row('081')).toContainText('Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5')
  await expect(row('082')).toContainText('Tue / Thu · 10:00–11:50 AM · Mar 8 – May 7')
  await expect(row('001')).toContainText('Mon / Wed · 9:00–9:50 AM')
  await expect(row('001')).not.toContainText(/Jan|May/)
  await dialog.getByRole('button', { name: 'Pin section 081' }).click()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(
    planner.getByRole('button', {
      name: /^CSCE 1030 · Section 081 · Thursday · 10:00–11:50 AM · Jan 11 – Mar 5 · NTDP B185/,
    }),
  ).toContainText('Jan 11 – Mar 5')
  await planner.getByRole('button', { name: 'Registration list' }).click()
  const download = planner.waitForEvent('download')
  await planner.getByRole('dialog').getByRole('button', { name: 'Calendar' }).click()
  const calendar = await readFile((await (await download).path())!, 'utf8')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270112T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TU')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270114T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TH')
})

test('opens the demo catalog term when nothing is saved and loads it from the API', async () => {
  const sent: string[] = []
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/v1/')) sent.push(request.method() + ' ' + url.pathname)
  })
  const view = await popup()
  await expect(view.getByText(/Open a course/)).toBeVisible()
  const opened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('demo-2027')
  await expect(planner.locator('.course-row')).toHaveCount(12)
  await expect(planner.locator('.event').first()).toBeVisible()
  expect(sent).toEqual(
    expect.arrayContaining([
      'GET /api/v1/terms',
      'GET /api/v1/courses',
      'GET /api/v1/courses/batch',
      'POST /api/v1/schedules/generate',
    ]),
  )
  expect(sent).not.toContain('POST /api/v1/schedules/preview')
})

test('schedules first- and second-half sections at the same time through preview', async () => {
  const previews: string[] = []
  context.on('request', (request) => {
    if (request.url().endsWith('/schedules/preview')) previews.push(request.postData()!)
  })
  // Sections 081 (Jan 11 – Mar 5) and 082 (Mar 8 – May 7) both meet Tue / Thu 10:00–11:50 AM.
  await fixture(detail, 'class-sessions')
  await page.getByRole('button', { name: 'Save 3 options' }).click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await fixture(detail, 'class-sessions', (body) =>
    body.replaceAll('CSCE 1030', 'CSCE 1040').replaceAll('Class Nbr 920', 'Class Nbr 930'),
  )
  await page.getByRole('button', { name: 'Save 3 options' }).click()
  await expect(page.getByRole('status')).toContainText('Saved on this device')
  await page.getByRole('button', { name: 'Open planner' }).click()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  const dialog = planner.getByRole('dialog')
  const pin = async (code: string, number: string) => {
    await planner.getByRole('button', { name: new RegExp('^' + code + ' COMPUTER SCIENCE I ') }).click()
    await dialog.getByRole('button', { name: 'Pin section ' + number }).click()
    await dialog.getByRole('button', { name: 'Close' }).click()
  }
  await pin('CSCE 1030', '081')
  await pin('CSCE 1040', '082')
  for (const name of [
    /^CSCE 1030 · Section 081 · Tuesday · 10:00–11:50 AM · Jan 11 – Mar 5 /,
    /^CSCE 1040 · Section 082 · Tuesday · 10:00–11:50 AM · Mar 8 – May 7 /,
  ])
    await expect(planner.getByRole('button', { name })).toBeVisible()
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 1')
  await expect(planner.locator('.option-bar .summary')).toContainText('(averaged over the term’s weeks)')
  const body = previews.at(-1)!
  expect(body).not.toMatch(/2027|CSCE|9200|9300/)
  // Offset 0 is the Monday of the earliest meeting date, January 11.
  type Group = { slots: { times: { from?: number; to?: number }[] }[] }
  const offsets = JSON.parse(body).groups.map((group: Group) =>
    group.slots.map((slot) => slot.times.map((time) => [time.from, time.to])),
  )
  const term = [0, 116],
    first = [0, 53],
    second = [56, 116]
  expect(offsets).toEqual([
    [
      [term, term],
      [first, first],
      [second, second],
    ],
    [
      [term, term],
      [first, first],
      [second, second],
    ],
  ])

  // Sections in the same half still conflict.
  await pin('CSCE 1040', '081')
  await expect(planner.getByRole('heading', { name: 'No compatible schedule' })).toBeVisible()
  await expect(
    planner.getByText('CSCE 1030 and CSCE 1040 overlap in every combination of eligible options.'),
  ).toBeVisible()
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
  const save = page.getByRole('button', { name: /^Save \d+ (of \d+ )?options?$/ })
  await expect(save).toHaveCount(1)
  await save.click()
  await expect(page.locator('unt-planner').getByRole('status')).toContainText('Saved on this device')
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue(/^public-/)
  await expect(planner.getByRole('button', { name: /^CSCE 1030 Computer Science I /i })).toBeVisible()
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
