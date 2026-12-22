import { chromium, expect, test } from '@playwright/test'
import type { BrowserContext, Page, Worker } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { resolve } from 'node:path'
import { notice } from '../shared/consent'
import { extensionArgs } from './launch'
import { spaceText } from './spacing'
import type { Capture } from '../shared/public'

/** How the planner opens: in the extension from `dist/extension`, and as the website's demo. */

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
    await expect(planner.getByText('CSCE 1030')).toHaveCount(0)
    await audit(planner)
    await planner.reload()
    await expect(heading(planner, notice.title)).toBeVisible()
    await planner.getByRole('button', { name: notice.decline }).click()
    await planner.getByRole('button', { name: 'Read the notice' }).click()
    await expect(heading(planner, notice.title)).toBeFocused()
    expect(requests).toEqual([])

    await planner.getByRole('button', { name: notice.agree }).click()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    expect(await stored()).toMatchObject({ 'data-notice': { version: 1 } })
    await expect.poll(() => requests).toContain('GET /api/v1/terms')
    expect(requests).toContain('GET /api/v1/meta')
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
    // The service offers the demo, which is left to the website.
    await expect.poll(() => requests).toContain('GET /api/v1/terms')
    await expect(planner.getByRole('button')).toHaveCount(0)
    await expect(planner.getByText(/demo/i)).toHaveCount(0)

    await store(listing('CSCE 1030', 1, 9))
    await expect(heading(planner, 'Build your week')).toBeVisible()
    await expect(heading(planner, 'Weekly schedule')).toBeFocused()
    await planner.getByRole('button', { name: 'Add CSCE 1030' }).click()
    await expect(planner.locator('.agenda-row')).toContainText('CSCE 1030')
    expect(requests.filter((r) => /courses|generate/.test(r))).toEqual([])
  })

  test('shows saved courses at once, in the term saved last, without the demo', async () => {
    let answer = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    await context.route('**/api/v1/terms', async (route) => {
      await held
      await route.continue()
    })
    await agree()
    await store({
      ...listing('CSCE 1030', 1, 9, { collected: daysAgo(2) }),
      ...listing('HIST 2610', 2, 9, { collected: daysAgo(1), term: '2027 Summer' }),
    })
    await open()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Summer')
    await expect(planner.locator('.course-row')).toHaveCount(1)
    const answered = planner.waitForResponse('**/api/v1/terms')
    answer()
    const offered: { kind: string }[] = await (await answered).json()
    expect(offered.some((t) => t.kind === 'synthetic')).toBe(true)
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
    expect(JSON.stringify(await stored())).not.toContain('demo')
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
      for (const [id, sample] of Object.entries({ 'public-2027-Spring': false, 'demo-2027': true }))
        localStorage.setItem('planner:v1:' + id, JSON.stringify({ ...plan, sample }))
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
    // The demo's plan and the old form of the chosen term go, as the extension opens neither.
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

  test('lists a real catalog of the service beside the saved terms', async () => {
    const catalog = {
      id: 'test-2027',
      label: 'Fall 2027',
      starts: '2027-08-23',
      ends: '2027-12-10',
      source: 'Test catalog',
      kind: 'official',
      collected: '2026-12-19',
    }
    await context.route('**/api/v1/terms', (route) =>
      route.fulfill({ json: [{ ...catalog, id: 'demo', kind: 'synthetic' }, catalog] }),
    )
    await context.route('**/api/v1/courses?*', (route) =>
      route.fulfill({ json: { items: [], hasMore: false } }),
    )
    await agree()
    await open()
    await planner.getByRole('button', { name: 'Browse Fall 2027' }).click()
    await expect(planner.getByLabel('Academic term')).toHaveValue('test-2027')
    await expect(terms(planner)).toHaveText(['Fall 2027'])
    await planner.reload()
    await expect(planner.getByLabel('Academic term')).toHaveValue('test-2027')
    await store(listing('CSCE 1030', 1, 9))
    await expect(terms(planner)).toHaveText(['Spring 2027 · myUNT', 'Fall 2027'])
    await expect(planner.getByLabel('Academic term')).toHaveValue('test-2027')

    // Chosen again after that course was saved, it opens next time, once the service names it.
    await planner.getByLabel('Academic term').selectOption('public-2027-Spring')
    await planner.getByLabel('Academic term').selectOption('test-2027')
    await planner.reload()
    await expect(planner.getByLabel('Academic term')).toHaveValue('test-2027')
    // Without the service, the saved term opens and the choice stays for the next time.
    await context.route('**/api/v1/terms', (route) => route.abort())
    await planner.reload()
    await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
    expect((await stored())['planner:term']).toMatchObject({ term: 'test-2027' })
  })
})

