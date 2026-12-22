import { chromium, expect, test } from '@playwright/test'
import type { BrowserContext, Page, Worker } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { resolve } from 'node:path'
import { notice } from '../shared/consent'
import { extensionArgs } from './launch'
import { madeUpTerm, planMadeUpTerm } from './made-up-term'
import { spaceText } from './spacing'
import type { Term } from '../shared/model'
import type { Capture } from '../shared/public'

/** How the planner opens: in the extension from `dist/extension`, and on the website. */

async function audit(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const terms = (page: Page) => page.getByLabel('Academic term').locator('option')
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString()

test.describe('in the extension', () => {
  const extension = resolve('dist/extension')
  let context: BrowserContext
  let worker: Worker
  let planner: Page
  let requests: string[]

  test.beforeEach(async () => {
    context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1366, height: 844 },
      args: extensionArgs(extension),
    })
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    requests = []
    context.on('request', (request) => {
      const url = new URL(request.url())
      if (url.protocol.startsWith('http')) requests.push(request.method() + ' ' + url.pathname)
    })
    // The service says nothing to this release unless a test has it speak.
    await context.route('**/api/v1/meta', (route) => route.fulfill({ status: 404, body: '' }))
    planner = await context.newPage()
    planner.setDefaultTimeout(8000)
  })
  test.afterEach(async () => {
    await context?.close()
  })

  const store = (values: Record<string, unknown>) =>
    worker.evaluate((values) => chrome.storage.local.set(values), values)
  const stored = () => worker.evaluate(() => chrome.storage.local.get<Record<string, unknown>>(null))
  const plan = async () => (await stored())['planner:v1:public-2027-Spring']
  const remove = (key: string) => worker.evaluate((key) => chrome.storage.local.remove(key), key)
  const agree = () => store({ 'data-notice': { version: 1 } })
  const open = (query = '') => planner.goto(new URL('index.html' + query, worker.url()).href)

  /** A made-up course in the form the extension saves, meeting once a week for 50 minutes. */
  function listing(code: string, day: number, hour: number, options: Partial<Capture> = {}) {
    const { term = '2027 Spring', collected = daysAgo(0) } = options
    const number = String(90000 + hour * 10 + day)
    const capture: Capture = {
      term,
      collected,
      course: {
        code,
        title: 'Sample course',
        credits: 3,
        description: '',
        prerequisites: '',
        corequisites: '',
        sections: [
          {
            classNumber: number,
            number: '001',
            component: 'Lecture',
            mode: 'In person',
            status: 'Open',
            seats: 5,
            capacity: 30,
            timing: 'scheduled',
            instructors: [{ id: number + '-0', name: 'Sample Instructor' }],
            meetings: [
              { day, start: hour * 60, end: hour * 60 + 50, campus: 'Denton', room: 'GAB 105' },
            ].map((m) => ({ ...m, starts: null, ends: null })),
          },
        ],
        options: [[number]],
        matches: [],
      },
    }
    return { ['listing:public-' + term.replace(' ', '-') + ':' + code]: capture }
  }

  test('shows the data notice first and calls nothing before the student agrees', async () => {
    await store(listing('CSCE 1030', 1, 9))
    await open()
    await expect(heading(planner, notice.title)).toBeFocused()
    for (const point of notice.points) {
      await expect(heading(planner, point.heading)).toBeVisible()
      await expect(planner.getByText(point.text)).toBeVisible()
    }
    await expect(planner.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      /^http.*\/privacy$/,
    )
    await audit(planner)
    await planner.setViewportSize({ width: 360, height: 740 })
    expect(await fits(planner)).toBe(true)

    await planner.getByRole('button', { name: notice.decline }).click()
    await expect(heading(planner, 'UNT Registration Plus is off')).toBeFocused()
    await expect(planner.getByText('It reads nothing and sends nothing until you agree')).toBeVisible()
    await expect(planner.getByText('CSCE 1030')).toHaveCount(0)
    await audit(planner)
    await planner.reload()
    await expect(heading(planner, notice.title)).toBeVisible()
    await planner.getByRole('button', { name: notice.decline }).click()
    await planner.getByRole('button', { name: 'Show the notice' }).click()
    await expect(heading(planner, notice.title)).toBeFocused()
    expect(requests).toEqual([])

    await planner.getByRole('button', { name: notice.agree }).click()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    expect(await stored()).toMatchObject({ 'data-notice': { version: 1 } })
    await expect.poll(() => requests).toContain('GET /api/v1/meta')
  })

  test('looks like the welcome page and keeps its answer within reach', async () => {
    const welcome = await context.newPage()
    await welcome.goto(new URL('welcome.html', worker.url()).href)
    await open()
    const look = async (page: Page, title: string) => {
      await expect(page.getByRole('heading', { name: title })).toBeVisible()
      return page.evaluate(async (title) => {
        await document.fonts.ready
        const style = (e: Element) => {
          const { fontFamily, fontSize, fontWeight, letterSpacing } = getComputedStyle(e)
          return { fontFamily, fontSize, fontWeight, letterSpacing }
        }
        const box = (e: Element) => {
          const { left, width, height } = e.getBoundingClientRect()
          const { backgroundColor, borderRadius } = getComputedStyle(e)
          return { left, width, backgroundColor, borderRadius, height: e.matches('main') || height }
        }
        const heading = [...document.querySelectorAll('h1, h2')].find((h) => h.textContent === title)!
        const name = document.querySelector('.brand, h1')!
        return {
          fonts: [...document.fonts].map((font) => [font.family, font.status]),
          name: style(name),
          title: style(heading),
          text: style(heading.nextElementSibling!),
          card: box(document.querySelector('main')!),
          button: { ...box(document.querySelector('.primary')!) },
          label: style(document.querySelector('.primary')!).fontSize,
        }
      }, title)
    }
    for (const width of [1280, 360]) {
      for (const page of [planner, welcome]) await page.setViewportSize({ width, height: 700 })
      const first = await look(planner, notice.title)
      expect(first, 'notice at ' + width).toEqual(await look(welcome, notice.title))
      expect(first.fonts).toEqual([['Inter', 'loaded']])
    }
    // The buttons stay in view below a notice longer than the window, clear of what has the focus.
    const policy = planner.getByRole('link', { name: 'Privacy policy' })
    for (const height of [600, 800, 940]) {
      await planner.setViewportSize({ width: 1280, height })
      await planner.reload()
      const answer = planner.getByRole('button', { name: notice.agree })
      await expect(heading(planner, notice.title)).toBeFocused()
      await expect(answer).toBeInViewport({ ratio: 1 })
      await planner.keyboard.press('Tab')
      await expect(policy).toBeFocused()
      const [link, bar] = [(await policy.boundingBox())!, (await answer.boundingBox())!]
      expect(link.y + link.height, 'at a height of ' + height).toBeLessThan(bar.y)
    }
    await planner.getByRole('button', { name: notice.agree }).click()
    for (const width of [1280, 360]) {
      for (const page of [planner, welcome]) await page.setViewportSize({ width, height: 700 })
      expect(await look(planner, 'Save your first course'), 'steps at ' + width).toEqual(
        await look(welcome, 'Find a course'),
      )
    }
  })

  test('opens once the student agrees on another page of the extension', async () => {
    await open()
    await expect(heading(planner, notice.title)).toBeVisible()
    await agree()
    await expect(heading(planner, 'Save your first course')).toBeVisible()
    // Without the agreement, everything stops again.
    await remove('data-notice')
    await expect(heading(planner, notice.title)).toBeVisible()
  })

  test('starts with the steps to a first course and shows it once it is saved', async () => {
    await agree()
    await open()
    await expect(heading(planner, 'Save your first course')).toBeVisible()
    await expect(planner.getByRole('listitem')).toHaveCount(4)
    await expect(planner.getByRole('link', { name: 'Open class search' })).toHaveAttribute(
      'href',
      /^https:\/\/my\.unt\.edu\//,
    )
    await audit(planner)
    await planner.setViewportSize({ width: 360, height: 740 })
    expect(await fits(planner)).toBe(true)
    await expect(planner.getByRole('link', { name: 'See an example schedule' })).toHaveAttribute(
      'href',
      /^http.*\/planner$/,
    )
    await expect(planner.getByRole('button')).toHaveCount(0)

    await store(listing('CSCE 1030', 1, 9))
    await expect(heading(planner, 'Build your week')).toBeVisible()
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    await planner.getByRole('button', { name: 'Add CSCE 1030' }).click()
    await expect(planner.locator('.agenda-row')).toContainText('CSCE 1030')
    expect(requests.filter((r) => /terms|courses|generate/.test(r))).toEqual([])
  })

  test('shows saved courses in the term saved last', async () => {
    await agree()
    await store({
      ...listing('CSCE 1030', 1, 9, { collected: daysAgo(2) }),
      ...listing('HIST 2610', 2, 9, { collected: daysAgo(1), term: '2027 Summer' }),
    })
    await open()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Summer')
    await expect(planner.locator('.course-row')).toHaveCount(1)
    await expect(terms(planner)).toHaveText(['Summer 2027 · myUNT', 'Spring 2027 · myUNT'])

    // The chosen term opens next time, until a course of another term is saved.
    await planner.getByLabel('Academic term').selectOption('public-2027-Spring')
    await expect(planner.locator('.course-row')).toContainText('CSCE 1030')
    await planner.reload()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    await store(listing('MATH 1710', 3, 9, { term: '2027 Summer' }))
    await expect(terms(planner)).toHaveText(['Summer 2027 · myUNT', 'Spring 2027 · myUNT'])
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    await planner.reload()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Summer')
  })

  test('works without the service', async () => {
    await context.route('**/api/v1/**', (route) => route.abort())
    await agree()
    await open()
    await expect(heading(planner, 'Save your first course')).toBeVisible()
    await store(listing('CSCE 1030', 1, 9))
    await expect(planner.locator('.course-row')).toContainText('CSCE 1030')
    await expect(planner.getByRole('alert')).toHaveCount(0)
  })

  test('adds saved courses to the schedule with one action', async () => {
    await agree()
    await store({
      ...listing('CSCE 1030', 1, 9, { collected: daysAgo(0) }),
      ...listing('HIST 2610', 2, 9, { collected: daysAgo(1) }),
      ...listing('MATH 1710', 3, 9, { collected: daysAgo(9) }),
    })
    await open()
    const saved = planner.locator('.unplanned')
    await expect(saved).toContainText('3 saved courses to add')
    // Each course says when it was saved, and one that is more than a few days old stands out.
    const date = (code: string) => planner.locator('[data-course="' + code + '"] .saved-date')
    await expect(date('CSCE 1030')).toHaveText('Saved today')
    await expect(date('HIST 2610')).toHaveText('Saved yesterday')
    await expect(date('MATH 1710')).toHaveText(/^Saved [A-Z][a-z]{2} \d+(, \d{4})? · 9 days ago$/)
    await expect(date('MATH 1710')).toHaveClass(/old/)
    await expect(date('HIST 2610')).not.toHaveClass(/old/)
    await audit(planner)
    await planner.getByRole('button', { name: 'Add 3 saved courses' }).press('Enter')
    await expect(planner.locator('.event')).toHaveCount(3)
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    await expect(saved).toHaveCount(0)
    await expect(planner.getByRole('button', { name: 'My courses 3' })).toBeVisible()

    // A course removed from the schedule stays saved, and one saved later is offered with it.
    await planner.getByRole('button', { name: 'Remove HIST 2610' }).click()
    await expect(planner.locator('.event')).toHaveCount(2)
    await store(listing('ENGL 1310', 4, 9))
    await expect(saved).toContainText('2 saved courses to add')
    await expect(planner.locator('.event')).toHaveCount(2)
    await saved.getByRole('button', { name: 'Add all' }).click()
    await expect(planner.locator('.event')).toHaveCount(4)
    await planner.getByRole('button', { name: 'Remove ENGL 1310' }).click()
    await planner.getByRole('button', { name: 'Add ENGL 1310' }).click()
    await expect(planner.locator('.event')).toHaveCount(4)
    // The schedule is dimmed while it updates.
    await expect(planner.locator('.plan-view')).toHaveCSS('opacity', '1')
    await audit(planner)
  })

  test('adds as many saved courses as a schedule takes', async () => {
    await agree()
    const codes = Array.from({ length: 12 }, (_, i) => 'ART ' + (1000 + i))
    await store(
      Object.assign(
        {},
        ...codes.map((code, i) =>
          listing(code, 1 + (i % 5), 9 + Math.floor(i / 5), { collected: daysAgo(i) }),
        ),
      ),
    )
    await open()
    await planner.getByRole('button', { name: 'Add 10 saved courses' }).click()
    await expect(planner.getByRole('button', { name: 'My courses 10' })).toBeVisible()
    await expect(planner.locator('.event')).toHaveCount(10)
    await expect(planner.getByText('Ten courses chosen.')).toBeVisible()
    await expect(planner.locator('.unplanned')).toHaveCount(0)
    await planner.getByRole('button', { name: 'Remove ART 1003' }).click()
    await planner.locator('.unplanned').getByRole('button', { name: 'Add 1', exact: true }).click()
    await expect(planner.getByRole('button', { name: 'My courses 10' })).toBeVisible()
  })

  test('follows a listing saved again or removed on another page', async () => {
    await agree()
    await store({ ...listing('CSCE 1030', 1, 9), ...listing('HIST 2610', 2, 9) })
    await open()
    await planner.getByRole('button', { name: 'Add 2 saved courses' }).click()
    await expect(planner.locator('.event')).toHaveCount(2)
    await expect(planner.locator('.event').first()).toHaveAccessibleName(/^CSCE 1030 .* Monday/)
    await store(listing('CSCE 1030', 5, 13))
    await expect(planner.getByRole('button', { name: /^CSCE 1030 · .* · Friday · 1:00/ })).toBeVisible()
    await remove('listing:public-2027-Spring:HIST 2610')
    await expect(planner.locator('.event')).toHaveCount(1)
    await expect(planner.getByRole('button', { name: 'My courses 1' })).toBeVisible()
    // Undo brings back a course only while its listing is saved.
    await planner.getByRole('button', { name: 'Remove CSCE 1030' }).click()
    const undo = planner.getByRole('button', { name: 'Undo removing CSCE 1030' })
    await expect(undo).toBeVisible()
    await store(listing('HIST 2610', 2, 9))
    await expect(planner.locator('.course-row')).toHaveCount(2)
    await expect(undo).toBeVisible()
    await remove('listing:public-2027-Spring:CSCE 1030')
    await expect(planner.locator('.course-row')).toHaveCount(1)
    await expect(undo).toHaveCount(0)
    await remove('listing:public-2027-Spring:HIST 2610')
    await expect(heading(planner, 'Save your first course')).toBeVisible()
  })

  test('pins and restores only sections that the listing on screen has', async () => {
    await agree()
    await store({
      ...listing('CSCE 1030', 1, 9),
      ...listing('HIST 2610', 2, 9, { collected: daysAgo(1) }),
    })
    await open()
    await planner.getByRole('button', { name: 'Add 2 saved courses' }).click()
    await expect(planner.locator('.event')).toHaveCount(2)
    const course = planner.locator('[data-course="CSCE 1030"] .course-link')
    const details = planner.getByRole('dialog', { name: 'CSCE 1030' })

    // Open details follow a listing saved again.
    await course.click()
    await expect(details.getByText('90091')).toBeVisible()
    await store(listing('CSCE 1030', 5, 13))
    await expect(details.getByText('90135')).toBeVisible()
    await details.getByRole('button', { name: 'Pin section 001' }).click()
    await expect.poll(plan).toMatchObject({ prefs: { pinned: ['90135'] } })
    await planner.keyboard.press('Escape')
    await expect(planner.locator('.event')).toHaveCount(2)

    // Undoing a removal leaves out a pin that the listing no longer has.
    await planner.getByRole('button', { name: 'Remove CSCE 1030' }).click()
    await expect(planner.locator('.event')).toHaveCount(1)
    await store(listing('CSCE 1030', 3, 9))
    await expect(course).toContainText('CSCE 1030')
    await planner.getByRole('button', { name: 'Undo removing CSCE 1030' }).click()
    await expect(planner.getByRole('button', { name: /^CSCE 1030 · .* · Wednesday/ })).toBeVisible()
    await expect.poll(plan).toMatchObject({
      codes: ['CSCE 1030', 'HIST 2610'],
      prefs: { pinned: [] },
    })

    // Details close with the listing they show, and stay closed when the course is saved again.
    await course.click()
    await expect(details).toBeVisible()
    await remove('listing:public-2027-Spring:CSCE 1030')
    await expect(details).toHaveCount(0)
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    await expect(planner.locator('.schedule-head p')).toHaveText(/^1 course · /)
    await store(listing('CSCE 1030', 1, 9))
    await expect(course).toBeVisible()
    await expect(details).toHaveCount(0)
    await expect.poll(plan).toMatchObject({ codes: ['HIST 2610'] })
    await expect(planner.getByRole('alert')).toHaveCount(0)
  })

  test('keeps a course and its pins while its listing cannot be read', async () => {
    const key = 'listing:public-2027-Spring:CSCE 1030'
    const readable = listing('CSCE 1030', 1, 9)
    await agree()
    await store({ ...readable, ...listing('HIST 2610', 2, 9), ...listing('MATH 1710', 3, 9) })
    await open()
    await planner.getByRole('button', { name: 'Add CSCE 1030' }).click()
    await planner.getByRole('button', { name: 'Add HIST 2610' }).click()
    await planner.locator('[data-course="CSCE 1030"] .course-link').click()
    await planner.getByRole('button', { name: 'Pin section 001' }).click()
    await planner.keyboard.press('Escape')
    await expect(planner.locator('.event')).toHaveCount(2)

    // A later version saved this listing in a form of its own, before a rollback to this one.
    await store({ [key]: { ...readable[key], version: 2 } })
    const message = planner.getByRole('status').filter({ hasText: 'This version cannot read' })
    await expect(message).toContainText('CSCE 1030 (Spring 2027)')
    await expect(planner.locator('.event')).toHaveCount(1)
    await expect(planner.getByRole('button', { name: 'My courses 1' })).toBeVisible()
    await expect(planner.getByRole('alert')).toHaveCount(0)
    await audit(planner)
    // The plan holds on to the course through a reload and other changes.
    await planner.reload()
    await expect(message).toBeVisible()
    await planner.getByRole('button', { name: 'Add MATH 1710' }).click()
    await expect(planner.locator('.event')).toHaveCount(2)
    await planner.getByRole('button', { name: 'Remove HIST 2610' }).click()
    await expect(planner.locator('.event')).toHaveCount(1)
    await expect.poll(plan).toMatchObject({
      codes: ['CSCE 1030', 'MATH 1710'],
      prefs: { pinned: ['90091'] },
    })
    await store(readable)
    await expect(planner.locator('.event')).toHaveCount(2)
    await expect(message).toHaveCount(0)
    expect(await plan()).toMatchObject({ prefs: { pinned: ['90091'] } })

    // With nothing left to read, the first steps show below the message.
    for (const code of ['HIST 2610', 'MATH 1710']) await remove('listing:public-2027-Spring:' + code)
    await expect(planner.locator('.course-row')).toHaveCount(1)
    await store({ [key]: { ...readable[key], version: 2 } })
    await expect(heading(planner, 'Save your first course')).toBeVisible()
    await expect(message).toBeVisible()
    await planner.getByRole('button', { name: 'Dismiss message' }).click()
    await expect(message).toHaveCount(0)
    expect(await plan()).toMatchObject({ codes: ['CSCE 1030'], prefs: { pinned: ['90091'] } })

    // A course of a past term cannot be saved again, so it can also be removed for good.
    await planner.reload()
    await planner.getByRole('button', { name: 'Remove them' }).click()
    await expect(message).toHaveCount(0)
    await expect(heading(planner, 'Save your first course')).toBeFocused()
    expect(await stored()).not.toHaveProperty([key])
    // Nothing else is saved for the term, so its plan goes too.
    expect(await plan()).toBeUndefined()
  })

  test('says when a course is saved for another term and opens it', async () => {
    await agree()
    await store(listing('CSCE 1030', 1, 9))
    await open()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    const saved = planner.getByRole('status').filter({ hasText: / saved for / })
    await store(listing('HIST 2610', 2, 9))
    await expect(planner.locator('.course-row')).toHaveCount(2)
    await expect(saved).toHaveCount(0)
    await store(listing('MATH 1710', 3, 9, { term: '2027 Summer', collected: daysAgo(0) }))
    await expect(saved).toHaveText('MATH 1710 saved for Summer 2027.')
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    await audit(planner)
    await planner.setViewportSize({ width: 360, height: 740 })
    expect(await fits(planner)).toBe(true)
    await planner.setViewportSize({ width: 1366, height: 844 })
    await planner.getByRole('button', { name: 'Open Summer 2027' }).press('Enter')
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Summer')
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    await expect(saved).toHaveCount(0)
    // Going back does not offer it again, and dismissing the offer keeps the term.
    await planner.getByLabel('Academic term').selectOption('public-2027-Spring')
    await expect(planner.getByLabel('Academic term')).toBeFocused()
    await expect(planner.locator('.course-row')).toHaveCount(2)
    await expect(saved).toHaveCount(0)
    await store(listing('ENGL 1310', 4, 9, { term: '2027 Summer', collected: daysAgo(0) }))
    await expect(saved).toHaveText('ENGL 1310 saved for Summer 2027.')
    await planner.getByRole('button', { name: 'Dismiss message' }).click()
    await expect(saved).toHaveCount(0)
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  })

  test('moves plans out of the browsing data and keeps them', async () => {
    await agree()
    await store({ ...listing('CSCE 1030', 1, 9), ...listing('HIST 2610', 2, 9) })
    // A page of the extension that runs none of its code, to leave what an earlier version left.
    await planner.goto(new URL('mark.svg', worker.url()).href)
    await planner.evaluate(() => {
      localStorage.setItem('planner:term', 'demo-2027')
      const plan = {
        codes: ['HIST 2610'],
        option: 0,
        sample: false,
        prefs: { pinned: ['90092'], excluded: [], blocked: [], preferredInstructors: [], latest: 900 },
      }
      for (const id of ['public-2027-Spring', 'demo-2027'])
        localStorage.setItem('planner:v1:' + id, JSON.stringify(plan))
    })
    await open()
    await expect(planner.locator('.event')).toHaveCount(1)
    await expect(planner.locator('.event')).toHaveAccessibleName(/^HIST 2610 /)
    const key = 'planner:v1:public-2027-Spring'
    await expect
      .poll(async () => (await stored())[key])
      .toMatchObject({
        codes: ['HIST 2610'],
        prefs: { pinned: ['90092'], latest: 900 },
      })
    // The plan of its former demo term and the old form of the chosen term go.
    expect(await planner.evaluate(() => Object.keys(localStorage))).toEqual([])
    expect(JSON.stringify(await stored())).not.toContain('demo')

    // Clearing the browsing data takes localStorage with it and leaves the plan.
    await planner.getByRole('button', { name: 'Add CSCE 1030' }).click()
    await expect(planner.locator('.event')).toHaveCount(2)
    await planner.evaluate(() => localStorage.clear())
    await planner.reload()
    await expect(planner.locator('.event')).toHaveCount(2)
  })

  test('keeps two planner tabs in step', async () => {
    await agree()
    await store({
      ...listing('CSCE 1030', 1, 9),
      ...listing('HIST 2610', 2, 9, { collected: daysAgo(1) }),
    })
    await open()
    const other = await context.newPage()
    await other.goto(planner.url())
    await expect(heading(other, 'Build your week')).toBeVisible()
    await planner.getByRole('button', { name: 'Add 2 saved courses' }).click()
    await expect(other.locator('.event')).toHaveCount(2)
    // Undo brings back the plan that came from the first tab, which has to be stored once more.
    await other.getByRole('button', { name: 'Remove HIST 2610' }).click()
    await expect(planner.locator('.event')).toHaveCount(1)
    await other.getByRole('button', { name: 'Undo removing HIST 2610' }).click()
    await expect(planner.locator('.event')).toHaveCount(2)
    expect(await plan()).toMatchObject({ codes: ['CSCE 1030', 'HIST 2610'] })
    await other.reload()
    await expect(other.locator('.event')).toHaveCount(2)
    await other.getByRole('button', { name: 'Remove CSCE 1030' }).click()
    await expect(planner.locator('.event')).toHaveCount(1)
    await expect(planner.locator('.event')).toHaveAccessibleName(/^HIST 2610 /)
    await planner.reload()
    await expect(planner.locator('.event')).toHaveCount(1)
  })

  test('asks for an update when the service needs a newer version', async () => {
    await context.unroute('**/api/v1/meta')
    let meta: unknown = { apiVersion: 1, minExtensionVersion: '99.0', notice: null }
    await context.route('**/api/v1/meta', (route) => route.fulfill({ json: meta }))
    await agree()
    await open()
    await expect(heading(planner, 'Save your first course')).toBeVisible()
    const update = planner.getByRole('status').filter({ hasText: 'Update the extension.' })
    await expect(update).toContainText('needs version 99.0 or later')
    await expect(update.getByRole('link', { name: 'How to update' })).toHaveAttribute(
      'href',
      /\/support#update$/,
    )
    await audit(planner)
    const opened = context.waitForEvent('page')
    await planner.getByRole('button', { name: 'Open extensions page' }).click()
    await expect.poll(async () => (await opened).url()).toContain('chrome://extensions')

    // A message for everyone is plain text, whatever it holds.
    meta = { apiVersion: 1, minExtensionVersion: '1.0.0', notice: 'Back at 5 pm <b>today</b>.' }
    await store(listing('CSCE 1030', 1, 9))
    await planner.reload()
    await expect(planner.getByText('Back at 5 pm <b>today</b>.')).toBeVisible()
    await expect(update).toHaveCount(0)
    await audit(planner)
    await planner.getByRole('button', { name: 'Dismiss message' }).click()
    await expect(planner.getByText('Back at 5 pm')).toHaveCount(0)
    await expect(heading(planner, 'Build your week')).toBeVisible()
  })

  test('leaves the terms of the service to the website', async () => {
    // An earlier release could keep one as the chosen term and plan it.
    const served = { term: 'spring-2027', at: new Date(Date.now() + 86400000).toISOString() }
    await agree()
    await store({ 'planner:term': served })
    await open()
    await expect(heading(planner, 'Save your first course')).toBeVisible()
    await store({
      ...listing('CSCE 1030', 1, 9),
      ...listing('HIST 2610', 2, 9, { collected: daysAgo(1), term: '2027 Summer' }),
    })
    for (const query of ['', '?term=spring-2027']) {
      await open(query)
      await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
      await expect(terms(planner)).toHaveText(['Spring 2027 · myUNT', 'Summer 2027 · myUNT'])
    }
    await planner.getByRole('button', { name: 'Add CSCE 1030' }).click()
    await expect(planner.locator('.event')).toHaveCount(1)
    // What only a term of the service has: an example, a scope, one day for all seats and this link.
    await expect(planner.getByRole('button', { name: 'Start my own' })).toHaveCount(0)
    await expect(planner.getByText('Seats as of')).toHaveCount(0)
    await expect(planner.getByRole('link', { name: 'Chrome extension' })).toHaveCount(0)

    // The student's own choice takes the place of the one kept before.
    await planner.getByLabel('Academic term').selectOption('public-2027-Summer')
    await planner.reload()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Summer')
    expect((await stored())['planner:term']).toMatchObject({ term: 'public-2027-Summer' })
    expect(requests.filter((r) => /terms|courses|generate/.test(r))).toEqual([])
  })
})

