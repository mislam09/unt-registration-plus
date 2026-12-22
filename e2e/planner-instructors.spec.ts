import { chromium, expect, test } from '@playwright/test'
import { noticeKey, noticeVersion } from '../shared/consent'
import type { BrowserContext, Page, Worker } from '@playwright/test'
import type { Course, Section } from '../shared/model'
import type { Capture } from '../shared/public'
import AxeBuilder from '@axe-core/playwright'
import { resolve } from 'node:path'
import { extensionArgs } from './launch'
import { calculus, history, keeping, programming, serveGrades, stored } from './saved-courses'

/**
 * What the planner in `dist/extension` says about the instructors of saved options, and how it follows
 * options that are saved and removed one by one.
 */

let context: BrowserContext
let worker: Worker
let page: Page
/** The courses and names that the planner asked the service about. */
let asked: string[]

test.beforeEach(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1366, height: 844 },
    reducedMotion: 'reduce',
    args: extensionArgs(resolve('dist/extension')),
  })
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  asked = await serveGrades(context)
  await store({ [noticeKey]: { version: noticeVersion }, ...stored(programming, calculus, history) })
  page = await context.newPage()
  page.setDefaultTimeout(8000)
})
test.afterEach(async () => {
  await context?.close()
})

const store = (values: Record<string, unknown>) =>
  worker.evaluate((values) => chrome.storage.local.set(values), values)
const plan = () =>
  worker.evaluate(async () => {
    const key = 'planner:v1:public-2027-Spring'
    return (await chrome.storage.local.get<Record<string, unknown>>(key))[key]
  })
const open = () => page.goto(new URL('index.html', worker.url()).href)
async function openWithPlan(events = 7) {
  await open()
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  await expect(page.locator('.event')).toHaveCount(events)
}
const card = (code: string) => page.locator(`.course-row[data-course="${code}"]`)
const event = (code: string) => page.locator('.event', { hasText: code })
const chosen = () => page.locator('.arrows b')

type Offered = [
  number: string,
  instructors: string,
  days: number[],
  start: number,
  more?: Partial<Section>,
]
/** The course with these sections of 80 minutes, each an option, in place of its own. */
function offering({ course, ...capture }: Capture, offered: Offered[], more?: Partial<Course>): Capture {
  const [base] = course.sections
  const sections = offered.map(([number, names, days, start, more], i): Section => {
    const classNumber = String(+base.classNumber + i)
    return {
      ...base,
      number,
      classNumber,
      component: 'Section',
      instructors: names.split('; ').map((name, n) => ({ id: classNumber + '-' + n, name })),
      meetings: days.map((day) => ({ ...base.meetings[0], day, start, end: start + 80 })),
      ...more,
    }
  })
  const options = sections.map((s) => [s.classNumber])
  return { ...capture, course: { ...course, sections, options, ...more } }
}

async function audit() {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}

/** The course with one lecture on four weekends, which makes the columns of the week narrow. */
function onWeekends(capture: Capture): Capture {
  const weekend = ['2027-01-30', '2027-02-27', '2027-03-20', '2027-04-24'].flatMap((starts) => {
    const ends = new Date(Date.parse(starts) + 86400000).toISOString().slice(0, 10)
    return [6, 7].map((day) => ({ day, starts, ends }))
  })
  const { course, ...rest } = keeping(capture, 1)
  const [section] = course.sections
  const meetings = weekend.map((dates) => ({ ...section.meetings[0], ...dates, start: 480, end: 680 }))
  const own: Section = { ...section, detailDates: 'read', meetings }
  return { ...rest, course: { ...course, sections: [own] } }
}

test('leaves out "GPA" before it cuts a last name in a week of seven days', async () => {
  await store(stored(onWeekends(calculus)))
  await openWithPlan()
  const saturday = event('MATH 1710').first()
  await expect(saturday).toHaveAccessibleName(
    /^MATH 1710 · Lecture 002 · Saturday · 8:00–11:20\sAM · Jan 30, Feb 27, Mar 20, Apr 24 · BLB 180 · /,
  )
  await expect(saturday).toContainText('Ravi Castellan 3.17 GPA')
  const cut = () =>
    saturday
      .locator('.event-people > span > span:last-child > span:first-child')
      .evaluate((name) => name.scrollWidth - name.clientWidth)
  for (const width of [1366, 1280, 1920]) {
    await page.setViewportSize({ width, height: 768 })
    await expect.poll(cut, String(width)).toBeLessThanOrEqual(0)
  }
  // No line ends between a month and its day.
  const lines = (dates: Element[]) => dates.map((date) => date.getClientRects().length)
  expect(await saturday.locator('.date').evaluateAll(lines)).toEqual([1, 1, 1, 1])
})