test.describe('on the website', () => {
  const banner = (page: Page) => page.getByRole('complementary', { name: 'Demo' })
  /** The banner's words at the top of the open dialog, and whether they are on screen above its title. */
  const demoLine = (page: Page) =>
    page.locator('dialog[open]').evaluate((dialog) => {
      const line = getComputedStyle(dialog.querySelector('.dialog-shell')!, '::before')
      const top = dialog.getBoundingClientRect().top
      const title = dialog.querySelector('.dialog-head')!.getBoundingClientRect().top
      return { words: line.content, shown: top >= 0 && title - top >= 20 && line.display === 'block' }
    })
  const repeated = { words: '"Demo with fictional classes"', shown: true }

  test('opens the demo alone, with a banner in every view and width', async ({ page }) => {
    // The service may hold a real catalog as well, which the demo page leaves out.
    await page.route('**/api/v1/terms', async (route) => {
      const response = await route.fetch()
      const demo = (await response.json()).find((t: { kind: string }) => t.kind === 'synthetic')
      const label = 'Demo term (fictional classes)'
      const real = { ...demo, id: 'real-2027', label: 'Spring 2027', kind: 'official' }
      await route.fulfill({ response, json: [real, { ...demo, label }] })
    })
    await page.goto('/demo')
    await expect(page.locator('.event').first()).toBeVisible()
    await expect(terms(page)).toHaveText(['Demo term (fictional classes)'])
    await expect(banner(page)).toContainText('Demo with fictional classes')
    await expect(banner(page).getByRole('link')).toHaveAttribute('href', '/')
    for (const width of [320, 360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      const views = width <= 900 ? [/^Courses/, 'Schedule', 'Week', 'List'] : ['Week', 'List']
      for (const name of views) {
        await page.getByRole('button', { name, exact: true }).click()
        await expect(banner(page), width + ' ' + name).toBeInViewport({ ratio: 1 })
      }
      const height = (await banner(page).boundingBox())!.height
      expect(height, String(width)).toBeLessThanOrEqual(36)
      expect(await fits(page), String(width)).toBe(true)
      await audit(page)
    }
    // Course details cover the banner, as other dialogs can on a small screen, so they repeat it.
    for (const [width, height] of [
      [320, 568],
      [360, 740],
      [700, 800],
      [900, 600],
      [1024, 800],
    ]) {
      const size = width + '×' + height
      await page.setViewportSize({ width, height })
      if (width <= 900) await page.getByRole('button', { name: /^Courses/ }).click()
      await page.locator('.course-link').first().click()
      expect(await demoLine(page), size).toEqual(repeated)
      expect(await fits(page), size).toBe(true)
      await audit(page)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Registration list' }).click()
      if (width <= 620 || height <= 620) expect(await demoLine(page), size).toEqual(repeated)
      else {
        const [above, below] = [banner(page), page.getByRole('dialog')].map((e) => e.boundingBox())
        const { y, height } = (await above)!
        expect((await below)!.y, size).toBeGreaterThanOrEqual(y + height)
      }
      await page.keyboard.press('Escape')
    }
  })

  test('cuts the name of the term short rather than the name of the app', async ({ page }) => {
    await page.route('**/api/v1/terms', async (route) => {
      const response = await route.fetch()
      const [demo] = await response.json()
      await route.fulfill({ response, json: [{ ...demo, label: 'Demo term (fictional classes)' }] })
    })
    await page.goto('/demo')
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
    const widths = [320, 480, 620, 621, 640, 700, 900, 901, 1024, 1180, 1181, 1366]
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

  test('keeps the banner while the demo cannot load and says so', async ({ page }) => {
    await page.route('**/api/v1/terms', (route) => route.abort())
    await page.goto('/demo')
    await expect(page.getByRole('alert')).toContainText('The planner service is not answering.')
    await expect(banner(page)).toBeVisible()
    await page.unroute('**/api/v1/terms')
    await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [] }))
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('alert')).toContainText('The demo has no classes at the moment.')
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
    await page.goto('/demo')
    await expect(page.locator('.event').first()).toBeVisible({ timeout: 10000 })
    expect(refused).toBe(2)
    expect(alerts).toEqual([])
  })

  test('shows a message of the service and never the extension’s update', async ({ page }) => {
    await page.route('**/api/v1/meta', (route) =>
      route.fulfill({ json: { apiVersion: 1, minExtensionVersion: '99', notice: 'Back at 5 pm.' } }),
    )
    await page.goto('/demo')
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
    await page.goto('/demo')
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