test.describe('on the website', () => {
  test.beforeEach(({ context }) => planMadeUpTerm(context))

  /**
   * The service with terms of UNT beside the made-up one, whose classes stand in for theirs. An older
   * service leaves out what `more` adds.
   */
  async function realTerms(page: Page, more: Partial<Term>) {
    const made = await madeUpTerm(page.request)
    const { example, scope: _, ...plain } = made
    const real = { ...plain, kind: 'official', source: 'UNT class search', collected: '2026-12-22' }
    const spring = { ...real, id: 'spring-2027', label: 'Spring 2027', starts: '2027-01-11' }
    const fall = { ...real, id: 'fall-2027', label: 'Fall 2027', starts: '2027-08-23' }
    await page.route('**/api/v1/terms', (route) =>
      route.fulfill({ json: [made, spring, { ...fall, ...(more.scope && { example }), ...more }] }),
    )
    const known = (text: string) => text.replace(/(spring|fall)-2027/, made.id)
    await page.route(/\/api\/v1\/(courses|schedules)/, (route) => {
      const { url, postData } = { url: route.request().url(), postData: route.request().postData() }
      return route.continue({ url: known(url), ...(postData && { postData: known(postData) }) })
    })
  }
  const scope = 'UNT’s most-taken undergraduate courses'

  test('opens the newest term of UNT with its example and says what it covers', async ({ page }) => {
    await realTerms(page, { scope })
    await page.goto('/planner')
    await expect(page.locator('.event').first()).toBeVisible()
    await expect(terms(page)).toHaveText(['Fall 2027', 'Spring 2027'])
    await expect(page.getByLabel('Academic term')).toHaveValue('fall-2027')
    await expect(heading(page, 'Example schedule')).toBeVisible()
    await expect(page.getByRole('button', { name: 'My courses 4' })).toBeVisible()
    await expect(page.getByText(/demo|fictional|sample/i)).toHaveCount(0)

    // The list says once what it covers. Every view with seats says which day they are of.
    const note = page.locator('.list-note')
    await expect(note).toContainText(scope)
    await expect(note).toContainText('Seats as of December 22, 2026')
    const current = { name: 'Check myUNT' }
    await expect(note.getByRole('link', current)).toHaveAttribute('href', /^https:\/\/my\.unt\.edu\//)
    await page.locator('.course-link').first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('link', current)).toHaveAttribute('href', /^https:\/\/my\.unt\.edu\//)
    await dialog.locator('.section-row').last().scrollIntoViewIfNeeded()
    await expect(dialog.getByText('Seats as of December 22, 2026')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    // The footer says it only where the list is not beside the schedule.
    const footer = page.locator('footer').getByText('Seats as of December 22, 2026')
    for (const width of [901, 900, 390]) {
      await page.setViewportSize({ width, height: 844 })
      if (width === 900) await page.getByRole('button', { name: 'Schedule', exact: true }).click()
      await expect(note).toBeVisible({ visible: width > 900 })
      await expect(footer).toBeVisible({ visible: width <= 900 })
    }
    await page.setViewportSize({ width: 1366, height: 844 })

    // What the planner lacks can still be planned with the extension.
    await page.getByLabel('Find courses').fill('no such course')
    const hint = page.locator('.course-list .hint')
    await expect(hint).toContainText('The planner covers ' + scope + '.')
    await expect(hint.getByRole('link', { name: 'Chrome extension' })).toHaveAttribute('href', '/')
    await audit(page)
  })

  test('says that a class before the term needs a pin', async ({ page }) => {
    await realTerms(page, { scope })
    // BIOL 1710 gets the dates of a winter session for its first class.
    let winter = ''
    await page.route('**/api/v1/courses?*', async (route) => {
      const { id } = await madeUpTerm(page.request)
      const answer = await route.fetch({ url: route.request().url().replace('fall-2027', id) })
      const found = await answer.json()
      const course = found.items.find((c: { code: string }) => c.code === 'BIOL 1710')
      if (course) {
        const [first] = course.sections
        for (const held of [first, ...first.meetings])
          Object.assign(held, { starts: '2027-07-05', ends: '2027-08-06' })
        winter = first.classNumber
      }
      await route.fulfill({ json: found })
    })
    await page.goto('/planner')
    await page.getByRole('button', { name: /^BIOL 1710/ }).click()
    const dialog = page.getByRole('dialog')
    const rule = 'Before the term. Schedules use it only when you pin it.'
    await expect(dialog.getByText(rule)).toHaveCount(1)
    const row = dialog.locator('.section-row', { hasText: '#' + winter })
    await expect(row).toContainText('Jul 5 – Aug 6')
    await expect(row).toContainText(rule)
    await row.getByRole('button', { name: /^Pin/ }).click()
    await expect(dialog.getByText(rule)).toHaveCount(0)
  })

  test('starts empty in a term without an example, scope or section dates', async ({ page }) => {
    await realTerms(page, {})
    await page.goto('/planner')
    await expect(heading(page, 'Build your week')).toBeVisible()
    await expect(heading(page, 'Weekly schedule')).toBeVisible()
    await expect(page.getByRole('button', { name: /example/i })).toHaveCount(0)
    await expect(page.locator('.list-note')).toContainText('UNT class search')
    await page.getByLabel('Find courses').fill('no such course')
    const hint = page.locator('.course-list .hint p').first()
    await expect(hint).toHaveText('Try a different course code or clear your filters.')
    // Each term keeps its own plan, and the one chosen last opens next time.
    await page.getByRole('button', { name: 'Reset search' }).click()
    await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
    await expect(page.getByRole('button', { name: 'My courses 1' })).toBeVisible()
    await page.getByLabel('Academic term').selectOption('spring-2027')
    await expect(page.getByRole('button', { name: 'My courses 0' })).toBeVisible()
    await page.getByRole('button', { name: 'Add ART 1300' }).click()
    await page.reload()
    await expect(page.getByLabel('Academic term')).toHaveValue('spring-2027')
    await expect(page.locator('.schedule-head p')).toHaveText(/^1 course · /)
    await page.getByLabel('Academic term').selectOption('fall-2027')
    await expect(page.getByRole('button', { name: 'Remove BIOL 1710' })).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('Academic term')).toHaveValue('fall-2027')
  })

  test('opens the term of a plan when the service has a later one', async ({ page }) => {
    await page.goto('/planner')
    await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
    await expect(page.getByRole('button', { name: 'My courses 1' })).toBeVisible()
    await page.evaluate(() => {
      const plan = localStorage.getItem('planner:v1:demo')!
      localStorage.setItem('planner:v1:spring-2027', plan)
    })
    await realTerms(page, { scope })
    await page.reload()
    const term = page.getByLabel('Academic term')
    await expect(term).toHaveValue('spring-2027')
    await expect(page.getByRole('button', { name: 'Remove BIOL 1710' })).toBeVisible()
    // It stays open while its last course goes.
    await page.getByRole('button', { name: 'Remove BIOL 1710' }).click()
    await expect(heading(page, 'Build your week')).toBeVisible()
    await expect(term).toHaveValue('spring-2027')
  })

  test('replaces the example with a schedule of the student’s own', async ({ page }) => {
    await page.goto('/planner')
    const own = page.getByRole('button', { name: 'Start my own' })
    const search = page.getByLabel('Find courses')
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(heading(page, 'Example schedule')).toBeVisible()
      await audit(page)
      // Nothing of the student's own is lost, so it asks for no confirmation.
      await own.click()
      await expect(search).toBeFocused()
      await expect(page.getByRole('button', { name: /^My courses/ })).toHaveText('My courses 0')
      await expect(own).toHaveCount(0)
      await page.reload()
      await expect(heading(page, 'Weekly schedule')).toBeVisible()
      await expect(heading(page, 'Build your week')).toBeVisible()
      await audit(page)
      await page.getByRole('button', { name: 'Load example schedule' }).click()
      await expect(heading(page, 'Example schedule')).toBeFocused()
    }
    // Looking through its schedules keeps it an example, as does a preference.
    await page.setViewportSize({ width: 1366, height: 844 })
    await page.getByRole('button', { name: 'Next schedule' }).click()
    await expect(page.locator('.arrows')).toContainText('Schedule 2')
    await page.reload()
    await expect(page.locator('.arrows')).toContainText('Schedule 2')
    await expect(heading(page, 'Example schedule')).toBeVisible()
    await page.getByRole('button', { name: 'Preferences' }).click()
    await page.getByLabel('Keep more days free').check()
    await page.getByRole('button', { name: 'Apply preferences' }).click()
    await expect(heading(page, 'Example schedule')).toBeVisible()

    // A course that it does not have starts the student's own schedule, with that preference.
    const mine = page.getByRole('button', { name: /^My courses/ })
    const started = page.getByRole('status').filter({ hasText: 'Started your own schedule with' })
    const undo = page.getByRole('button', { name: 'Undo and show the example again' })
    await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
    await expect(started).toHaveText('Started your own schedule with BIOL 1710.')
    await expect(heading(page, 'Weekly schedule')).toBeVisible()
    await expect(own).toHaveCount(0)
    await expect(mine).toHaveText('My courses 1')
    await expect(page.locator('.schedule-head p')).toHaveText(/^1 course · /)
    await expect(page.locator('.event', { hasNotText: 'BIOL 1710' })).toHaveCount(0)
    await audit(page)
    await undo.press('Enter')
    await expect(heading(page, 'Example schedule')).toBeVisible()
    await expect(mine).toHaveText('My courses 4')
    await expect(page.getByRole('button', { name: 'Add BIOL 1710' })).toBeFocused()
    await expect(started).toHaveCount(0)

    // So does a section pinned in its details, which say so while they cover the page.
    await page.getByRole('button', { name: /^BIOL 1710/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog
      .getByRole('button', { name: /^Pin section/, disabled: false })
      .first()
      .click()
    await expect(dialog.getByRole('status')).toHaveText('Started your own schedule with BIOL 1710.')
    await page.keyboard.press('Escape')
    await expect(mine).toHaveText('My courses 1')
    // The example can come back only while the new schedule is as it started.
    await expect(undo).toBeVisible()
    await page.getByRole('button', { name: 'Add ART 1300' }).click()
    await expect(undo).toHaveCount(0)
    await page.reload()
    await expect(mine).toHaveText('My courses 2')
    await expect(heading(page, 'Weekly schedule')).toBeVisible()
    await page.getByRole('button', { name: 'Preferences' }).click()
    await expect(page.getByLabel('Keep more days free')).toBeChecked()
    await page.keyboard.press('Escape')

    // Changes to the example's own courses keep the others.
    await mine.click()
    await page.getByRole('button', { name: 'Clear all' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Clear this term' }).click()
    await page.getByRole('button', { name: 'Load example schedule' }).click()
    await page.getByRole('button', { name: 'Remove HIST 2610' }).click()
    await expect(heading(page, 'Weekly schedule')).toBeVisible()
    await expect(mine).toHaveText('My courses 3')
  })

  test('asks once for what a first visit shows', async ({ page }) => {
    const asked: string[] = []
    page.on('request', (request) => {
      const { pathname, searchParams } = new URL(request.url())
      if (!pathname.startsWith('/api/')) return
      const count = searchParams.getAll('code').length
      asked.push(pathname.replace('/api/v1/', '') + (count > 1 ? ' of ' + count : ''))
    })
    await page.goto('/planner')
    await expect(page.locator('.event').first()).toBeVisible()
    await expect(page.locator('.past-grades').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    // The grades of the four courses in the example, and one summary for the list of twelve.
    const once = ['courses', 'courses/batch', 'grades/summary of 12', 'meta', 'schedules/generate']
    expect(asked.filter((path) => path !== 'instructors').sort()).toEqual(
      [...once, ...Array(4).fill('grades'), 'terms'].sort(),
    )
    expect(asked.filter((path) => path === 'instructors').length).toBeLessThanOrEqual(1)
  })

  test('names instructors with their averages in courses outside the plan', async ({ page }) => {
    const graded = (counts: Record<string, number>) => {
      const sample = Object.values(counts).reduce((sum, n) => sum + n, 0)
      return { latest: '2025 Fall', semesters: 2, counts, sample }
    }
    const release = { source: 'Sample grades', url: 'https://example.com/', convention: 'Sample codes' }
    const summary = (code: string, instructorCount: number, taught: Record<string, object>) => ({
      ...{ code, ...release, ...graded({ A: 6, C: 4 }), instructorCount },
      instructors: Object.entries(taught).map(([name, counts]) => ({
        name,
        ...graded(counts as Record<string, number>),
      })),
    })
    const courses = [
      summary('BIOL 1710', 9, { 'Avery Reed': { B: 9 }, 'Kai Nguyen': { A: 9 }, 'Ann Other': { A: 9 } }),
      summary('PSYC 1630', 1, { 'Avery Reed': { C: 9 } }),
      summary('TECM 2700', 9, { 'Ann Other': { A: 9 } }),
    ]
    await page.route('**/api/v1/grades/summary?*', (route) => route.fulfill({ json: { courses } }))
    const asked: string[] = []
    page.on('request', (request) => {
      const { pathname, searchParams } = new URL(request.url())
      if (pathname === '/api/v1/grades') asked.push(searchParams.get('code')!)
    })
    await page.goto('/planner')
    const row = (code: string) => page.locator('[data-course="' + code + '"]')
    const staff = (code: string) => row(code).locator('.staff > span:not(.visually-hidden)')
    await expect(row('BIOL 1710').locator('.past-grades')).toHaveText('Past grades 3.20 GPA')
    // The summary leaves out most of those who taught this course, so the others are only counted.
    await expect(staff('BIOL 1710')).toHaveText(['Kai Nguyen 4.00 GPA', 'Avery Reed 3.00 GPA', '2 more'])
    await expect(staff('TECM 2700')).toHaveText(['2 instructors'])
    // It names everyone who taught this one, and nobody has grades in the last.
    await expect(staff('PSYC 1630')).toHaveText(['Avery Reed 2.00 GPA', 'Maya Shah', 'Noor Bennett'])
    await expect(row('ECON 1100')).toContainText('No grades yet')
    await expect(staff('ECON 1100')).toHaveText(['Alex Lin', 'Maya Shah'])
    // Only the courses of the example are asked about one by one.
    await page.waitForLoadState('networkidle')
    expect(asked.toSorted()).toEqual(['CSCE 1030', 'ENGL 1310', 'HIST 2610', 'MATH 1710'])
    await audit(page)
  })

  test('leads to the extension and fits every width', async ({ page }) => {
    await page.goto('/planner')
    await expect(page.locator('.event').first()).toBeVisible()
    const lead = page.locator('.app-header').getByRole('link', { name: 'Chrome extension' })
    await expect(lead).toHaveAttribute('href', '/')
    for (const width of [320, 360, 620, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(lead).toBeVisible({ visible: width > 1000 })
      const views = width <= 900 ? [/^Courses/, 'Schedule', 'Week', 'List'] : ['Week', 'List']
      for (const name of views) {
        await page.getByRole('button', { name, exact: true }).click()
        expect(await fits(page), width + ' ' + name).toBe(true)
      }
      await expect(page.getByRole('button', { name: 'Start my own' })).toBeInViewport({ ratio: 1 })
      await audit(page)
    }
  })

  test('cuts the name of the term short rather than the name of the app', async ({ page }) => {
    expect((await madeUpTerm(page.request)).label).toBe('Demo term (fictional classes)')
    await page.goto('/planner')
    const layout = () =>
      page.locator('.app-header').evaluate((header) => {
        const text = document.createRange()
        text.selectNodeContents(header.querySelector('.brand span')!)
        const [name, box] = [text.getBoundingClientRect(), header.getBoundingClientRect()]
        const term = header.querySelector('.term-select')!.getBoundingClientRect()
        const actions = header.querySelector('.top-actions')!.getBoundingClientRect()
        return {
          whole: name.top >= box.top && name.bottom <= box.bottom && name.left >= box.left,
          apart: term.left >= name.right || term.top >= name.bottom,
          beside: term.right <= actions.left && actions.right <= box.right,
          room: term.width >= 100,
        }
      })
    const widths = [320, 480, 620, 621, 640, 700, 900, 901, 1000, 1001, 1180, 1181, 1366]
    const right = { whole: true, apart: true, beside: true, room: true }
    for (const spacing of ['', ' with wider text spacing']) {
      if (spacing) await spaceText(page)
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 })
        await expect.poll(layout, width + spacing).toEqual(right)
        expect(await fits(page), width + spacing).toBe(true)
      }
    }
  })

  test('says when the planner cannot load or has no classes', async ({ page }) => {
    await page.route('**/api/v1/terms', (route) => route.abort())
    await page.goto('/planner')
    await expect(page.getByRole('alert')).toContainText('The planner service is not answering.')
    await page.unroute('**/api/v1/terms')
    await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [] }))
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('alert')).toContainText(
      'The Schedule Planner has no classes at the moment.',
    )
    await audit(page)
  })

  test('recovers from a busy service without showing an error', async ({ page }) => {
    let refused = 0
    await page.route('**/api/v1/schedules/generate', (route) => {
      if (refused++) return route.fallback()
      return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, body: '' })
    })
    const alerts: string[] = []
    await page.exposeFunction('sawAlert', (text: string) => void alerts.push(text))
    await page.addInitScript(() => {
      const report = (window as unknown as { sawAlert: (text: string) => void }).sawAlert
      new MutationObserver(() => {
        for (const e of document.querySelectorAll('[role=alert]')) report(e.textContent!)
      }).observe(document, { childList: true, subtree: true })
    })
    await page.goto('/planner')
    await expect(page.locator('.event').first()).toBeVisible({ timeout: 10000 })
    expect(refused).toBe(2)
    expect(alerts).toEqual([])
  })

  test('shows a message of the service and never the extension’s update', async ({ page }) => {
    await page.route('**/api/v1/meta', (route) =>
      route.fulfill({ json: { apiVersion: 1, minExtensionVersion: '99', notice: 'Back at 5 pm.' } }),
    )
    await page.goto('/planner')
    await expect(page.getByRole('status').filter({ hasText: 'Back at 5 pm.' })).toBeVisible()
    await expect(page.getByText('Update the extension.')).toHaveCount(0)
  })

  test('offers to reload and to report when the planner fails', async ({ page }) => {
    // The planner reads the window's width while it renders, which here fails on the first visit.
    await page.addInitScript(() => {
      sessionStorage.failing ??= 'yes'
      Object.defineProperty(window, 'innerWidth', {
        get() {
          if (sessionStorage.failing === 'yes') throw new TypeError('Sample failure')
          return document.documentElement.clientWidth
        },
      })
    })
    await page.goto('/planner')
    const failure = page.getByRole('alert')
    await expect(failure.getByRole('heading', { name: 'The planner stopped' })).toBeVisible()
    await expect(failure.getByRole('link', { name: 'Report a problem' })).toHaveAttribute(
      'href',
      'https://github.com/mislam09/unt-registration-plus/issues',
    )
    await expect(failure.locator('code')).toHaveText(
      /^version \d+\.\d+\.\d+ · TypeError: Sample failure$/,
    )
    await page.evaluate(() => (sessionStorage.failing = 'no'))
    await audit(page)
    await failure.getByRole('button', { name: 'Reload' }).click()
    await expect(page.locator('.event').first()).toBeVisible()
  })
})