test('shows an instructor in every short class of a week of seven days', async () => {
  const at = (days: number[], start: number, end: number) => ({
    meetings: days.map((day) => ({ ...history.course.sections[0].meetings[0], day, start, end })),
  })
  await store({
    ...stored(onWeekends(calculus)),
    // Where the start of the class fits beside a code depends on both.
    ...stored(offering(history, [['001', 'Wren Halloway', [], 0, at([1, 3, 5], 545, 595)]])),
    ...stored(offering(programming, [['001', 'Morgan Ellery Vance', [], 0, at([1, 3], 620, 675)]])),
  })
  await openWithPlan()
  /** What each event of a course shows in full. */
  const shown = (code: string) =>
    event(code)
      .locator('.event-box')
      .evaluateAll((boxes) =>
        boxes.map((box) => {
          const edge = box.getBoundingClientRect()
          const parts = [...box.querySelectorAll('strong > span, .event-people > span > span')]
          return parts
            .filter((part) => {
              const { left, right, top, bottom } = part.getBoundingClientRect()
              const inside = left >= edge.left && right <= edge.right
              return inside && top >= edge.top && bottom <= edge.bottom + 0.5
            })
            .map((part) => (part as HTMLElement).innerText.replace(/GPA|\s+/g, ' ').trim())
            .join(' · ')
        }),
      )
  for (const [width, height] of [
    [1280, 800],
    [1366, 768],
    [1440, 900],
    [1920, 950],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    if (width === 390) await page.getByRole('button', { name: 'Week', exact: true }).click()
    const size = width + ' px'
    await expect
      .poll(() => shown('HIST 2610'), size)
      .toEqual(Array(3).fill(expect.stringMatching(/^HIST 2610 · (Wren · )?Halloway 3\.71$/)))
    await expect
      .poll(() => shown('CSCE 1030'), size)
      .toEqual(Array(2).fill(expect.stringMatching(/^CSCE 1030 · (Morgan Ellery · )?Vance 2\.69$/)))
    // The time stays in the name, whether it is shown or not.
    await expect(event('HIST 2610').first()).toHaveAccessibleName(
      'HIST 2610 · Section 001 · Monday · 9:05–9:55 AM · BLB 180 · Wren Halloway 3.71 GPA',
    )
    await expect(event('HIST 2610').first()).toHaveAttribute('title', / · 9:05–9:55 AM · /)
  }
  await audit()
})

test('names the instructors of saved courses with their averages, without a click', async () => {
  await open()
  await expect(card('CSCE 1030').locator('.staff > span:not(.visually-hidden)')).toHaveText([
    'Morgan Ellery Vance 2.69 GPA',
    'Tomas Quill 1.93 GPA',
    'Priya Sandoval 3.60 GPA in other courses',
  ])
  await expect(card('MATH 1710').locator('.staff > span:not(.visually-hidden)')).toHaveText([
    'Ravi Castellan 3.17 GPA',
    'Bernadette Okonkwo-Lindqvist 2.08 GPA',
  ])
  await expect(card('HIST 2610')).toContainText('Ines Marchetti')
  await expect(card('CSCE 1030').locator('.facts')).toHaveText('3 credits · 3 open sections')
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(card('CSCE 1030').getByText('3 open sections')).toBeVisible()
  await page.setViewportSize(size)
  await expect(card('CSCE 1030').locator('.saved-date')).toHaveText('Saved today')
  await audit()

  // The schedule, its details and the preferences show the same answers.
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  await expect(event('MATH 1710').first()).toContainText('Okonkwo-Lindqvist 2.08 GPA')
  await event('CSCE 1030').first().click()
  await expect(page.getByRole('dialog').getByText('2.69 GPA · 200 students')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Preferences' }).click()
  await expect(page.getByRole('dialog').getByText('3.17 GPA · 66 students')).toBeVisible()
  // Each course is asked about once, then only the instructors without grades in theirs.
  expect(asked.slice(0, 3).sort()).toEqual(['CSCE 1030', 'HIST 2610', 'MATH 1710'])
  expect(asked.slice(3).sort()).toEqual(['Ines Marchetti', 'Priya Sandoval'])
})

test('shows instructors and their averages in the week, the list and the comparison', async () => {
  await openWithPlan()
  // Every event says the whole of it to assistive technology, whatever it has room for.
  await expect(event('CSCE 1030').first()).toHaveAccessibleName(/ · Morgan Ellery Vance 2\.69 GPA$/)
  await expect(event('HIST 2610').first()).toHaveAccessibleName(
    / · Wren Halloway 3\.71 GPA, Ines Marchetti$/,
  )
  await expect(event('CSCE 1030').last()).toHaveAccessibleName(/^CSCE 1030 Lab .* · Priya Sandoval$/)
  // An average is never cut, at any width.
  for (const width of [1366, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 })
    if (width === 390) await page.getByRole('button', { name: 'Week', exact: true }).click()
    const average = event('MATH 1710').first().locator('b')
    await expect(average).toHaveText('2.08 GPA')
    expect(
      await average.evaluate((b) => {
        const [own, box] = [b, b.closest('.event-people')!].map((e) => e.getBoundingClientRect())
        return own.right <= box.right + 0.5 && own.bottom <= box.bottom + 0.5
      }),
      width + ' px',
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1366, height: 844 })

  const bar = page.locator('.option-bar .instructor-average')
  await expect(bar).toHaveText('Instructor average 2.83 GPA (3 of 5 instructors)')
  await page.getByRole('button', { name: 'Next schedule' }).click()
  await expect(bar).toContainText('3.19')
  await page.getByRole('button', { name: 'Previous schedule' }).click()
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  const dialog = page.getByRole('dialog')
  // The last two rank alike by the preferences, so the higher average comes first.
  await expect(dialog.locator('tbody td:nth-child(2)')).toHaveText([
    /^2\.83 /,
    /^3\.19 /,
    /^2\.94 /,
    /^2\.57 /,
  ])
  await expect(dialog.locator('.compare-line', { hasText: 'HIST 2610' })).toContainText(
    'Wren Halloway 3.71 GPA, Ines Marchetti',
  )
  await audit()
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    const table = dialog.locator('.table-scroll')
    expect(await table.evaluate((e) => e.scrollWidth <= e.clientWidth), width + ' px').toBe(true)
  }
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const row = page.locator('.agenda-row').first()
  await expect(row).toContainText('Morgan Ellery Vance 2.69 GPA')
  // The section stands with its number, and the class number after both.
  await expect(row.locator('strong').first()).toHaveText('CSCE 1030')
  await expect(row.locator('small').first()).toHaveText('Lecture 001 · #90001')
  await audit()
})

test('names an instructor in every class of a week that runs into the evening', async () => {
  const meeting = (capture: typeof calculus, number: string, days: number[], times: object) => ({
    ...capture,
    course: {
      ...capture.course,
      sections: capture.course.sections.map((s) =>
        s.number === number
          ? { ...s, meetings: days.map((day) => ({ ...s.meetings[0], day, ...times })) }
          : s,
      ),
    },
  })
  // Classes of 50 and 80 minutes, and a lab that ends the week at 6:20 PM.
  const lab = meeting(keeping(programming, 0), '301', [5], { start: 930, end: 1100 })
  await store(stored(lab, meeting(keeping(calculus, 1), '002', [1, 3, 5], { start: 480, end: 530 })))
  await openWithPlan(8)
  /** The names and averages in each event of a course that nothing cuts off. */
  const shown = (code: string) =>
    event(code)
      .locator('strong')
      .evaluateAll((codes) =>
        codes.map((code) => {
          const box = code.closest('.event-box')!
          const edge = box.getBoundingClientRect()
          const names = [
            ...box.querySelectorAll(':is(.event-people > span > span, .event-beside > span)'),
          ]
          return names
            .filter((name) => {
              const { left, right, bottom } = name.getBoundingClientRect()
              const line = name.closest('.event-beside')?.getBoundingClientRect() ?? edge
              return left >= edge.left && right <= line.right && bottom <= line.bottom + 0.5
            })
            .map((name) => (name as HTMLElement).innerText.replace(/[·,]|GPA|\s+/g, ' ').trim())
            .join(' ')
        }),
      )
  for (const [width, height] of [
    [1366, 768],
    [1366, 650],
    [1280, 800],
    [1280, 632],
    [1440, 789],
    [1920, 950],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width, height })
    const size = width + 'x' + height
    await expect.poll(() => shown('MATH 1710'), size).toEqual(Array(3).fill('Ravi Castellan 3.17'))
    // Both lectures of 80 minutes, then the lab.
    expect(await shown('CSCE 1030'), size).toEqual([
      expect.stringMatching(/Vance 2\.69$/),
      expect.stringMatching(/Vance 2\.69$/),
      'Priya Sandoval',
    ])
    expect(await shown('HIST 2610'), size).toEqual(
      Array(2).fill(expect.stringMatching(/^Halloway 3\.71( Marchetti)?$/)),
    )
    // What an event shows, its name says too.
    await expect(event('MATH 1710').first()).toHaveAccessibleName(/ · Ravi Castellan 3\.17 GPA$/)
  }
  await audit()
})

test('keeps last names and averages whole where two classes share a time', async () => {
  const at = (capture: typeof calculus, starts: string, ends: string) => ({
    ...capture,
    course: {
      ...capture.course,
      sections: capture.course.sections.map((s) => ({
        ...s,
        meetings: s.meetings.map((m) => ({ ...m, day: 1, start: 720, end: 830, starts, ends })).slice(1),
      })),
    },
  })
  // One meets in the first half of the term and the other in the second, side by side.
  await store({
    ...stored(at(keeping(calculus, 1), '2027-01-11', '2027-03-05')),
    ...stored(at(history, '2027-03-15', '2027-05-07')),
  })
  await open()
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  const shown = (code: string) =>
    event(code)
      .locator('.event-people')
      .evaluate((people) => {
        const box = people.closest('.event-box')!.getBoundingClientRect()
        return [...people.children].map((line) => {
          const { left, right, bottom } = line.getBoundingClientRect()
          const whole = left < box.right && right <= box.right && bottom <= box.bottom
          return whole ? (line as HTMLElement).innerText.replace(/\s+/g, ' ') : ''
        })
      })
  await expect(event('MATH 1710')).toHaveClass(/lane/)
  await expect.poll(() => shown('MATH 1710')).toEqual(['Castellan 3.17'])
  expect(await shown('HIST 2610')).toEqual(['Halloway 3.71', 'Marchetti'])
  for (const code of ['MATH 1710', 'HIST 2610'])
    await expect(event(code)).toHaveAccessibleName((await event(code).getAttribute('title'))!)
  await audit()
})

test('sums up each instructor beside the sections and opens their semesters', async () => {
  await openWithPlan()
  await event('CSCE 1030').first().click()
  const dialog = page.getByRole('dialog', { name: 'CSCE 1030' })
  await expect(dialog.locator('.whole-course')).toContainText(
    '2.48 GPA · 290 students · last taught Fall 2025',
  )
  const row = (number: string) => dialog.locator('.section-row', { hasText: '#' + number })
  await expect(row('90001').locator('.instructor')).toContainText(
    '2.69 GPA · 200 students · last taught Fall 2025',
  )
  await expect(row('90001').getByRole('img')).toHaveAccessibleName(
    'A 30.0%, B 27.5%, C 17.5%, D 5.0%, F 10.0%, W 10.0%',
  )
  // An instructor without grades here has those of other courses, one by one on request.
  const lab = row('90003')
  const others = lab.getByText('No grades in this course yet · 3.60 GPA across 2 other courses')
  await expect(others).toBeVisible()
  await expect(lab.getByRole('img')).toHaveCount(0)
  await expect(lab.getByRole('listitem')).toHaveCount(0)
  await others.click()
  await expect(lab.getByRole('listitem')).toHaveText([
    'CSCE 2100 Foundations of Computing3.50 GPA · 104 students · last taught Fall 2025',
    'CSCE 1035 3.80 GPA · 50 students · last taught Fall 2024',
  ])
  await audit()
  await page.setViewportSize({ width: 390, height: 844 })
  await audit()
  expect(await dialog.locator('.dialog-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)

  await row('90001').getByRole('button', { name: 'Grades by semester for Morgan Ellery Vance' }).click()
  await expect(dialog.getByRole('heading', { name: '112 students · Fall 2025' })).toBeFocused()
  await expect(dialog.getByText('Average GPA 2.85')).toBeVisible()
  await dialog.getByLabel('Semester').selectOption('All semesters')
  await expect(dialog.getByText('Average GPA 2.69')).toBeVisible()
})

test('lists the instructors to prefer with their grades and keeps the choice', async () => {
  await openWithPlan()
  await page.getByRole('button', { name: 'Preferences' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Preferred instructors (0)')).toBeVisible()
  const quill = dialog.getByRole('checkbox', { name: 'Tomas Quill · CSCE 1030', exact: true })
  await expect(quill).toHaveAccessibleDescription('1.93 GPA · 90 students · Section 002')
  await expect(dialog.getByRole('checkbox', { name: /^Priya Sandoval/ })).toHaveAccessibleDescription(
    'No grades in this course yet · 3.60 GPA across 2 other courses · Section 301',
  )
  await audit()
  await quill.check()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  await expect.poll(plan).toMatchObject({ prefs: { preferredInstructors: ['90002-0'] } })
  await page.getByRole('button', { name: 'Preferences' }).click()
  await expect(dialog.getByText('Preferred instructors (1)')).toBeVisible()
  await expect(quill).toBeChecked()
})

test('prefers a person in all of their sections, also with a choice saved for one', async () => {
  const taught = (...last: Offered[]) =>
    offering(calculus, [
      ['001', 'Ravi Castellan', [1, 3], 720],
      ['002', 'Bernadette Okonkwo-Lindqvist', [1, 3], 840],
      ['003', 'Ravi Castellan', [2, 4], 720],
      ...last,
    ])
  await store(stored(taught()))
  await openWithPlan()
  await expect.poll(plan).toMatchObject({ codes: { length: 3 } })
  await worker.evaluate(async () => {
    const key = 'planner:v1:public-2027-Spring'
    const plan = (await chrome.storage.local.get<Record<string, any>>(key))[key]
    plan.prefs.preferredInstructors = ['90101-0']
    await chrome.storage.local.set({ [key]: plan })
  })
  const asked = page.waitForRequest('**/schedules/preview')
  await page.reload()
  const preferred = (request: { postDataJSON: () => any }): boolean[] =>
    request
      .postDataJSON()
      .groups.at(-1)
      .slots.map((s: { preferred: boolean }) => s.preferred)
  expect(preferred(await asked)).toEqual([true, false, true])

  await page.getByRole('button', { name: 'Preferences' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Preferred instructors (1)')).toBeVisible()
  // Three people teach programming and two teach history.
  await expect(dialog.locator('.preferred')).toHaveCount(7)
  const castellan = dialog.getByRole('checkbox', { name: 'Ravi Castellan · MATH 1710', exact: true })
  await expect(castellan).toBeChecked()
  await expect(castellan).toHaveAccessibleDescription('3.17 GPA · 66 students · Sections 001, 003')
  await castellan.uncheck()
  await expect(dialog.getByText('Preferred instructors (0)')).toBeVisible()
  await castellan.check()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  await expect.poll(plan).toMatchObject({ prefs: { preferredInstructors: ['90101-0', '90103-0'] } })

  // A section of the same person that is saved later counts at once.
  const next = page.waitForRequest('**/schedules/preview')
  await store(stored(taught(['004', 'Ravi Castellan', [5], 720])))
  expect(preferred(await next)).toEqual([true, false, true, true])
  await page.getByRole('button', { name: 'Preferences' }).click()
  await castellan.uncheck()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  await expect.poll(plan).toMatchObject({ prefs: { preferredInstructors: [] } })
})

const lindqvist = 'Bernadette Okonkwo-Lindqvist'
/** Classes on Tuesday and Thursday only, but for one section that would add two days. */
const twoDays = [
  offering(calculus, [
    ...[660, 750, 840, 930].map((start, i): Offered => [
      '00' + (i + 1),
      'Ravi Castellan',
      [2, 4],
      start,
    ]),
    ['005', lindqvist, [1, 3], 720],
  ]),
  offering(programming, [
    ['001', 'Morgan Ellery Vance', [2, 4], 840],
    ['002', 'Morgan Ellery Vance', [2, 4], 930],
  ]),
]

test('says of how many schedules it lists the best and how to see a preferred instructor', async () => {
  await store(stored(...twoDays))
  await openWithPlan(6)
  const place = page.locator('.arrows')
  await expect(place).toContainText('Schedule 1 of 5')
  await page.getByRole('button', { name: 'Preferences' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'Reduce gaps between classes' }).uncheck()
  await dialog.getByRole('checkbox', { name: 'Keep more days free' }).check()
  await dialog.getByRole('checkbox', { name: new RegExp(lindqvist) }).check()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  const line = page.locator('.unmet')
  await expect(line).toHaveText(
    `No schedule shown has ${lindqvist} (MATH 1710). Pin section 005 to see one that does.`,
  )
  // With these preferences the search has to rank more schedules than it lists.
  await expect(place).toHaveText(/^Schedule 1 of 5best of \d+ or more$/)
  await expect(page.getByRole('status').filter({ has: line })).toHaveCount(1)
  await audit()

  // The number takes no room from the bar: no more height than its arrows, and nothing wraps.
  for (const [width, rows] of [
    [1366, 1],
    [390, 2],
    [320, 2],
  ]) {
    await page.setViewportSize({ width, height: 768 })
    const bar = await page.locator('.option-bar').evaluate((bar) => {
      const tops = [...bar.children].map((part) => {
        const { top, bottom } = part.getBoundingClientRect()
        return Math.round((top + bottom) / 2)
      })
      const [arrow, text] = ['.icon', '.arrows > div'].map((s) => bar.querySelector(s)!)
      return {
        rows: new Set(tops).size,
        fits: text.getBoundingClientRect().height <= arrow.getBoundingClientRect().height,
        within: bar.scrollWidth <= bar.clientWidth,
      }
    })
    expect(bar, width + ' px').toEqual({ rows, fits: true, within: true })
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(dialog.locator('.muted').first()).toHaveText('Best first. Select one to see its classes.')
  await page.keyboard.press('Escape')

  // The line leads to the section, and goes once a schedule has the instructor.
  await line.getByRole('button', { name: 'MATH 1710' }).click()
  await dialog.getByRole('button', { name: 'Pin section 005' }).click()
  await page.keyboard.press('Escape')
  await expect(place).toHaveText('Schedule 1 of 2')
  await expect(line).toHaveCount(0)
  await expect(event('MATH 1710').first()).toHaveAccessibleName(/Section 005 .* Okonkwo-Lindqvist/)
  // The focus was on the button that went.
  await expect(page.locator('#schedule-title')).toBeFocused()
})

test('says that no schedule fits a preferred instructor and shows why once pinned', async () => {
  // Two of the calculus sections meet with the only history class.
  await store(
    stored(
      offering(calculus, [
        ['001', 'Ravi Castellan', [1, 3], 720],
        ['002', 'Bernadette Okonkwo-Lindqvist', [2, 4], 570],
      ]),
    ),
  )
  await openWithPlan()
  await page.getByRole('button', { name: 'Preferences' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: /Okonkwo-Lindqvist/ }).check()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  const line = page.locator('.unmet')
  await expect(line).toHaveText(
    'No schedule with Bernadette Okonkwo-Lindqvist (MATH 1710) fits. Pin section 002 to see why.',
  )
  await expect(page.locator('.arrows')).toHaveText('Schedule 1 of 2')
  await line.getByRole('button', { name: 'MATH 1710' }).click()
  await dialog.getByRole('button', { name: 'Pin section 002' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(page.getByText('HIST 2610 and MATH 1710 overlap in every combination')).toBeVisible()
  await expect(page.locator('#schedule-title')).toBeFocused()
})

test('tells a preferred instructor whom a pin brings from one whom no schedule has', async () => {
  const sections: Offered[] = [
    ['001', 'Wren Halloway', [2, 4], 570],
    ['060', 'Ines Marchetti', [2, 4], 480, { status: 'Waitlist' }],
  ]
  await store(stored(...twoDays, offering(history, sections)))
  await openWithPlan(6)
  await page.getByRole('button', { name: 'Preferences' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'Reduce gaps between classes' }).uncheck()
  await dialog.getByRole('checkbox', { name: 'Keep more days free' }).check()
  await dialog.getByRole('checkbox', { name: new RegExp(lindqvist) }).check()
  await dialog.getByRole('checkbox', { name: /Ines Marchetti/ }).check()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  const line = page.locator('.unmet')
  const blocked = 'No schedule with Ines Marchetti (HIST 2610) fits. Pin section 060 to see why.'
  await expect(line).toHaveText(
    `No schedule shown has ${lindqvist} (MATH 1710). Pin section 005 to see one that does. ${blocked}`,
  )
  await audit()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth), width + ' px').toBe(true)
  }
  await page.setViewportSize({ width: 1366, height: 844 })

  // The pin does what the line says of each.
  await line.getByRole('button', { name: 'MATH 1710' }).click()
  await dialog.getByRole('button', { name: 'Pin section 005' }).click()
  await page.keyboard.press('Escape')
  await expect(event('MATH 1710').first()).toHaveAccessibleName(/Section 005 .* Okonkwo-Lindqvist/)
  await expect(line).toHaveText(blocked)
  await line.getByRole('button', { name: 'HIST 2610' }).click()
  await dialog.getByRole('button', { name: 'Pin section 060' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(
    page.getByText(/HIST 2610 cannot be scheduled because of .*sections that are not open/),
  ).toBeVisible()
})

test('shortens names in the week to last names, never to what follows them', async () => {
  await store({
    ...stored(offering(history, [['001', 'Theo J Halloway Jr; Owen Lee Marchetti II', [2, 4], 570]])),
    ...stored(offering(calculus, [['001', 'Bernard Castellan Jr', [1, 3], 720]])),
  })
  await open()
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  await expect(event('HIST 2610')).toHaveCount(2)
  const shown = (code: string) =>
    event(code)
      .first()
      .locator('.event-people')
      .evaluate((people) => {
        const { right } = people.getBoundingClientRect()
        const [top] = [...people.querySelectorAll('span span')].map((e) => e.getBoundingClientRect().top)
        const texts = document.createTreeWalker(people, NodeFilter.SHOW_TEXT)
        let text = ''
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          const range = document.createRange()
          range.selectNodeContents(node)
          const box = range.getBoundingClientRect()
          // What does not fit wraps below the line.
          if (box.width && Math.abs(box.top - top) < 6 && box.right <= right + 1) text += node.nodeValue
        }
        return text.replace(/\s+/g, ' ').trim()
      })
  await expect.poll(() => shown('HIST 2610')).toBe('Halloway, Marchetti')
  await expect(event('HIST 2610').first()).toHaveAccessibleName(
    / · Theo J Halloway Jr, Owen Lee Marchetti II$/,
  )
  await expect.poll(() => shown('MATH 1710')).toBe('Bernard Castellan Jr')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await expect.poll(() => shown('MATH 1710')).toBe('Castellan Jr')
})

test('leaves out a mode that a listing does not have and says how to add credits', async () => {
  await store({
    ...stored(offering(history, [['001', 'Wren Halloway', [2, 4], 570]], { credits: null })),
    ...stored(offering(calculus, [['001', 'Ravi Castellan', [1, 3], 720, { mode: 'Unconfirmed' }]])),
  })
  await open()
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  const dialog = page.getByRole('dialog')
  await event('MATH 1710').first().click()
  await expect(dialog.locator('.fact').first()).toHaveText('BLB 180 · Denton')
  await expect(dialog.locator('.drawer-title p')).toHaveText(/^3 credits · Saved /)
  await page.keyboard.press('Escape')
  await event('HIST 2610').first().click()
  await expect(dialog.locator('.fact').first()).toHaveText('BLB 180 · Denton · In person')
  await expect(dialog.locator('.drawer-title p')).toHaveText(
    'Credits unknown · Saved today To add them, open Course Information on this course’s myUNT page.',
    { useInnerText: true },
  )
  await audit()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
})

test('follows options saved and removed one by one and keeps the chosen schedule', async () => {
  await openWithPlan()
  // The grades have their part in the order of the schedules.
  await expect(page.locator('.option-bar .instructor-average')).toContainText('2.83')
  const next = page.getByRole('button', { name: 'Next schedule' })
  await next.click()
  await next.click()
  await expect(chosen()).toHaveText('Schedule 3 of 4')
  await expect(event('CSCE 1030').first()).toHaveAccessibleName(/Lecture 002 · Tuesday/)
  await expect(event('MATH 1710').first()).toHaveAccessibleName(/Lecture 002 · /)

  // Without the other lecture, the chosen schedule is the first of the two that are left. The date
  // of the listing stays, so only its content tells the change.
  await store(stored(keeping(programming, 1)))
  await expect(chosen()).toHaveText('Schedule 1 of 2')
  await expect(card('CSCE 1030').locator('.facts')).toHaveText('3 credits · 2 open sections')
  await expect(card('CSCE 1030')).not.toContainText('Morgan Ellery Vance')
  await expect(event('CSCE 1030').first()).toHaveAccessibleName(/Lecture 002 · Tuesday/)
  await expect(event('MATH 1710').first()).toHaveAccessibleName(/Lecture 002 · /)
  await expect.poll(plan).toMatchObject({ option: 0 })

  // Open details follow too, and a pin goes with the option that has its section.
  await event('CSCE 1030').first().click()
  const dialog = page.getByRole('dialog', { name: 'CSCE 1030' })
  await expect(dialog.locator('.section-row')).toHaveCount(2)
  await store(stored(programming))
  await expect(dialog.locator('.section-row')).toHaveCount(3)
  await dialog.getByRole('button', { name: 'Pin section 001' }).click()
  await page.keyboard.press('Escape')
  await expect(chosen()).toHaveText('Schedule 1 of 2')
  await expect.poll(plan).toMatchObject({ prefs: { pinned: ['90001'] } })
  await store(stored(keeping(programming, 1)))
  await expect(event('CSCE 1030').first()).toHaveAccessibleName(/Lecture 002 · Tuesday/)
  await expect.poll(plan).toMatchObject({ prefs: { pinned: [] }, codes: { length: 3 } })
  // The answers of the service are still there, so nobody is asked about again.
  expect(new Set(asked).size).toBe(asked.length)
})

test('names a fourth instructor and counts the others from two', async () => {
  const taught = (...names: string[]) => ({
    ...calculus,
    course: {
      ...calculus.course,
      sections: calculus.course.sections.map((s, n) => ({
        ...s,
        instructors: names.filter((_, i) => i % 2 === n).map((name, i) => ({ id: n + '-' + i, name })),
      })),
    },
  })
  const names = card('MATH 1710').locator('.staff > span:not(.visually-hidden)')
  await store(stored(taught('Ravi Castellan', 'Isla Moreau', 'Jonas Whitlock', 'Celia Brandt')))
  await open()
  await expect(names).toHaveText([/^Ravi Castellan 3\.17 GPA/, /Brandt/, /Moreau/, /Whitlock/])
  await store(
    stored(taught('Ravi Castellan', 'Isla Moreau', 'Jonas Whitlock', 'Celia Brandt', 'Ada Finch')),
  )
  await expect(names).toHaveText([/^Ravi Castellan 3\.17 GPA/, /./, /./, '2 more instructors'])
})

test('offers the ways back that saved courses have', async () => {
  await store(stored(offering(calculus, [['001', 'Ravi Castellan', [1, 3], 720, { mode: 'Hybrid' }]])))
  await open()
  const tab = page.getByRole('button', { name: /^In schedule/ })
  const search = page.getByLabel('Find courses')
  const list = page.locator('.course-list')
  // Without a course there is nothing to clear, and the way leads to those saved.
  await tab.click()
  await expect(tab).toHaveText('In schedule 0')
  await expect(page.getByRole('button', { name: 'Clear schedule' })).toHaveCount(0)
  await expect(list.locator('.hint')).toHaveText('No courses addedSaved courses')
  await audit()
  await list.getByRole('button', { name: 'Saved courses' }).press('Enter')
  await expect(search).toBeFocused()
  await expect(page.locator('.course-row')).toHaveCount(3)

  // The modes offered are those that the saved sections have.
  await page.getByRole('button', { name: 'Filters' }).click()
  const mode = page.getByRole('dialog').getByRole('combobox', { name: 'Instruction mode' })
  await expect(mode.locator('option')).toHaveText(['Any mode', 'In person', 'Hybrid'])
  await mode.selectOption('Hybrid')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.locator('.course-row strong')).toHaveText('MATH 1710')
  await search.fill('HIST')
  await expect(list.locator('.hint')).toHaveText(
    'No courses match “HIST”Try fewer filters.Clear filters',
  )
  await list.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.locator('.course-row strong')).toHaveText('HIST 2610')
  await page.getByRole('button', { name: 'Add HIST 2610' }).click()
  await tab.click()
  await expect(page.locator('.saved-head')).toHaveText('Clear schedule')
})

test('leaves a page of saved courses that has none left', async () => {
  const { course, ...capture } = history
  const codes = Array.from({ length: 10 }, (_, i) => 'ZZZZ 100' + i)
  await store(stored(...codes.map((code) => ({ ...capture, course: { ...course, code } }))))
  await open()
  const rows = page.locator('.course-row')
  await expect(rows).toHaveCount(12)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(rows.locator('strong')).toHaveText('ZZZZ 1009')
  await worker.evaluate(() => chrome.storage.local.remove('listing:public-2027-Spring:ZZZZ 1009'))
  await expect(rows).toHaveCount(12)
  await expect(page.locator('.pager')).toHaveCount(0)
})

test('says which saved options are left out because they are not open', async () => {
  const full = {
    ...programming,
    course: {
      ...programming.course,
      sections: programming.course.sections.map((s) =>
        s.number === '002' ? { ...s, status: 'Closed' as const, seats: 0 } : s,
      ),
    },
  }
  await store(stored(full))
  await open()
  // Only a course of the schedule can have options left out of it.
  const reason = card('CSCE 1030').locator('.left-out')
  await expect(card('CSCE 1030').locator('.saved-date')).toHaveText(/^Saved /)
  await expect(reason).toHaveCount(0)
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  await expect(chosen()).toHaveText('Schedule 1 of 2')
  await expect(reason).toContainText('1 saved option is not open, so schedules leave it out.')
  await expect(page.locator('.left-out')).toHaveCount(1)
  await audit()
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    if (width < 900) await page.getByRole('button', { name: 'Courses (3)' }).click()
    const list = page.locator('.course-list')
    expect(await list.evaluate((e) => e.scrollWidth <= e.clientWidth), width + ' px').toBe(true)
  }
  await page.setViewportSize({ width: 1366, height: 844 })

  // Its button leads to the setting, and back once the setting is changed.
  await reason.getByRole('button', { name: /^Change setting\s?, only use open sections$/ }).click()
  const setting = page.getByRole('dialog').getByRole('checkbox', { name: 'Only use open sections' })
  await expect(setting).toBeFocused()
  await setting.uncheck()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(chosen()).toHaveText('Schedule 1 of 4')
  await expect(reason).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^In schedule/ })).toBeFocused()
})

test('says when saved options leave no schedule and where to add more', async () => {
  await store({
    ...stored(keeping(calculus, 0)),
    ...stored({
      ...history,
      course: {
        ...history.course,
        sections: history.course.sections.map((s) => ({
          ...s,
          meetings: s.meetings.map((m) => ({ ...m, day: m.day - 1, start: 730, end: 810 })),
        })),
      },
    }),
  })
  await open()
  await page.getByRole('button', { name: 'Add 3 saved courses' }).click()
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(
    page.getByText(
      'Schedules use the options you saved. Save more of a course in myUNT to add choices.',
    ),
  ).toBeVisible()
  // The second section of the course does not overlap, so saving it is enough.
  await store(stored(calculus))
  await expect(event('MATH 1710')).toHaveCount(2)
})

test('works with a service from before the instructor records', async () => {
  await context.route('**/api/v1/instructors?*', (route) => route.fulfill({ status: 404, body: '' }))
  await openWithPlan()
  await expect(card('CSCE 1030').locator('.staff')).toContainText('Morgan Ellery Vance 2.69 GPA')
  await expect(card('CSCE 1030').locator('.staff > span').last()).toHaveText('Priya Sandoval')
  await event('CSCE 1030').last().click()
  await expect(page.getByRole('dialog').getByText('No grades in this course yet')).toBeVisible()
  await expect(page.getByText('Grades did not load')).toHaveCount(0)
})

test('keeps the names while grades fail, and tries again on request', async () => {
  let failing = true
  await context.route('**/api/v1/grades?*', (route) =>
    failing ? route.fulfill({ status: 500, body: '' }) : route.fallback(),
  )
  await openWithPlan()
  const problem = page.locator('.discovery .grades-failed')
  await expect(problem).toHaveText('Grades did not load. Try again')
  await expect(card('CSCE 1030').locator('.staff')).toContainText('Tomas Quill')
  // Nothing is known of any of them, so the bar has no average.
  await expect(page.locator('.option-bar')).toContainText('Schedule 1 of')
  await expect(page.locator('.instructor-average')).toHaveCount(0)
  await audit()
  await event('CSCE 1030').first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.warning')).toHaveText('Grades did not load. Try again')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Grades did not load. Try again')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Preferences' }).click()
  await expect(dialog.locator('.warning')).toHaveText('Grades did not load. Try again')
  await page.keyboard.press('Escape')
  failing = false
  await page.locator('.discovery').getByRole('button', { name: 'Try again' }).click()
  await expect(problem).toHaveCount(0)
  await expect(page.locator('.instructor-average')).toContainText('2.83')
  await expect(card('CSCE 1030').locator('.staff')).toContainText('Tomas Quill 1.93 GPA')
})
