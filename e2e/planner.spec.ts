import { test, expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { Course, Results } from '../shared/model'
import { readFile } from 'node:fs/promises'
import packageJson from '../package.json' with { type: 'json' }
import { keepExample, madeUpTerm, planMadeUpTerm } from './made-up-term'
import { spaceText } from './spacing'

const store = 'https://chromewebstore.google.com/detail/cdadjcjfpbaajpdhpnjpolccbkmgnkna'

// The planner's path on the public website.
const planner = '/planner'

test.beforeEach(async ({ page, context }) => {
  await planMadeUpTerm(context)
  await page.goto(planner)
  await expect(page.getByRole('heading', { name: 'Example schedule' })).toBeVisible()
})
async function audit(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}
// A course row is named by its visible text: code, title, then credits and open sections.
const courseRow = (page: Page, code: string, title: string) =>
  page.getByRole('button', { name: new RegExp('^' + code + ' ' + title + ' ') })
test('search, inspect, pin, save, compare and persist a new plan', async ({ page }) => {
  await page.getByRole('button', { name: 'Start my own' }).click()
  await expect(page.getByText('Build your week')).toBeVisible()
  await expect(page.locator('.schedule-head p')).toHaveText('0 courses')
  const search = page.getByLabel('Find courses')
  await search.fill('csce1030')
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/^Goes with Lab \d+/).first()).toBeVisible()
  await dialog.getByRole('button', { name: 'Pin section 001' }).click()
  await dialog.getByText('Grade history').click()
  await expect(dialog.getByText(/\d students · |No grade history for CSCE 1030/)).toBeVisible()
  await page.keyboard.press('Escape')
  await search.fill('MATH 1710')
  await page.getByRole('button', { name: 'Add MATH 1710' }).click()
  await expect(page.getByText('2 courses', { exact: false })).toBeVisible()
  await expect(page.locator('.event').first()).toBeVisible()
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  // The comparison names campus changes as the summary bar does.
  await expect(dialog.getByRole('columnheader', { name: 'Campus changes' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Schedule 2', exact: true }).click()
  await dialog.getByRole('button', { name: 'Use schedule 2' }).click()
  await expect(page.locator('.arrows')).toContainText('Schedule 2')
  await page.reload()
  await expect(page.locator('.arrows')).toContainText('Schedule 2')
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByText('#11001')).toBeVisible()
  const note =
    'Copy these class numbers and add them to your cart in myUNT. Seats as of December 19, 2026.'
  await expect(dialog.getByText(note)).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Open myUNT' })).toBeVisible()
  const term = await madeUpTerm(page.request)
  const status = dialog.getByRole('status')
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download calendar' }).click()
  expect((await download).suggestedFilename()).toBe('UNT ' + term.label + ' schedule.ics')
  await expect(status).toHaveText('Downloaded the calendar.')
  const list = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download list' }).click()
  expect((await list).suggestedFilename()).toBe('UNT ' + term.label + ' classes.txt')
  await expect(status).toHaveText('Downloaded the list.')
  expect((await readFile((await (await list).path())!, 'utf8')).split('\n').slice(0, 2)).toEqual([
    term.label + ' · ' + term.source,
    note,
  ])
})
test('filters, empty results and recoverable failures', async ({ page }) => {
  await page.getByRole('button', { name: 'Filters' }).click()
  const choices = (label: string) => page.getByRole('combobox', { name: label }).locator('option')
  await expect(choices('Campus')).toHaveText([
    'Any campus',
    'Denton',
    'Discovery Park',
    'Frisco',
    'Inspire Park',
  ])
  await expect(choices('Instruction mode')).toHaveText(['Any mode', 'In person', 'Hybrid', 'Online'])
  await expect(choices('Status')).toHaveText(['Any status', 'Open', 'Closed', 'Waitlist'])
  await expect(page.getByLabel('Credits')).toHaveAttribute('placeholder', 'Any credits')
  await expect(page.getByLabel('Subject')).toHaveAttribute('placeholder', 'Any subject')
  await expect(page.getByLabel('Subject')).toHaveAttribute('title', 'Letters only, such as CSCE')
  await expect(page.getByLabel('Instructor')).toHaveAttribute('placeholder', 'Any instructor')
  await page.getByLabel('Subject').fill('BIOL')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.locator('.course-row')).toHaveCount(1)
  await page.getByLabel('Find courses').fill('not a subject')
  const hint = page.locator('.course-list .hint')
  await expect(hint.locator('strong')).toHaveText('No courses match “not a subject”')
  await expect(hint.locator('p').first()).toHaveText('Try fewer filters.')
  // It clears what the text blames and leaves what was typed.
  await page.getByRole('button', { name: 'Clear filters' }).press('Enter')
  await expect(page.getByLabel('Find courses')).toBeFocused()
  await expect(page.getByLabel('Find courses')).toHaveValue('not a subject')
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeVisible()
  await expect(hint.locator('p').first()).toHaveText(
    'Try another course code, class number or instructor.',
  )
  let answered = () => {}
  const held = new Promise<void>((resolve) => (answered = resolve))
  await page.route('**/api/v1/courses?*', async (route) => {
    await held
    await route.fulfill({ status: 503, body: '' })
  })
  await hint.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByLabel('Find courses')).toBeFocused()
  answered()
  await expect(page.getByRole('alert')).toContainText('not available right now')
  // A retry takes its button away, and when it fails again the new Try again takes the focus.
  answered = () => {}
  const again = new Promise<void>((resolve) => (answered = resolve))
  await page.unroute('**/api/v1/courses?*')
  await page.route('**/api/v1/courses?*', async (route) => {
    await again
    await route.fulfill({ status: 503, body: '' })
  })
  await page.getByRole('button', { name: 'Try again' }).press('Enter')
  await expect(page.getByRole('alert')).toHaveCount(0)
  answered()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused()
  await page.unroute('**/api/v1/courses?*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.course-row')).toHaveCount(12)
})
test('courses stay in the list while the next ones load', async ({ page }) => {
  const list = page.locator('.course-list')
  const rows = page.locator('.course-row')
  let answered = () => {}
  let held = Promise.resolve()
  let fails = false
  await page.route('**/api/v1/courses?*', async (route) => {
    await held
    if (fails) return route.fulfill({ status: 503, body: '' })
    // A second page of the first five courses follows the twelve of the made-up term.
    const url = new URL(route.request().url())
    const later = url.searchParams.get('offset') === '12'
    url.searchParams.set('offset', '0')
    const { items } = await (await route.fetch({ url: url.href })).json()
    await route.fulfill({
      json: { items: later ? items.slice(0, 5) : items, hasMore: !later && items.length === 12 },
    })
  })
  await page.reload()
  await expect(rows).toHaveCount(12)
  await expect(list).toHaveAttribute('aria-busy', 'false')
  held = new Promise<void>((resolve) => (answered = resolve))
  // The button of the next page keeps the focus, and asks for one page at a time.
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.press('Enter')
  await expect(list).toHaveAttribute('aria-busy', 'true')
  await expect(rows).toHaveCount(12)
  await expect(page.getByText('Finding courses…')).toHaveCount(0)
  await expect(next).toHaveAttribute('aria-disabled', 'true')
  await expect(next).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.pager span')).toHaveText('Page 2')
  await audit(page)
  answered()
  await expect(rows).toHaveCount(5)
  await expect(list).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.pager span')).toHaveText('Page 2')
  // It keeps the focus on the last page too, as its neighbor does on the first.
  await expect(next).toBeDisabled()
  await expect(next).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.pager span')).toHaveText('Page 2')
  const previous = page.getByRole('button', { name: 'Previous', exact: true })
  await previous.press('Enter')
  await expect(rows).toHaveCount(12)
  await expect(previous).toBeDisabled()
  await expect(previous).toBeFocused()

  // What an empty search says goes with the search that found nothing.
  const search = page.getByLabel('Find courses')
  await search.fill('no such course')
  await expect(list.locator('.hint strong')).toHaveText('No courses match “no such course”')
  held = new Promise<void>((resolve) => (answered = resolve))
  fails = true
  await search.fill('BIOL')
  await expect(list).toHaveAttribute('aria-busy', 'true')
  await expect(list.locator('.hint strong')).toHaveText('No courses match “no such course”')
  answered()
  await expect(list.getByRole('alert')).toHaveText('The planner is not available right now. Try again')
  await expect(list.locator('.hint')).toHaveCount(0)
  await expect(rows).toHaveCount(0)
  // What was found before a failure does not come back with a retry.
  held = new Promise<void>((resolve) => (answered = resolve))
  fails = false
  await list.getByRole('button', { name: 'Try again' }).click()
  await expect(list.locator('.hint')).toHaveText('Finding courses…')
  answered()
  await expect(rows.first()).toContainText('BIOL')
})
test('clearing the filters keeps what was typed since the last answer', async ({ page }) => {
  const search = page.getByLabel('Find courses')
  await page.getByLabel('Open only').check()
  await search.fill('no such course')
  const clear = page.getByRole('button', { name: 'Clear filters' })
  await expect(clear).toBeVisible()
  let answered = () => {}
  const held = new Promise<void>((resolve) => (answered = resolve))
  await page.route('**/api/v1/courses?*', async (route) => {
    await held
    await route.continue()
  })
  await search.fill('BIOL 1710')
  await clear.click()
  await expect(search).toHaveValue('BIOL 1710')
  answered()
  await expect(page.locator('.course-row strong')).toHaveText('BIOL 1710')
})
test('the only filter beside the list is not counted twice', async ({ page }) => {
  const filters = page.getByRole('button', { name: /^Filters/ })
  await page.getByLabel('Open only').check()
  await expect(filters).toHaveText('Filters')
  await page.getByLabel('Find courses').fill('no such course')
  await expect(page.locator('.hint p').first()).toHaveText('Try fewer filters.')
  await page.getByLabel('Find courses').fill('')
  await filters.click()
  const dialog = page.getByRole('dialog')
  const clear = dialog.getByRole('button', { name: 'Clear filters' })
  await dialog.getByRole('combobox', { name: 'Campus' }).selectOption('Frisco')
  await dialog.getByRole('button', { name: 'Apply filters' }).click()
  await expect(filters).toHaveText('Filters (1)')
  // It clears them at once, the check box too, and has nothing to do after that.
  await filters.click()
  await clear.click()
  await expect(dialog).toHaveCount(0)
  await expect(filters).toHaveText('Filters')
  await expect(page.getByLabel('Open only')).not.toBeChecked()
  await filters.click()
  await expect(clear).toBeDisabled()
})
/** Gives CSCE 1030 closed labs of Theo Kim until it has this many sections. */
async function lengthen(page: Page, count: number) {
  await page.route(/\/api\/v1\/courses(\/batch)?\?/, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    const courses: Course[] = body.items ?? body
    const course = courses.find((c) => c.code === 'CSCE 1030')
    if (course) {
      const lab = course.sections.find((s) => s.classNumber === '11103')!
      for (let n = course.sections.length; n < count; n++)
        course.sections.push({
          ...lab,
          classNumber: '119' + n,
          number: '9' + n,
          instructors: [{ id: 'theo', name: 'Theo Kim' }],
        })
    }
    await route.fulfill({ json: body })
  })
  await page.reload()
}
test('a long list of sections can be narrowed to an instructor or the open ones', async ({ page }) => {
  await lengthen(page, 8)
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.sections-title')).toHaveText('8 sections')
  await expect(dialog.getByLabel('Open only')).toHaveCount(0)

  await page.unroute(/\/api\/v1\/courses(\/batch)?\?/)
  await lengthen(page, 9)
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const title = dialog.locator('.sections-title')
  const rows = dialog.locator('section.section-row')
  await expect(title).toHaveText('9 sections')
  await expect(rows).toHaveCount(9)
  const instructor = dialog.getByRole('combobox', { name: 'Instructor' })
  await expect(instructor.locator('option')).toHaveCount(6)
  await expect(instructor.locator('option').first()).toHaveText('All instructors')
  await instructor.selectOption('Kai Nguyen')
  await expect(title).toHaveText('2 of 9 sections')
  await expect(title).toHaveAttribute('aria-live', 'polite')
  await expect(rows).toHaveCount(2)
  await dialog.getByLabel('Open only').check()
  await expect(title).toHaveText('1 of 9 sections')
  await expect(rows).toContainText('#11101')
  await audit(page)
  await page.setViewportSize({ width: 320, height: 844 })
  expect(await dialog.locator('.dialog-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await instructor.selectOption('All instructors')
  await expect(title).toHaveText('5 of 9 sections')
  await instructor.selectOption('Theo Kim')
  await expect(title).toHaveText('0 of 9 sections')
  await expect(rows).toHaveCount(0)
  await expect(dialog.getByText('No section matches.')).toBeVisible()
  await audit(page)
  await dialog.getByRole('button', { name: 'Show all' }).press('Enter')
  await expect(rows).toHaveCount(9)
  await expect(title).toHaveText('9 sections')
  await expect(instructor).toBeFocused()
  await expect(dialog.getByLabel('Open only')).not.toBeChecked()
})
test('a section in the schedule and those that a search found come first and stay there', async ({
  page,
}) => {
  await keepExample(page)
  await page.getByLabel('Find courses').fill('Mina Chen')
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  const rows = dialog.locator('section.section-row')
  // The example pins 11002, and its schedule has a lab. The search found 11003 too.
  const numbers = () =>
    rows.evaluateAll((all) => all.map((row) => row.id.replace('section-', '')).filter(Boolean))
  const before = await numbers()
  expect(before[0]).toBe('11002')
  expect(before[1]).toMatch(/^1110[12]$/)
  expect(before[2]).toBe('11003')
  expect(before.slice(3)).toEqual(before.slice(3).toSorted())
  await expect(rows.nth(2).locator('.match')).toHaveText('Search match')
  // A pin moves nothing while the details are open.
  const last = rows.filter({ has: page.getByRole('button', { name: 'Pin section 001' }) })
  await last.getByRole('button', { name: 'Pin section 001' }).click()
  await expect(last.locator('.match')).toContainText('Pinned')
  expect(await numbers()).toEqual(before)
})
test('an event opens the details at its own section', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 700 })
  await page
    .getByRole('button', { name: /^CSCE 1030 Lab · / })
    .first()
    .click()
  const dialog = page.getByRole('dialog')
  const place = async () => {
    const body = (await dialog.locator('.dialog-body').boundingBox())!
    const lab = dialog
      .locator('section.section-row', { hasText: 'In this schedule' })
      .filter({ has: page.locator('.section-head', { hasText: /^Lab/ }) })
    const box = (await lab.boundingBox())!
    return Math.round(box.y - body.y)
  }
  // At the top, with its line behind the one of the tabs, below the title that stays in view.
  await expect.poll(place).toBeLessThanOrEqual(1)
  expect(await place()).toBeGreaterThanOrEqual(-2)
  await expect(dialog.getByRole('heading', { name: 'Computer Science I' })).toBeInViewport()
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  // Each tab starts at its top.
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  expect(await dialog.locator('.dialog-body').evaluate((e) => e.scrollTop)).toBe(0)
})
test('a busy time rules out the pinned lecture of the example', async ({ page }) => {
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByLabel('From', { exact: true }).fill('09:00')
  await expect(page.getByLabel('Until', { exact: true })).toHaveValue('13:00')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(page.getByText('No schedule fits')).toBeVisible()
  await expect(
    page.getByText(/^CSCE 1030 cannot be scheduled because of your pinned sections/),
  ).toBeVisible()
})
test('a failed preference update keeps the blocks from the last schedule', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  await page.route('**/api/v1/schedules/generate', (route) => route.abort(), { times: 1 })
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(page.locator('.plan-view')).toHaveClass(/stale/)
  await expect(page.locator('.busy')).toHaveCount(0)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.busy')).toHaveAttribute('title', 'Busy · Monday · 12:00–1:00 PM')
})
test('busy times name their day and time to screen readers', async ({ page }) => {
  await page.getByRole('button', { name: 'Preferences' }).click()
  // The new block defaults to Monday 12:00–1:00 PM, when the example schedule has no class.
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(page.locator('.plan-view')).not.toHaveClass(/updating/)
  const busy = page.locator('.busy')
  await expect(busy).toHaveAttribute('title', 'Busy · Monday · 12:00–1:00 PM')
  await expect(busy).toContainText('Busy')
  const spoken = await page.getByRole('region', { name: 'Weekly schedule' }).ariaSnapshot()
  expect(spoken).toContain('Busy · Monday · 12:00–1:00 PM')
  // The word in the box is part of that name and is not read again.
  expect(spoken.match(/Busy/g)).toHaveLength(1)
  await audit(page)
})
test('a busy time that was entered counts without the Add button', async ({ page }) => {
  await keepExample(page)
  const dialog = page.getByRole('dialog')
  const preferences = page.getByRole('button', { name: 'Preferences' })
  const apply = dialog.getByRole('button', { name: 'Apply preferences' })
  const busy = page.locator('.busy')
  const listed = dialog.getByRole('button', { name: /^Remove busy time/ })
  // The time offered at first is no choice of the student's.
  await preferences.click()
  await apply.click()
  await expect(busy).toHaveCount(0)

  await preferences.click()
  await dialog.getByRole('combobox', { name: 'Day' }).selectOption('5')
  await dialog.getByLabel('From', { exact: true }).fill('17:00')
  // Before the end is right too, nothing can be applied.
  await expect(dialog.getByRole('alert')).toHaveText('The end time must be after the start time.')
  await expect(apply).toBeDisabled()
  await audit(page)
  await dialog.getByLabel('Until', { exact: true }).fill('18:30')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await apply.click()
  await expect(busy).toHaveAttribute('title', 'Busy · Friday · 5:00–6:30 PM')

  // One that Add has put in the list is not added again.
  await preferences.click()
  await expect(listed).toHaveAccessibleName('Remove busy time, Friday, 5:00–6:30 PM')
  await dialog.getByLabel('Until', { exact: true }).fill('13:30')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(listed).toHaveCount(2)
  await apply.click()
  await expect(busy).toHaveCount(2)
  await preferences.click()
  await expect(listed).toHaveCount(2)
})
test('the keyboard reaches the schedule before the list of courses', async ({ page }) => {
  await keepExample(page)
  const skip = page.getByRole('link', { name: 'Skip to schedule' })
  const heading = page.locator('#schedule-title')
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.reload()
    await expect(heading).toBeAttached()
    if (width === 390) await page.getByRole('button', { name: /^Courses/ }).click()
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await expect(skip).not.toBeInViewport()
    if (width === 390) await skip.focus()
    else await page.keyboard.press('Tab')
    await expect(skip).toBeFocused()
    await expect(skip).toBeInViewport({ ratio: 1 })
    await audit(page)
    await page.keyboard.press('Enter')
    await expect(heading).toBeVisible()
    await expect(heading).toBeFocused()
    await expect(skip).not.toBeInViewport()
    // The address stays the planner's.
    expect(new URL(page.url()).hash).toBe('')
  }
})
test('optional courses that cannot be scheduled say why they are left out', async ({ page }) => {
  await keepExample(page)
  // A busy Monday from 9:00 AM to 1:00 PM rules out the pinned CSCE 1030 lecture and ART 1300's only
  // section with confirmed times.
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByLabel('From', { exact: true }).fill('09:00')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  const csce =
    'CSCE 1030 cannot be scheduled because of your pinned sections, sections that are not open and ' +
    'your busy times. Unpin a section, turn off “Only use open sections” or change your ' +
    'busy times in Preferences.'
  const art =
    'ART 1300 cannot be scheduled because of class times that are not announced yet and your busy times. ' +
    'Change your busy times in Preferences.'
  await expect(page.getByText(csce)).toBeVisible()
  const hint = page.getByText('Mark a course optional to see schedules that leave it out.')
  await expect(hint).toBeVisible()
  const saved = page.getByText('Schedules include every course unless you mark it optional.')
  await page.getByRole('button', { name: 'In schedule 4' }).click()
  await expect(saved).toBeVisible()
  await page.getByRole('checkbox', { name: 'Optional CSCE 1030' }).check()
  const notice = page.locator('.omitted p')
  await expect(notice).toHaveText(['Optional course not scheduled: CSCE 1030', csce])
  await expect(page.locator('.schedule-head p')).toHaveText(/^3 of 4 courses · 10 credits · /)

  await page.getByRole('button', { name: 'Explore' }).click()
  await page.getByLabel('Find courses').fill('ART 1300')
  await page.getByRole('button', { name: 'Add ART 1300' }).click()
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(page.getByText(art)).toBeVisible()
  await expect(hint).toBeVisible()
  await page.getByRole('button', { name: 'In schedule 5' }).click()
  await page.getByRole('checkbox', { name: 'Optional ART 1300' }).check()
  await expect(notice).toHaveText(['Optional courses not scheduled: ART 1300, CSCE 1030', art, csce])

  // With every course optional and none that can be scheduled, marking another cannot help.
  for (const code of ['MATH 1710', 'ENGL 1310', 'HIST 2610']) {
    await page.getByRole('button', { name: 'Remove ' + code }).click()
  }
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(page.getByText(csce)).toBeVisible()
  await expect(page.getByText(art)).toBeVisible()
  await expect(hint).toHaveCount(0)
  await expect(notice).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'Optional CSCE 1030' }).uncheck()
  await expect(page.getByText(art)).toHaveCount(0)
  await expect(hint).toBeVisible()

  // A single course is always scheduled when it can be, so it cannot be marked optional.
  await page.getByRole('button', { name: 'Remove ART 1300' }).click()
  await expect(page.locator('.schedule-head p')).toHaveText(/^1 course · /)
  await expect(page.getByText(csce)).toBeVisible()
  await expect(hint).toHaveCount(0)
  await expect(saved).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: /^Optional/ })).toHaveCount(0)
})
test('a search with too many combinations suggests a pin rather than optional courses', async ({
  page,
}) => {
  const generate = '**/api/v1/schedules/generate'
  await page.route(generate, (route) =>
    route.fulfill({ json: { plans: [], reasons: [], truncated: true } }),
  )
  await page.reload()
  const empty = page.locator('.empty')
  await expect(empty.getByRole('heading', { name: 'Too many combinations' })).toBeVisible()
  await expect(empty.getByText('Pin a section to narrow them down.')).toBeVisible()
  await expect(page.locator('.unmet')).toHaveCount(0)
  await expect(page.getByText('Mark a course optional', { exact: false })).toHaveCount(0)
  await audit(page)
  // Beside the schedules that were found, one line says it.
  await page.unroute(generate)
  await page.route(generate, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), truncated: true } })
  })
  await page.reload()
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(page.locator('.unmet')).toHaveText(
    'There are too many combinations to check them all. Pin a section to narrow them down.',
  )
  await expect(empty).toHaveCount(0)
  await audit(page)
})
test('a search stopped because the planner was busy suggests trying again', async ({ page }) => {
  // The first answer is empty and the second has the full plans, both saying the planner was
  // busy. The third refuses the request, as a planner that is still busy may, and so does the
  // fourth, which the planner sends by itself.
  let answers = 0
  await page.route('**/api/v1/schedules/generate', async (route) => {
    answers++
    if (answers === 1)
      return route.fulfill({ json: { plans: [], reasons: [], truncated: true, busy: true } })
    if (answers === 3 || answers === 4)
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '1' },
        json: { status: 429, detail: 'Too many requests at once. Try again.' },
      })
    if (answers > 4) return route.fallback()
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), truncated: true, busy: true } })
  })
  await page.reload()
  const notice = page.locator('.unmet')
  await expect(page.getByRole('heading', { name: 'The planner is busy' })).toBeVisible()
  await expect(page.locator('.empty').getByRole('button', { name: 'Try again' })).toHaveClass('primary')
  await expect(notice).toHaveCount(0)
  await expect(page.getByText('combinations', { exact: false })).toHaveCount(0)
  await audit(page)
  // Each Try again goes once the planner answers, so the focus moves to the heading.
  const heading = page.getByRole('heading', { name: 'Example schedule' })
  await page.locator('.empty').getByRole('button', { name: 'Try again' }).press('Enter')
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(heading).toBeFocused()
  await expect(notice).toHaveText('The planner is busy, so some schedules may be missing. Try again')
  // A refused retry keeps the plans on screen, marked out of date and kept out of registration.
  const registration = page.getByRole('button', { name: 'Registration list' })
  await expect(registration).toBeEnabled()
  await notice.getByRole('button', { name: 'Try again' }).press('Enter')
  const alert = page.locator('.schedule-board').getByRole('alert')
  await expect(alert).toHaveText(
    'Could not update schedules. The planner is busy. Showing the last results. Try again',
  )
  await expect(page.getByText('some schedules may be missing', { exact: false })).toHaveCount(0)
  await expect(page.locator('.plan-view')).toHaveClass(/stale/)
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(registration).toBeDisabled()
  // The retry failed, so the alert's Try again takes the focus.
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeFocused()
  await alert.getByRole('button', { name: 'Try again' }).press('Enter')
  await expect(notice).toHaveCount(0)
  await expect(page.locator('.plan-view')).not.toHaveClass(/stale/)
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(registration).toBeEnabled()
  await expect(heading).toBeFocused()
  expect(answers).toBe(5)
})
test('a course marked optional is left out when it cannot fit', async ({ page }) => {
  const bodies: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/schedules/generate')) bodies.push(request.postData()!)
  })
  await keepExample(page)
  await expect(page.locator('.event')).toHaveCount(11)
  const head = page.locator('.schedule-head p')
  await expect(head).toHaveText('4 courses · 13 credits · 5 class days')
  // ART 1300 meets Mon / Wed 9:00–10:20 AM, across the pinned CSCE 1030 lecture at 10:00 AM.
  await page.getByLabel('Find courses').fill('ART 1300')
  await page.getByRole('button', { name: 'Add ART 1300' }).click()
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  const hint = page.getByText('Mark a course optional to see schedules that leave it out.')
  await expect(hint).toBeVisible()
  expect(JSON.parse(bodies.at(-1)!).optional).toEqual([])
  // The live region is present before it has anything to announce.
  const status = page.locator('.omitted-status')
  await expect(status).toHaveAttribute('role', 'status')
  await expect(status).toBeEmpty()

  await page.getByRole('button', { name: 'In schedule 5' }).click()
  await expect(
    page.getByText('Schedules include every course unless you mark it optional.'),
  ).toBeVisible()
  const optional = page.getByRole('checkbox', { name: 'Optional ART 1300' })
  await expect(optional).not.toBeChecked()
  await optional.check()
  const notice = page.locator('.omitted')
  await expect(notice).toHaveText('Optional course not scheduled: ART 1300')
  await expect(page.getByRole('status').filter({ has: notice })).toHaveCount(1)
  await expect(page.locator('.event')).toHaveCount(11)
  // The three credits of ART 1300 are not counted.
  await expect(head).toHaveText('4 of 5 courses · 13 credits · 5 class days')
  expect(JSON.parse(bodies.at(-1)!)).toMatchObject({
    courses: ['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610', 'ART 1300'],
    optional: ['ART 1300'],
  })
  await audit(page)

  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(
    dialog.getByText('Schedules with more of your optional courses come first.'),
  ).toBeVisible()
  await expect(dialog.getByRole('columnheader', { name: 'Not scheduled' })).toBeVisible()
  await expect(dialog.locator('tbody tr td:last-child').first()).toHaveText('ART 1300')
  await expect(dialog.locator('.compare-line', { hasText: 'ART 1300' })).toContainText(
    'Optional · not scheduled',
  )
  await audit(page)
  await page.keyboard.press('Escape')

  await page.reload()
  await page.getByRole('button', { name: 'In schedule 5' }).click()
  await expect(optional).toBeChecked()
  await expect(notice).toHaveText('Optional course not scheduled: ART 1300')
  // A course that fits is scheduled even when optional, and nothing is reported missing.
  await page.getByRole('checkbox', { name: 'Optional HIST 2610' }).check()
  await expect(page.getByRole('button', { name: /^HIST 2610 · Lecture/ }).first()).toBeVisible()
  await expect(notice).toHaveText('Optional course not scheduled: ART 1300')
  // While the next search runs, the previous plan stays on screen, but the course count and the
  // notice follow the chosen courses and their marks.
  const hold = async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/api/v1/schedules/generate', async (route) => {
      await held
      await route.continue().catch(() => {})
    })
    return async () => {
      release()
      await page.unroute('**/api/v1/schedules/generate')
    }
  }
  const updating = page.getByText('Updating…')
  let resume = await hold()
  await optional.uncheck()
  await expect(updating).toBeVisible()
  await expect(head).toHaveText('5 courses · 16 credits · 5 class days')
  await expect(notice).toHaveCount(0)
  await resume()
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(notice).toHaveCount(0)
  await expect(status).toBeEmpty()
  await optional.check()
  await expect(notice).toHaveText('Optional course not scheduled: ART 1300')
  resume = await hold()
  await page.getByRole('button', { name: 'Remove ART 1300' }).click()
  await expect(updating).toBeVisible()
  await expect(head).toHaveText('4 courses · 13 credits · 5 class days')
  await expect(notice).toHaveCount(0)
  await resume()
  await expect(updating).toHaveCount(0)
  await expect(page.locator('.event')).toHaveCount(11)
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(dialog.getByRole('columnheader', { name: 'Not scheduled' })).toHaveCount(0)
})
test('calendar aligns to the minute and switches to a list', async ({ page }) => {
  const event = page.getByRole('button', { name: /CSCE 1030 · Lecture 002 · Monday/ })
  await expect(event).toBeVisible()
  const grid = await page.locator('.week-body').boundingBox()
  const box = await event.boundingBox()
  expect((box!.y - grid!.y) / grid!.height).toBeCloseTo(0.2, 3)
  expect(box!.height / grid!.height).toBeCloseTo(50 / 600, 3)
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expect(page.locator('.agenda-row')).toHaveCount(6)
})
test('basic WCAG checks, keyboard focus and course drawer', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  await audit(page)
  // Each event's name starts with its visible course label, abbreviation included, and matches
  // its tooltip.
  const labels: string[] = []
  for (const event of await page.locator('button.event').all()) {
    const label = await event.locator('strong').innerText()
    const name = (await event.getAttribute('title'))!
    await expect(event).toHaveAccessibleName(name)
    expect(name.startsWith(label + ' · ')).toBe(true)
    labels.push(label)
  }
  expect(labels).toContain('MATH 1710 Rec')
  expect(labels).toContain('CSCE 1030 Lab')
  const button = courseRow(page, 'CSCE 1030', 'Computer Science I')
  await expect(button).toHaveAccessibleName(
    /^CSCE 1030 Computer Science I 3 credits · 5 open sections 1 pinned (Past grades \d|No grades yet)/,
  )
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  // A pinned section's toggle keeps its name; the pressed state and a visible label show the pin.
  const pinned = page.getByRole('dialog').locator('.section-row', { hasText: '#11002' })
  await expect(pinned.getByRole('button', { name: 'Pin section 002', pressed: true })).toHaveText('Pin')
  await expect(pinned.locator('.match')).toContainText('Pinned')
  const excluded = page.getByRole('dialog').locator('.section-row', { hasText: '#11001' })
  await expect(excluded.locator('.match')).toHaveCount(0)
  await excluded.getByRole('button', { name: 'Exclude section 001' }).click()
  await expect(excluded.getByRole('button', { name: 'Exclude section 001', pressed: true })).toHaveText(
    'Exclude',
  )
  await expect(excluded.locator('.match')).toHaveText('Excluded')
  await audit(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Grade history' }).click()
  await expect(page.getByRole('dialog').getByText(/\d students · |No grade history/)).toBeVisible()
  await audit(page)
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await audit(page)
  for (const dialog of ['Compare schedules', 'Registration list', 'Preferences']) {
    await page.getByRole('button', { name: dialog }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await audit(page)
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'Filters' }).click()
  await audit(page)
})
test('removing a course can be undone with its pins and exclusions', async ({ page }) => {
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('planner:v1:demo') ?? 'null'))
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: /^CSCE 1030 Computer Science I/ }).click()
  await dialog.getByRole('button', { name: 'Exclude section 001' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await stored())?.prefs.excluded).toEqual(['11001'])
  const before = await stored()
  await page.getByRole('button', { name: /^In schedule/ }).click()
  const rows = page.locator('.discovery .course-row strong')
  await expect(rows).toHaveText(['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610'])
  // Every row says what is chosen of its course.
  const facts = (code: string) => page.locator('[data-course="' + code + '"] .facts')
  await expect(facts('CSCE 1030')).toHaveText([
    /^3 credits · \d+ open sections$/,
    '1 pinned · 1 excluded',
  ])
  await expect(facts('ENGL 1310').nth(1)).toHaveText('1 pinned')
  await expect(facts('MATH 1710')).toHaveCount(1)

  const top = () => page.locator('.workspace').evaluate((e) => e.getBoundingClientRect().top)
  const place = await top()

  // The keyboard removes the row, so the focus moves to Undo.
  await page.getByRole('button', { name: 'Remove CSCE 1030' }).press('Enter')
  const status = page.getByRole('status').filter({ hasText: 'Removed CSCE 1030' })
  // The announcement leaves out the names of the buttons beside it.
  await expect(status).toHaveText('Removed CSCE 1030 and its pinned and excluded sections.')
  await expect(page.getByRole('button', { name: 'In schedule 3' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo removing CSCE 1030' })).toBeFocused()
  await expect.poll(async () => (await stored())?.prefs.pinned).toEqual(['13002'])
  await expect(page.locator('.plan-view')).toHaveCSS('opacity', '1')
  // The offer lies over the page and moves nothing in it.
  expect(await top()).toBe(place)
  await audit(page)
  await page.keyboard.press('Enter')
  await expect(status).toHaveCount(0)
  await expect(rows).toHaveText(['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610'])
  await expect(page.getByRole('button', { name: 'Remove CSCE 1030' })).toBeFocused()
  await expect.poll(stored).toEqual(before)
  await expect(page.locator('.event')).toHaveCount(11)

  // Removing from the course details offers the same undo, and the focus moves to it once the
  // details close. The page's status is inert behind them, so they announce the removal.
  await page.getByRole('button', { name: /^MATH 1710 Calculus I/ }).click()
  await expect(dialog.getByRole('status')).toHaveText('')
  await dialog.getByRole('button', { name: 'Remove from schedule' }).press('Enter')
  await expect(dialog.getByRole('status')).toHaveText('Removed MATH 1710.')
  // It can be undone there too, with the focus on the button that stays.
  await dialog.getByRole('button', { name: 'Undo' }).press('Enter')
  await expect(dialog.getByRole('status')).toHaveText('')
  await expect(dialog.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Remove from schedule' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('status')).toHaveText('Removed MATH 1710.')
  // The button takes the accent color over a short transition.
  await expect(dialog.getByRole('button', { name: 'Add to schedule' })).toHaveCSS(
    'background-color',
    'rgb(0, 133, 62)',
  )
  await audit(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Undo removing MATH 1710' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveText(['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610'])
  await page.getByRole('button', { name: 'Remove ENGL 1310' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Removed ENGL 1310 and its pinned section.' }),
  ).toBeVisible()
  // Saving another course keeps the offer, and the undo keeps that course too.
  await page.getByRole('button', { name: 'Explore' }).click()
  await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
  await page.getByRole('button', { name: 'Undo removing ENGL 1310' }).click()
  await page.getByRole('button', { name: /^In schedule/ }).click()
  await expect(rows).toHaveText(['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610', 'BIOL 1710'])
  await expect
    .poll(async () => (await stored())?.prefs.pinned.toSorted())
    .toEqual(before.prefs.pinned.toSorted())

  await page.getByRole('button', { name: 'Remove BIOL 1710' }).click()
  await page.getByRole('button', { name: 'Dismiss' }).press('Enter')
  await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'In schedule 4' })).toBeFocused()

  // On a phone the schedule view hides the tab, so dismissing moves the focus to the
  // schedule's heading instead.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Schedule', exact: true }).click()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await page.locator('.agenda-row', { hasText: 'HIST 2610' }).click()
  await dialog.getByRole('button', { name: 'Remove from schedule' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Undo removing HIST 2610' })).toBeFocused()
  await expect(page.getByRole('button', { name: /^In schedule/ })).toBeHidden()
  await page.getByRole('button', { name: 'Dismiss' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Weekly schedule' })).toBeFocused()
})
test('a course keeps its color while others come and go', async ({ page }) => {
  const color = (element: Locator) => element.evaluate((e) => getComputedStyle(e).backgroundColor)
  await page.getByRole('button', { name: /^In schedule/ }).click()
  const row = (code: string) => page.locator('.course-row[data-course="' + code + '"]')
  const dot = (code: string) => color(row(code).locator('i'))
  const event = (code: string) => page.getByRole('button', { name: new RegExp('^' + code + ' · ') })
  const [first, ...rest] = ['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610']
  const colors = await Promise.all([first, ...rest].map(dot))
  expect(new Set(colors).size).toBe(4)
  const drawn = await Promise.all(rest.map((code) => color(event(code).first())))

  await row(first)
    .getByRole('button', { name: 'Remove ' + first })
    .click()
  await expect(event(first)).toHaveCount(0)
  await expect(page.locator('.plan-view')).not.toHaveClass(/updating/)
  expect(await Promise.all(rest.map(dot))).toEqual(colors.slice(1))
  expect(await Promise.all(rest.map((code) => color(event(code).first())))).toEqual(drawn)
  // The next course takes the free color, and the plan keeps each color for the next visit.
  await page.getByRole('button', { name: 'Explore' }).click()
  await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
  await page.getByRole('button', { name: 'In schedule 4' }).click()
  await expect(row('BIOL 1710')).toBeVisible()
  expect(await dot('BIOL 1710')).toBe(colors[0])
  await page.reload()
  await page.getByRole('button', { name: 'In schedule 4' }).click()
  await expect(row('BIOL 1710')).toBeVisible()
  expect(await Promise.all([...rest, 'BIOL 1710'].map(dot))).toEqual([...colors.slice(1), colors[0]])
})
test('a message about the preferences stands under the field to correct', async ({ page }) => {
  await page.getByRole('button', { name: 'Preferences' }).click()
  const dialog = page.getByRole('dialog')
  const alert = dialog.getByRole('alert')
  const apply = dialog.getByRole('button', { name: 'Apply preferences' })
  const finish = dialog.getByLabel('Prefer finishing by')
  const travel = dialog.getByLabel('Minimum travel between campuses')
  /** The space above the message and below it. */
  const between = async (above: Locator, below: Locator) => {
    const [a, m, b] = await Promise.all([above, alert, below].map((l) => l.boundingBox()))
    return [m!.y - a!.y - a!.height, b!.y - m!.y - m!.height]
  }
  await dialog.getByLabel('Prefer starting after').fill('18:00')
  await expect(alert).toHaveText('Choose a finish time after your start time.')
  await expect(apply).toBeDisabled()
  for (const gap of await between(finish, dialog.getByText('Minimum travel between campuses')))
    expect(gap).toBeGreaterThanOrEqual(8)
  await audit(page)
  await finish.fill('19:00')
  await expect(alert).toHaveCount(0)
  await expect(apply).toBeEnabled()

  for (const minutes of ['', '7.5', '181']) {
    await travel.fill(minutes)
    await expect(alert, minutes).toHaveText('Enter whole minutes from 0 to 180.')
    await expect(apply).toBeDisabled()
  }
  for (const gap of await between(travel, dialog.getByText('Only use open sections')))
    expect(gap).toBeGreaterThanOrEqual(8)
  await travel.fill('180')
  await expect(alert).toHaveCount(0)
  await expect(apply).toBeEnabled()
})
test('a request that fails while the browser is offline names the connection', async ({
  page,
  context,
}) => {
  await context.setOffline(true)
  await page.getByLabel('Find courses').fill('MATH')
  await expect(page.locator('.course-list').getByRole('alert')).toContainText(
    'You are offline. Reconnect, then try again.',
  )
  await context.setOffline(false)
  await page.locator('.course-list').getByRole('button', { name: 'Try again' }).click()
  await expect(courseRow(page, 'MATH 1710', 'Calculus I')).toBeVisible()
})
test('a section without announced times says why it cannot be pinned', async ({ page }) => {
  await page.getByLabel('Find courses').fill('ART 1300')
  await page.getByRole('button', { name: /^ART 1300 Art Appreciation/ }).click()
  const dialog = page.getByRole('dialog')
  const pin = dialog.getByRole('button', { name: 'Pin section 401' })
  await expect(pin).toBeDisabled()
  await expect(pin).toHaveAccessibleDescription('Its time is not announced yet, so it cannot be pinned.')
  await expect(dialog.getByRole('button', { name: 'Pin section 001' })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: 'Pin section 001' })).toHaveAccessibleDescription('')
  await audit(page)
})
test('the about dialog says what the planner does and links to its public pages', async ({ page }) => {
  await page.getByRole('button', { name: 'About', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'About UNT Registration Plus' })
  await expect(dialog.getByRole('heading', { name: 'About UNT Registration Plus' })).toBeVisible()
  await expect(dialog.locator('.dialog-body > p')).toHaveText([
    'UNT Registration Plus compares instructors by past grades and builds weekly schedules that fit together.',
    'Version ' + packageJson.version,
    'Demo term (fictional classes) · Class details as of December 19, 2026',
  ])
  const links = dialog.getByRole('listitem').getByRole('link')
  await expect(links).toHaveText([
    'Chrome extension',
    'Support',
    'Privacy policy',
    'Data sources and licenses',
    'Source code',
    'Report a problem',
    'mohammadislam5@my.unt.edu',
  ])
  expect(await links.evaluateAll((all) => all.map((link) => link.getAttribute('href')))).toEqual([
    store,
    '/support',
    '/privacy',
    '/legal',
    'https://github.com/mislam09/unt-registration-plus',
    'https://github.com/mislam09/unt-registration-plus/issues',
    'mailto:mohammadislam5@my.unt.edu',
  ])
  await audit(page)
  await page.keyboard.press('Escape')
  // The app's name leads to the website's front page, as it does on the other pages.
  await expect(
    page.locator('.app-header').getByRole('link', { name: 'UNT Registration Plus' }),
  ).toHaveAttribute('href', '/')
})
test('preferred instructors stand by course, the highest average first', async ({ page }) => {
  // Instructor 02 teaches both courses. The averages of the others rise with their numbers.
  const taught = (code: string, numbers: number[]) => {
    const [first] = course(code, '00', [meeting(1, 540, 590, [null, null])]).sections
    const sections = numbers.map((n) => {
      const number = String(n).padStart(2, '0')
      const instructors = [{ id: 'test:' + number, name: 'Instructor ' + number }]
      return { ...first, number, instructors, classNumber: code.slice(-4) + number }
    })
    const options = sections.map((s) => [s.classNumber])
    return { ...course(code, '00', []), sections, options }
  }
  await page.route('**/api/v1/grades?*', (route) => {
    const release = { source: 'Test grades', url: 'https://example.com/grades', convention: 'letter' }
    const records = [1, 2, 4].map((n) => ({
      ...{ ...release, period: '2025 Fall', instructor: 'Instructor 0' + n },
      ...{ counts: { A: n, C: 10 - n }, sample: 10 },
    }))
    return route.fulfill({ json: { records, coverage: [] } })
  })
  await testCatalog(page, [
    taught('ENGL 1320', [1, 2, 3, 4]),
    taught('TECM 2700', [2, ...Array.from({ length: 12 }, (_, i) => i + 10)]),
  ])
  const dialog = page.getByRole('dialog')
  const preferences = page.getByRole('button', { name: 'Preferences' })
  const group = (code: string) => dialog.locator('details details', { hasText: code })
  await preferences.click()
  await expect(group('ENGL 1320').locator('summary')).toHaveText('ENGL 1320 4 instructors')
  await expect(group('ENGL 1320').locator('.check')).toHaveText(
    ['04', '02', '01', '03'].map((n) => 'Instructor ' + n + ' · ENGL 1320'),
  )
  // A long list opens on request, or for a choice made in it, which counts in every course.
  const long = group('TECM 2700')
  await expect(long.locator('summary')).toHaveText('TECM 2700 13 instructors')
  const shared = dialog.getByRole('checkbox', { name: 'Instructor 02 · TECM 2700' })
  await expect(shared).toBeHidden()
  await long.locator('summary').press('Enter')
  await expect(shared).toHaveAccessibleDescription('2.40 GPA · 10 students · Section 02')
  await audit(page)
  await dialog.getByRole('checkbox', { name: 'Instructor 02 · ENGL 1320' }).check()
  await expect(shared).toBeChecked()
  await expect(dialog.getByText('Preferred instructors (1)')).toBeVisible()
  await dialog.getByRole('button', { name: 'Apply preferences' }).click()
  await preferences.click()
  await expect(shared).toBeVisible()
  await shared.uncheck()
  await expect(shared).toBeVisible()
  await expect(dialog.getByText('Preferred instructors (0)')).toBeVisible()
})
test('the about and registration dialogs say which day the classes are of', async ({ page }) => {
  await testCatalog(page, [course('HIST 2610', '001', [meeting(1, 540, 590, [null, null])])])
  await page.getByRole('button', { name: 'About', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Spring 2027 · Class details as of December 19, 2026')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.locator('.dialog-body > p').first()).toHaveText(
    'Copy these class numbers and add them to your cart in myUNT. Seats as of December 19, 2026.',
  )
  // Every class is in the calendar file, so nothing is said of it.
  await expect(dialog.getByRole('button', { name: 'Download calendar' })).toBeVisible()
  await expect(dialog.getByText('calendar file', { exact: false })).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Open myUNT' })).toBeVisible()
  await audit(page)
})
test('the app name stays whole beside the header controls', async ({ page }) => {
  await expect(page).toHaveTitle('Schedule Planner · UNT Registration Plus')
  const name = page.locator('.app-header .brand span')
  await expect(name).toHaveText('UNT Registration Plus')
  const layout = () =>
    name.evaluate((e) => {
      const text = document.createRange()
      text.selectNodeContents(e)
      const box = text.getBoundingClientRect()
      const header = e.closest('.app-header')!.getBoundingClientRect()
      const controls = [...document.querySelectorAll('.term-select, .top-actions')]
      return {
        lines: new Set([...text.getClientRects()].map((r) => Math.round(r.bottom))).size,
        inside: box.top >= header.top && box.bottom <= header.bottom && box.left >= header.left,
        clear: controls.every((c) => {
          const other = c.getBoundingClientRect()
          return other.left >= box.right || other.top >= box.bottom
        }),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      }
    })
  const whole = { inside: true, clear: true, overflow: false }
  // The header changes its layout above these widths, so each is one of its tightest.
  const widths = [320, 621, 721, 901, 1001]
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(layout, String(width)).toEqual({ ...whole, lines: 1 })
  }
  // Wider text spacing may wrap the name but not cut it off.
  await spaceText(page)
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(layout, width + ' with wider text spacing').toMatchObject(whole)
  }
})
test('text fields and selects have borders of at least 3:1 contrast', async ({ page }) => {
  await page.getByRole('button', { name: 'Filters' }).click()
  const ratios = await page.evaluate(() => {
    const luminance = (color: string) => {
      const [r, g, b] = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map((v) => +v / 255)
      const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }
    const fields = [...document.querySelectorAll('dialog input, dialog select, .search')]
    return fields.map((field) => {
      const border = luminance(getComputedStyle(field).borderTopColor)
      // Fields sit on white dialogs and panels; the page background is the darkest neighbor.
      return Math.min(
        ...['rgb(255, 255, 255)', 'rgb(246, 247, 249)'].map((bg) => {
          const other = luminance(bg)
          return (Math.max(border, other) + 0.05) / (Math.min(border, other) + 0.05)
        }),
      )
    })
  })
  expect(ratios.length).toBeGreaterThan(8)
  for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(3)
})
test('narrow screens support both panels without document overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.locator('.agenda-row')).toHaveCount(6)
  await page.getByRole('button', { name: 'Courses (4)' }).click()
  await expect(page.getByLabel('Find courses')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // Days snap beside the sticky time axis, so Monday starts fully visible.
  await page.getByRole('button', { name: 'Schedule', exact: true }).click()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await expect(page.getByRole('button', { name: /^CSCE 1030 · Lecture 002 · Monday/ })).toBeVisible()
  const covered = await page.locator('.calendar-scroll').evaluate(async (scroller) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const [axis, monday] = [...scroller.querySelectorAll('.week-head span')]
    return axis.getBoundingClientRect().right - monday.getBoundingClientRect().left
  })
  expect(covered).toBeLessThanOrEqual(1)
  await audit(page)
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.getByRole('columnheader')).toHaveText([
    ...['Schedule', 'Instructor average', 'Days', 'Total gaps', 'Longest day', 'Campus changes'],
  ])
  expect(
    await page.locator('.table-scroll').evaluate((table) => table.scrollWidth <= table.clientWidth),
  ).toBe(true)
  await audit(page)
})
for (const width of [360, 768, 1024, 1440])
  test(`every dialog fits a window ${width} pixels wide`, async ({ page }) => {
    // Synthetic grades that fill the view, with codes outside the grading list and left-out sections.
    const series = {
      source: 'Test fixture grades',
      url: 'https://example.com/grades',
      convention: 'letter',
    }
    const counts = { A: 1200, B: 400, C: 200, D: 50, F: 100, I: 1, P: 1, W: 40, WA: 5, WB: 3 }
    await page.route('**/api/v1/grades?*', (route) =>
      route.fulfill({
        json: {
          records: ['2024 Fall', '2025 Fall'].map((period) => ({
            ...series,
            period,
            instructor: 'Instructor With a Longer Name; Another Instructor With a Longer Name',
            counts,
            sample: 2000,
          })),
          coverage: ['2024 Fall', '2025 Fall'].map((period) => ({
            ...series,
            period,
            shown: 40,
            excluded: [
              { reason: 'duplicate_grade', sections: 1, students: 6 },
              { reason: 'ambiguous_instructor', sections: 2, students: 1088 },
            ],
          })),
        },
      }),
    )
    await page.setViewportSize({ width, height: 800 })
    await page.reload()
    const dialog = page.getByRole('dialog')
    const fits = async (name: string) => {
      const [box, overflow] = await dialog.evaluate((e) => {
        const { left, right, top, bottom } = e.getBoundingClientRect()
        const scrolling = [
          document.documentElement,
          ...e.querySelectorAll('.dialog-body, .table-scroll'),
        ]
        return [
          { left, right, top, bottom },
          scrolling.some((part) => part.scrollWidth > part.clientWidth),
        ] as const
      })
      expect(overflow, name + ' scrolls sideways').toBe(false)
      expect(
        Math.min(box.left, box.top, width - box.right, 800 - box.bottom),
        name,
      ).toBeGreaterThanOrEqual(0)
      await audit(page)
    }
    for (const name of ['About', 'Registration list', /^Compare/, 'Preferences']) {
      await page.getByRole('button', { name }).click()
      await fits(String(name))
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'List', exact: true }).click()
    await page.locator('.agenda-row').first().click()
    await fits('Sections')
    await dialog.getByRole('button', { name: 'Grade history', exact: true }).click()
    await dialog.getByLabel('Semester').selectOption('All semesters')
    await dialog.getByText('left out').click()
    await expect(dialog.getByRole('heading', { name: '4,000 students · ' })).toBeVisible()
    await fits('Grade history')
  })
test('keeps the current schedule visible while new options load', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/v1/schedules/generate', async (route) => {
    await held
    await route.continue()
  })
  await courseRow(page, 'HIST 2610', 'United States History to 1865').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Pin section 001' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByText('Updating…')).toBeVisible()
  await expect(page.locator('.plan-view.updating .event')).toHaveCount(11)
  await expect(page.getByText('Building schedules')).toHaveCount(0)
  release()
  await expect(page.getByText('Updating…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /HIST 2610 · Lecture 001 · Tuesday/ })).toBeVisible()
})
test('drops courses and sections the catalog no longer lists', async ({ page }) => {
  await page.evaluate(() => {
    const key = 'planner:v1:demo'
    const ws = JSON.parse(localStorage.getItem(key)!)
    ws.codes.push('ZZZZ 9999')
    ws.prefs.pinned.push('99999')
    ws.example = false
    localStorage.setItem(key, JSON.stringify(ws))
  })
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: 'Removed ZZZZ 9999' })).toHaveText(
    /^Removed ZZZZ 9999 because .* no longer lists it\. Class 99999 is no longer listed for .*, so your choice for it was removed\.$/,
  )
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(page.getByRole('button', { name: 'In schedule 4' })).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.locator('.notice')).toHaveCount(0)
})
test('draws every class in the text color of its course', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const drawn = await page.locator('.event-box').evaluateAll((boxes) =>
    boxes.map((box) => {
      const course = box.querySelector('strong span')!.textContent
      return course + ' in ' + getComputedStyle(box).color
    }),
  )
  expect([...new Set(drawn)].sort()).toEqual([
    'CSCE 1030 in rgb(32, 77, 139)',
    'ENGL 1310 in rgb(7, 88, 110)',
    'HIST 2610 in rgb(106, 79, 0)',
    'MATH 1710 in rgb(140, 56, 95)',
  ])
})
test('flags closed sections wherever a schedule lists them', async ({ page }) => {
  await page.evaluate(() => {
    const key = 'planner:v1:demo'
    const ws = JSON.parse(localStorage.getItem(key)!)
    ws.prefs.openOnly = false
    ws.prefs.pinned = ['11103']
    ws.example = false
    localStorage.setItem(key, JSON.stringify(ws))
  })
  await page.reload()
  const lab = page.getByRole('button', { name: /^CSCE 1030 Lab · Lab 303 .* Closed$/ })
  await expect(lab).toBeVisible()
  await expect(lab.locator('.flag')).toHaveText('Closed')
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(page.getByRole('dialog').locator('.compare-line', { hasText: 'Lab 303' })).toContainText(
    'Closed',
  )
})
test('planner tabs for the same term stay in step', async ({ page, context }) => {
  await keepExample(page)
  const other = await context.newPage()
  await other.goto(planner)
  await expect(other.getByRole('button', { name: 'In schedule 4' })).toBeVisible()
  await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
  await expect(page.getByRole('button', { name: 'In schedule 5' })).toBeVisible()
  await expect(other.getByRole('button', { name: 'In schedule 5' })).toBeVisible()
  await expect(other.getByRole('button', { name: 'Remove BIOL 1710' })).toBeVisible()
})
test('the courses in the schedule report loading and failures instead of an empty list', async ({
  page,
}) => {
  await page.route('**/api/v1/courses/batch?*', (route) => route.fulfill({ status: 429, body: '' }))
  await page.reload()
  await page.getByRole('button', { name: /^In schedule/ }).click()
  // Like every failure, it leaves the advice to try again to its button.
  await expect(page.locator('.discovery').getByRole('alert')).toHaveText(
    'The planner is busy. Try again',
  )
  await page.unroute('**/api/v1/courses/batch?*')
  await page.route('**/api/v1/courses/batch?*', (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await page.getByRole('button', { name: /^In schedule/ }).click()
  await expect(page.locator('.discovery').getByRole('alert')).toContainText('not available right now')
  await expect(page.getByText('No courses added')).toHaveCount(0)
  await page.unroute('**/api/v1/courses/batch?*')
  await page.locator('.discovery').getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.discovery .course-row')).toHaveCount(4)
})
test('schedule generation failures can be retried or cleared', async ({ page }) => {
  await page.route('**/api/v1/schedules/generate', (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await expect(page.locator('.plan-view').or(page.locator('.empty')).getByRole('alert')).toContainText(
    'The planner is not available right now.',
  )
  // Clearing is offered only when the service refuses the saved selections themselves.
  await expect(page.getByRole('button', { name: 'Clear schedule' })).toHaveCount(0)
  await page.unroute('**/api/v1/schedules/generate')
  await page.getByRole('button', { name: 'Try again' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Example schedule' })).toBeFocused()
  await expect(page.locator('.event')).toHaveCount(11)

  await page.route('**/api/v1/schedules/generate', (route) =>
    route.fulfill({
      status: 422,
      contentType: 'application/problem+json',
      body: JSON.stringify({ status: 422, detail: 'Course not offered in term' }),
    }),
  )
  await page.reload()
  await expect(page.getByRole('alert')).toHaveText('A course is no longer listed this term.')
  await page.getByRole('button', { name: 'Clear schedule' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Clear schedule' }).click()
  await expect(page.getByRole('heading', { name: 'Build your week' })).toBeVisible()
})
test('a failed schedule update keeps the last schedules on screen', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const view = page.locator('.plan-view')
  const notice = page.locator('.schedule-board').getByRole('alert')
  const answer = (failure: (route: Route) => Promise<void>) =>
    page.route('**/api/v1/schedules/generate', failure)
  await answer((route) => route.fulfill({ status: 503, body: '' }))
  await page.getByRole('button', { name: /^HIST 2610 United States History/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Pin section 001' }).click()
  await page.keyboard.press('Escape')
  await expect(notice).toHaveText(
    'Could not update schedules. The planner is not available right now. Showing the last results. Try again',
  )
  await expect(view).toHaveClass(/stale/)
  // Kept schedules fade back in from the updating state and must stay legible.
  await expect(view).toHaveCSS('opacity', '1')
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(page.getByText('Schedule 1 of 5')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear schedule' })).toHaveCount(0)
  await audit(page)
  // The kept schedules leave out the pin that failed, so they are compared with a warning and
  // not offered for registration.
  const registration = page.getByRole('button', { name: 'Registration list' })
  await expect(registration).toBeDisabled()
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(page.getByRole('dialog').locator('.warning')).toHaveText(
    'These are the last schedules that loaded. They do not include your latest changes.',
  )
  await audit(page)
  await page.keyboard.press('Escape')

  // A message's own advice to try again is left to the button.
  const heading = page.getByRole('heading', { name: 'Weekly schedule' })
  for (const [failure, message] of [
    [(route: Route) => route.fulfill({ status: 429, body: '' }), 'The planner is busy.'],
    [(route: Route) => route.abort(), 'The planner is not responding.'],
  ] as const) {
    await page.unroute('**/api/v1/schedules/generate')
    let answered = () => {}
    const held = new Promise<void>((resolve) => (answered = resolve))
    await answer(async (route) => {
      await held
      await failure(route)
    })
    // The notice goes while the planner tries again, so the focus moves to the heading, whose
    // focus mark stays clear of the line below it.
    await notice.getByRole('button', { name: 'Try again' }).press('Enter')
    await expect(heading).toBeFocused()
    await expect(view).toHaveAttribute('aria-busy', 'true')
    await expect(registration).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Compare schedules' })).toBeDisabled()
    expect(
      await heading.evaluate((h) => {
        const style = getComputedStyle(h)
        const reach =
          style.outlineStyle === 'none'
            ? 0
            : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
        return {
          marked: style.outlineStyle !== 'none' || style.textDecorationLine === 'underline',
          clear:
            h.getBoundingClientRect().bottom + reach <=
            h.nextElementSibling!.getBoundingClientRect().top,
        }
      }),
    ).toEqual({ marked: true, clear: true })
    answered()
    await expect(notice).toHaveText(
      'Could not update schedules. ' + message + ' Showing the last results. Try again',
    )
    // The retry failed, so the new notice's Try again takes the focus.
    await expect(notice.getByRole('button', { name: 'Try again' })).toBeFocused()
    await expect(page.locator('.event')).toHaveCount(11)
    await expect(page.getByRole('button', { name: 'Clear schedule' })).toHaveCount(0)
  }

  await page.unroute('**/api/v1/schedules/generate')
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect(notice).toHaveCount(0)
  await expect(view).not.toHaveClass(/stale/)
  await expect(page.locator('.event', { hasText: 'HIST 2610' }).first()).toContainText('Lecture 001')
  await registration.click()
  await expect(page.getByRole('dialog')).toContainText('#14001')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(page.getByRole('dialog').locator('.warning')).toHaveCount(0)
})
test('a failed saved-course request keeps the last schedules and is retried', async ({ page }) => {
  await keepExample(page)
  await expect(page.locator('.event')).toHaveCount(11)
  const batch = '**/api/v1/courses/batch?*'
  const board = page.locator('.schedule-board')
  await page.route(batch, (route) => route.fulfill({ status: 503, body: '' }))
  await page.getByRole('button', { name: 'Add BIOL 1710' }).click()
  await expect(board.getByRole('alert')).toHaveText(
    'Could not update schedules. The planner is not available right now. Showing the last results. Try again',
  )
  await expect(page.locator('.event')).toHaveCount(11)
  await page.unroute(batch)
  await board.getByRole('alert').getByRole('button', { name: 'Try again' }).click()
  await expect(board.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.event', { hasText: 'BIOL 1710' }).first()).toBeVisible()

  // Without schedules to keep, the board's own Try again loads the courses again.
  await page.route(batch, (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await expect(board.getByRole('alert')).toHaveText('The planner is not available right now. Try again')
  await page.unroute(batch)
  await board.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.event', { hasText: 'BIOL 1710' }).first()).toBeVisible()
})
test('an update in another tab invalidates open registration and comparison dialogs', async ({
  page,
  context,
}) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const other = await context.newPage()
  await other.goto(planner)
  await expect(other.locator('.event')).toHaveCount(11)
  const dialog = page.getByRole('dialog')
  const register = page.getByRole('button', { name: 'Registration list' })
  const board = page.locator('.schedule-board')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  await register.click()
  await expect(dialog.getByRole('button', { name: 'Copy class numbers' })).toBeEnabled()
  // The planner asks a busy service twice before it reports a failure.
  await page.route('**/api/v1/schedules/generate', (route) => route.fulfill({ status: 503, body: '' }), {
    times: 2,
  })
  await other.getByRole('button', { name: /^HIST 2610 United States History/ }).click()
  const pin = other.getByRole('dialog').getByRole('button', { name: 'Pin section 001' })
  await pin.click()
  await expect(board.locator('.plan-view')).toHaveClass(/stale/)
  await expect(dialog).toHaveCount(0)
  await expect(register).toBeDisabled()
  await expect(page.locator('#schedule-title')).toBeFocused()

  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await dialog.getByRole('button', { name: 'Schedule 5', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Use schedule 5' })).toBeEnabled()
  // A new pin leaves fewer options than the selected row in the open comparison.
  await other.getByRole('dialog').getByRole('button', { name: 'Pin section 002' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(register).toBeEnabled()
  await expect(board.locator('.arrows')).toContainText('Schedule 1 of 2')
  await register.click()
  await expect(dialog).toContainText('#14002')
  expect(errors).toEqual([])
})

for (const action of ['add', 'remove']) {
  test(`a failed ${action} keeps the last schedule's courses and credit total together`, async ({
    page,
  }) => {
    await keepExample(page)
    const events = page.locator('.event')
    await expect(events).toHaveCount(11)
    const summary = page.locator('.schedule-head p')
    const original = await summary.innerText()
    const prior = await events.allTextContents()
    await page.route(
      '**/api/v1/schedules/generate',
      (route) => route.fulfill({ status: 503, body: '' }),
      { times: 2 },
    )
    const adding = action === 'add'
    await page.getByRole('button', { name: adding ? 'Add BIOL 1710' : 'Remove HIST 2610' }).click()
    await expect(page.locator('.plan-view')).toHaveClass(/stale/)
    await expect(
      page.getByRole('button', { name: adding ? 'In schedule 5' : 'In schedule 3' }),
    ).toBeVisible()
    await expect(summary).toHaveText(original)
    await expect(events).toHaveText(prior)
    await page.getByRole('button', { name: 'Compare schedules' }).click()
    await expect(page.locator('.compare-line')).toHaveCount(4)
    await expect(page.getByRole('dialog')).toContainText('HIST 2610')
    await expect(page.getByRole('dialog')).not.toContainText('BIOL 1710')
    await page.keyboard.press('Escape')
    await page.locator('.schedule-board').getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('button', { name: 'Registration list' })).toBeEnabled()
    await expect(summary).toContainText(adding ? '5 courses' : '3 courses')
  })
}

for (const [status, detail, message] of [
  [400, 'Too many pinned sections for one course. Unpin to continue.', null],
  [400, 'Invalid linked option', 'Check your filters, pinned sections and preferences.'],
  [
    413,
    'Request exceeds 256 KiB. Reduce the number of sections.',
    'This schedule has too many saved options. Remove a course or some of its options.',
  ],
] as const)
  test(`a refused update hides old schedules and says what to change (${status}, ${detail})`, async ({
    page,
  }) => {
    const events = page.locator('.event')
    const board = page.locator('.schedule-board')
    const register = page.getByRole('button', { name: 'Registration list' })
    await expect(events).toHaveCount(11)
    await page.route(
      '**/api/v1/schedules/generate',
      (route) =>
        route.fulfill({
          status,
          contentType: 'application/problem+json',
          body: JSON.stringify({ status, detail }),
        }),
      { times: 1 },
    )
    await page.getByRole('button', { name: /^HIST 2610 United States History/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Pin section 001' }).click()
    await page.keyboard.press('Escape')
    await expect(board.getByRole('alert')).toHaveText(message ?? detail)
    await expect(events).toHaveCount(0)
    await expect(register).toBeDisabled()
    // The same request would be refused again, so there is no Try again. A pinned section can be gone
    // from the term, which loading the courses again settles.
    await expect(board.locator('.empty').getByRole('button')).toHaveText([
      ...(status === 400 ? ['Update courses'] : []),
      ...['Review courses', 'Edit preferences', 'Clear schedule'],
    ])
    await audit(page)
    await board.getByRole('button', { name: 'Edit preferences' }).click()
    await expect(page.getByRole('dialog', { name: 'Schedule preferences' })).toBeVisible()
    await page.keyboard.press('Escape')
    await board.getByRole('button', { name: 'Review courses' }).click()
    const saved = page.locator('.discovery .course-row')
    await expect(saved).toHaveCount(4)
    // The next change is asked about anew.
    await page.getByRole('button', { name: 'Remove HIST 2610' }).click()
    await expect(events.first()).toBeVisible()
    await expect(register).toBeEnabled()
  })
test('a course that the term dropped meanwhile leaves the plan with Update courses', async ({
  page,
}) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const board = page.locator('.schedule-board')
  const register = page.getByRole('button', { name: 'Registration list' })
  // A new catalog came after the page had loaded its courses.
  await page.route('**/api/v1/courses/batch?*', async (route) => {
    const response = await route.fetch()
    const courses: { code: string }[] = await response.json()
    await route.fulfill({ response, json: courses.filter((c) => c.code !== 'HIST 2610') })
  })
  await page.route('**/api/v1/schedules/generate', async (route) => {
    if (!route.request().postDataJSON().courses.includes('HIST 2610')) return route.fallback()
    await route.fulfill({ status: 422, json: { status: 422, detail: 'Course not offered in term' } })
  })
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByLabel('Keep more days free').check()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(board.getByRole('alert')).toHaveText('A course is no longer listed this term.')
  await expect(page.locator('.event')).toHaveCount(0)
  await expect(register).toBeDisabled()
  const buttons = board.locator('.empty').getByRole('button')
  await expect(buttons).toHaveText(['Update courses', 'Clear schedule'])
  await audit(page)
  await buttons.first().press('Enter')
  await expect(page.locator('.notice')).toContainText('Removed HIST 2610 because')
  await expect(page.locator('.event').first()).toBeVisible()
  await expect(page.locator('.event', { hasText: 'HIST 2610' })).toHaveCount(0)
  await expect(page.locator('#schedule-title')).toBeFocused()
  await register.click()
  await expect(page.getByRole('dialog').locator('.compare-line').first()).toBeVisible()
  await expect(page.getByRole('dialog')).not.toContainText('HIST 2610')
})
test('a pinned class that the term dropped meanwhile leaves the plan with Update courses', async ({
  page,
}) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const board = page.locator('.schedule-board')
  // A new catalog without this pinned class came after the page had loaded its courses.
  const gone = '13002'
  await page.route('**/api/v1/courses/batch?*', async (route) => {
    const response = await route.fetch()
    const courses: { sections: { classNumber: string }[] }[] = await response.json()
    const json = courses.map((c) => ({
      ...c,
      sections: c.sections.filter((s) => s.classNumber !== gone),
    }))
    await route.fulfill({ response, json })
  })
  const detail = 'Pinned section ' + gone + ' is not listed for these courses. Unpin to continue.'
  await page.route('**/api/v1/schedules/generate', async (route) => {
    if (!route.request().postDataJSON().preferences.pinned.includes(gone)) return route.fallback()
    await route.fulfill({ status: 400, json: { status: 400, detail } })
  })
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByLabel('Keep more days free').check()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(board.getByRole('alert')).toHaveText(detail)
  const buttons = board.locator('.empty').getByRole('button')
  await expect(buttons).toHaveText([
    ...['Update courses', 'Review courses', 'Edit preferences', 'Clear schedule'],
  ])
  await buttons.first().press('Enter')
  await expect(page.locator('.notice')).toContainText('Class ' + gone + ' is no longer listed for')
  await expect(page.locator('#schedule-title')).toBeFocused()
  await expect(board.getByRole('alert')).toHaveCount(0)
  // The course stays, with a class that is still listed.
  await expect(page.locator('.event').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^In schedule/ })).toContainText('4')
})
test('a failed update hides the busy notice of the schedules it keeps', async ({ page }) => {
  let busy = true
  await page.route('**/api/v1/schedules/generate', async (route) => {
    if (!busy) return route.fulfill({ status: 503, body: '' })
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), truncated: true, busy: true } })
  })
  await page.reload()
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(page.getByText('some schedules may be missing', { exact: false })).toBeVisible()
  busy = false
  await page.getByRole('button', { name: /^HIST 2610 United States History/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Pin section 001' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.schedule-board').getByRole('alert')).toContainText(
    'Could not update schedules.',
  )
  // Only the failure offers Try again, which also searches again in full.
  await expect(page.getByText('some schedules may be missing', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(1)
})
test('a failed update after an empty result shows the failure alone', async ({ page }) => {
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByLabel('From', { exact: true }).fill('09:00')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(page.getByText('No schedule fits')).toBeVisible()
  await page.route('**/api/v1/schedules/generate', (route) => route.fulfill({ status: 429, body: '' }))
  await page.getByRole('button', { name: /^In schedule/ }).click()
  await page.getByRole('checkbox', { name: 'Optional CSCE 1030' }).check()
  const board = page.locator('.schedule-board')
  // The busy message leaves its advice to try again to the button.
  await expect(board.getByRole('alert')).toHaveText('The planner is busy. Try again')
  // The earlier result's reasons and advice no longer apply to the optional course.
  await expect(board).not.toContainText('No schedule fits')
  await expect(board).not.toContainText('CSCE 1030 cannot be scheduled')
  await page.unroute('**/api/v1/schedules/generate')
  await board.getByRole('button', { name: 'Try again' }).click()
  await expect(board.locator('.omitted')).toContainText('Optional course not scheduled: CSCE 1030')
})
test('a failed term list at startup can be retried', async ({ page }) => {
  await page.route('**/api/v1/terms', (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('The planner is not available right now.')
  // Without a term there is no about dialog to open, so the app's name is plain text.
  await expect(page.locator('.startup .brand')).toHaveText('UNT Registration Plus')
  await expect(page.getByRole('button', { name: /UNT Registration Plus/ })).toHaveCount(0)
  await audit(page)
  await page.unroute('**/api/v1/terms')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Example schedule' })).toBeVisible()
  await expect(page.locator('.event')).toHaveCount(11)
})
for (const place of ['first', 'second'])
  test(`pinning a section of the ${place} schedule keeps that schedule`, async ({ page }) => {
    // Only the lecture of MATH 1710 tells the first two schedules apart.
    const lecture = (number: string) =>
      page.getByRole('button', { name: new RegExp('^MATH 1710 · Lecture ' + number + ' · Tuesday') })
    await expect(lecture('003')).toBeVisible()
    if (place === 'first')
      // The other one ranks first as soon as the section is pinned.
      await page.route('**/api/v1/schedules/generate', async (route) => {
        const response = await route.fetch()
        const answer: Results = await response.json()
        const plans = answer.plans.toReversed().map((plan, penalty) => ({ ...plan, penalty }))
        await route.fulfill({ response, json: { ...answer, plans } })
      })
    else await page.getByRole('button', { name: 'Next schedule' }).click()
    const shown = lecture(place === 'first' ? '003' : '002')
    await expect(shown).toBeVisible()
    const history = page.getByRole('button', { name: /^HIST 2610 · Lecture 003 · Tuesday/ })
    const mark = async () => {
      await history.click()
      const answer = page.waitForResponse('**/api/v1/schedules/generate')
      await page.getByRole('dialog').getByRole('button', { name: 'Pin section 003' }).click()
      await answer
      await page.keyboard.press('Escape')
      await expect(page.locator('.option-bar')).not.toHaveAttribute('aria-busy', 'true')
      await expect(history).toBeVisible()
      await expect(shown).toBeVisible()
    }
    await mark()
    await expect(page.locator('.arrows')).toContainText('Schedule 2')
    // Without the pin it stays as well.
    await mark()
  })

test('each list of courses opens at its top', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 420 })
  const list = page.locator('.course-list')
  const rows = page.locator('.discovery .course-row')
  const top = () => list.evaluate((e) => e.scrollTop)
  const toEnd = () => list.evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await expect(rows).toHaveCount(12)
  await toEnd()
  expect(await top()).toBeGreaterThan(0)
  await page.getByRole('button', { name: /^In schedule/ }).click()
  await expect(rows).toHaveCount(4)
  expect(await top()).toBe(0)
  await toEnd()
  expect(await top()).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Explore' }).click()
  await expect(rows).toHaveCount(12)
  expect(await top()).toBe(0)
})

test('the registration list has its buttons above the classes', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 633 })
  await page.getByRole('button', { name: 'Registration list' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Copy class numbers' })).toBeInViewport({ ratio: 1 })
  await expect(dialog.locator('.exports + [role=status] ~ .compare-line').first()).toBeVisible()
})

test('the chosen comparison option is the schedule shown', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const dialog = page.getByRole('dialog')
  /** Such as "CSCE 1030 Lecture 002 Mon / Wed · 9:00–10:20 AM", with what the comparison adds. */
  const sections = () =>
    dialog.locator('.compare-line').evaluateAll((lines) =>
      lines.flatMap((line) =>
        [...line.querySelectorAll('p')].map((p) => {
          const text = p.cloneNode(true) as HTMLElement
          for (const part of text.querySelectorAll('small, .flag')) part.remove()
          const code = line.querySelector('strong')!.textContent
          return (code + ' ' + text.textContent).replace(/\s+/g, ' ').trim()
        }),
      ),
    )
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(dialog.getByText('Best first. Select one to see its classes.')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Classes in schedule 1' })).toBeVisible()
  const first = await sections()
  await dialog.getByRole('button', { name: 'Schedule 2', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Classes in schedule 2' })).toBeVisible()
  const second = await sections()
  expect(second).not.toEqual(first)
  // Every section has its days and times and who teaches it.
  expect(second.length).toBeGreaterThan(4)
  for (const line of second) expect(line).toMatch(/ · (.*\d:\d\d.*[AP]M|No set times)/)
  await expect(dialog.locator('.compare-line p small')).toHaveCount(second.length)
  await expect(dialog.locator('.ranking')).toHaveText(
    /^(Could be better: .+\.|Meets all your preferences\.)$/,
  )
  // Every class of these runs the whole term.
  await expect(dialog).not.toContainText(/penalt|points|weekly averages/i)
  const row = dialog.locator('tr.chosen td')
  const [gaps, transfers] = await Promise.all([row.nth(3).innerText(), row.nth(5).innerText()])
  await dialog.getByRole('button', { name: 'Use schedule 2' }).click()
  const summary = page.locator('.summary')
  await expect(summary).toContainText(gaps === '0m' ? 'No gaps' : gaps + ' in gaps')
  await expect(summary).toContainText(+transfers ? transfers + ' campus change' : 'No campus changes')

  const agenda = async () => {
    await page.getByRole('button', { name: 'List', exact: true }).click()
    const rows = (await page.locator('.agenda-row > span:first-child').allInnerTexts()).map((t) =>
      t.replace(/\s+/g, ' ').replace(/ · #\d+$/, ''),
    )
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    return rows.sort()
  }
  // "CSCE 1030 Lecture 002 · Mon / Wed · 9:00–10:20 AM" is "CSCE 1030 Lecture 002" in the list.
  const expected = second.map((line) => line.slice(0, line.indexOf(' · '))).sort()
  expect(await agenda()).toEqual(expected)
  await page.reload()
  await expect(page.locator('.arrows')).toContainText('Schedule 2')
  expect(await agenda()).toEqual(expected)
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(dialog.getByRole('heading', { name: 'Classes in schedule 2' })).toBeVisible()
  expect(await sections()).toEqual(second)
})
test('grade history says when it includes grades under an earlier code', async ({ page }) => {
  const counts = { A: 30, B: 10 }
  const release = { source: 'Test grades', url: 'https://example.com/grades', convention: 'letter' }
  const record = { ...release, period: '2025 Fall', instructor: 'Instructor A', counts, sample: 40 }
  let more = {}
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({ json: { records: [record], coverage: [], ...more } }),
  )
  const line = page.getByRole('dialog').getByText('Includes grades from when this course was')
  const history = async () => {
    await page.reload()
    await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Grade history' }).click()
    await expect(page.getByRole('heading', { name: '40 students · Fall 2025' })).toBeVisible()
  }
  await history()
  await expect(line).toHaveCount(0)
  more = { formerCode: 'SAMP 1030' }
  await history()
  await expect(line).toHaveText('Includes grades from when this course was SAMP 1030.')
  await audit(page)
})
test('grade history shows the distribution for the chosen instructor', async ({ page }) => {
  const record = (instructor: string, counts: Record<string, number>) => ({
    period: 'Fall 2018',
    instructor,
    source: 'Test fixture grades',
    url: 'https://example.com/grades',
    convention: 'letter',
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [
          record('Instructor A', { A: 30, B: 10, C: 5, D: 3, F: 2 }),
          record('Instructor B', { A: 10, B: 20, C: 10, W: 10 }),
          { ...record('Instructor A', { P: 15 }), convention: 'Pass/fail' },
          { ...record('Instructor C', { A: 6 }), source: 'Other release', url: 'https://example.org/' },
        ],
        coverage: [],
      },
    }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.getByRole('heading', { name: '100 students · Fall 2018' })).toBeVisible()
  const bar = (grade: string) =>
    dialog.locator('.bar').filter({ has: page.locator('b', { hasText: grade }) })
  await expect(bar('A')).toContainText('40.0%')
  await expect(bar('W')).toContainText('10.0%')
  // One credit, whichever release the grades are from. The page it opens names each release.
  const link = dialog.locator('.dialog-body').getByRole('link')
  await expect(link).toHaveText(['Source: UNT public records'])
  await expect(link).toHaveAttribute('href', '/legal#grade-data')
  await dialog.getByLabel('Instructor').selectOption('Instructor A')
  await expect(dialog.getByRole('heading', { name: '50 students · Fall 2018' })).toBeVisible()
  await expect(bar('A')).toContainText('60.0%')
  await expect(bar('F')).toContainText('4.0%')
  await expect(bar('W')).toHaveCount(0)
  await dialog.getByLabel('Years').selectOption({ label: 'Fall 2018 · Test fixture grades · Pass/fail' })
  await expect(dialog.getByRole('heading', { name: '15 students · Fall 2018' })).toBeVisible()
  await expect(bar('P')).toContainText('100.0%')
  await dialog.getByLabel('Years').selectOption({ label: 'Fall 2018 · Other release · letter' })
  await expect(dialog.getByLabel('Instructor')).toHaveValue('')
  await expect(dialog.getByRole('heading', { name: '6 students · Fall 2018' })).toBeVisible()
  await expect(link).toHaveText(['Source: UNT public records'])
})
test('grade history combines every semester of the chosen years', async ({ page }) => {
  const record = (period: string, instructor: string, counts: Record<string, number>) => ({
    period,
    instructor,
    source: 'Test fixture grades',
    url: 'https://example.com/grades',
    convention: 'letter',
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [
          record('2018 Fall', 'Instructor A', { A: 30, B: 10 }),
          record('2018 Spring', 'Instructor B', { A: 10, C: 10 }),
          record('2017 Fall', 'Instructor A', { A: 20, F: 20 }),
          { ...record('2017 Fall', 'Instructor C', { A: 5 }), source: 'Other release' },
        ],
        coverage: [],
      },
    }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  const semester = dialog.getByLabel('Semester')
  const instructor = dialog.getByLabel('Instructor')
  const bar = (grade: string) =>
    dialog.locator('.bar').filter({ has: page.locator('b', { hasText: grade }) })
  await expect(semester.locator('option')).toHaveText([
    'All semesters',
    'Fall 2018',
    'Spring 2018',
    'Fall 2017',
  ])
  await instructor.selectOption('Instructor A')
  await semester.selectOption('All semesters')
  await expect(instructor).toHaveValue('Instructor A')
  await expect(
    dialog.getByRole('heading', { name: '80 students · Fall 2017 to Fall 2018' }),
  ).toBeVisible()
  await expect(bar('A')).toContainText('62.5%')
  await instructor.selectOption('')
  await expect(
    dialog.getByRole('heading', { name: '100 students · Fall 2017 to Fall 2018' }),
  ).toBeVisible()
  await expect(instructor.locator('option')).toHaveText([
    'All instructors',
    'Instructor A',
    'Instructor B',
  ])
  await expect(dialog.getByLabel('Years').locator('option')).toHaveText([
    'Fall 2017 to Fall 2018',
    'Fall 2017',
  ])
  await dialog.getByLabel('Years').selectOption({ label: 'Fall 2017' })
  await expect(dialog.getByRole('heading', { name: '5 students · Fall 2017' })).toBeVisible()
  await instructor.selectOption('Instructor C')
  await semester.selectOption('2018 Spring')
  await expect(instructor).toHaveValue('')
  await expect(dialog.getByRole('heading', { name: '20 students · Spring 2018' })).toBeVisible()
  await audit(page)
})

test('grade history groups codes outside the grading list and says what UNT defines', async ({
  page,
}) => {
  // Synthetic counts that include codes UNT's grading list does not name.
  const counts = { A: 50, B: 30, W: 10, WA: 6, WB: 3, AU: 1 }
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [
          {
            period: '2025 Fall',
            instructor: 'Instructor A',
            source: 'Test fixture grades',
            url: 'https://example.com/grades',
            convention: 'letter',
            counts,
            sample: 100,
          },
        ],
        coverage: [],
      },
    }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.getByRole('heading', { name: '100 students · Fall 2025' })).toBeVisible()
  const labels = dialog.locator('.bar b')
  await expect(labels).toHaveText(['A', 'B', 'C', 'D', 'F', 'W', 'Other'])
  const other = dialog.getByRole('group', { name: 'Other codes' })
  await expect(other).toContainText('10.0%')
  const meanings = 'Other codes: AU 1 (audit), WA 6 (administrative withdrawal), WB 3.'
  await expect(other).toHaveAccessibleDescription(meanings)
  await expect(dialog.getByText(meanings)).toBeVisible()
  await audit(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const box = (await other.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  const label = (await other.locator('b').boundingBox())!
  const track = (await other.locator(':scope > div').boundingBox())!
  expect(label.x + label.width).toBeLessThanOrEqual(track.x)
})
test('grade history says how many sections each view includes and why others are left out', async ({
  page,
}) => {
  // Synthetic grades and coverage. Summer 2025 lost its only section, and Fall 2024 was
  // imported before coverage was recorded.
  const series = {
    source: 'Test fixture grades',
    url: 'https://example.com/grades',
    convention: 'letter',
  }
  const record = (period: string, instructor: string, counts: Record<string, number>) => ({
    ...series,
    period,
    instructor,
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [
          record('2025 Fall', 'Avery Reed', { A: 120, B: 40, C: 20, D: 5, F: 10, W: 4, WA: 1 }),
          record('2025 Fall', 'Mina Chen', { A: 60, B: 20, C: 10, F: 5, W: 5 }),
          record('2025 Spring', 'Avery Reed', { A: 50, B: 30, C: 10, F: 5, W: 5 }),
          record('2024 Fall', 'Kai Nguyen', { A: 30, B: 10 }),
        ],
        coverage: [
          {
            ...series,
            period: '2025 Fall',
            shown: 12,
            excluded: [
              { reason: 'no_grades', sections: 3, students: null },
              { reason: 'duplicate_grade', sections: 1, students: 6 },
              { reason: 'enrollment_mismatch', sections: 2, students: 1088 },
            ],
          },
          {
            ...series,
            period: '2025 Summer',
            shown: 0,
            excluded: [{ reason: 'missing_instructor', sections: 1, students: 25 }],
          },
          { ...series, period: '2025 Spring', shown: 4, excluded: [] },
          {
            ...series,
            period: '2023 Fall',
            shown: 3,
            excluded: [{ reason: 'enrollment_mismatch', sections: 1, students: 310 }],
          },
        ],
      },
    }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  const semester = dialog.getByLabel('Semester')
  const sections = dialog.locator('.coverage')
  const summary = sections.locator('summary')
  await expect(semester).toHaveValue('2025 Fall')
  await expect(dialog.getByRole('heading', { name: '300 students · Fall 2025' })).toBeVisible()
  await expect(summary).toHaveText('Grades from 12 sections of this course · 3 left out')
  await expect(sections.locator('p, li')).toHaveText([
    '3 of 15 sections not shown:',
    '1 section (6 students): a grade listed twice',
    '2 sections (1,088 students): grade totals that do not match enrollment',
    '3 more sections list no grades.',
  ])
  // The reasons wait behind the count, which the keyboard opens.
  await expect(sections.locator('li').first()).toBeHidden()
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(sections.locator('li').first()).toBeVisible()
  await audit(page)
  // The count is of the whole course's sections, so one instructor's grades hide it.
  await dialog.getByLabel('Instructor').selectOption('Mina Chen')
  await expect(dialog.getByRole('heading', { name: '100 students · Fall 2025' })).toBeVisible()
  await expect(sections).toHaveCount(0)
  await dialog.getByLabel('Instructor').selectOption('')

  await semester.selectOption('2025 Spring')
  await expect(sections).toHaveText('Grades from 4 sections of this course')
  await expect(summary).toHaveCount(0)
  // With nothing to chart, the reason shows at once.
  await semester.selectOption('2025 Summer')
  await expect(dialog.getByRole('heading', { name: 'No grades shown for Summer 2025' })).toBeVisible()
  await expect(dialog.locator('.bar')).toHaveCount(0)
  await expect(sections).toHaveText('1 of 1 section (25 students) not shown: no instructor named.')
  // Fall 2024 has no recorded counts, so nothing is said about its sections.
  await semester.selectOption('2024 Fall')
  await expect(dialog.getByRole('heading', { name: '40 students · Fall 2024' })).toBeVisible()
  await expect(sections).toHaveCount(0)
  await semester.selectOption('2023 Fall')
  await expect(dialog.getByRole('heading', { name: 'No grades shown for Fall 2023' })).toBeVisible()
  await expect(sections).toHaveText(
    '1 of 4 sections (310 students) not shown: grade totals that do not match enrollment.',
  )

  await semester.selectOption('All semesters')
  // The heading names the semesters behind the chart. Fall 2023 has no grades shown.
  await expect(
    dialog.getByRole('heading', { name: '440 students · Fall 2024 to Fall 2025' }),
  ).toBeVisible()
  await expect(dialog.getByLabel('Instructor').locator('option')).toHaveText([
    'All instructors',
    'Avery Reed',
    'Mina Chen',
    'Kai Nguyen',
  ])
  // A count over every semester would leave out Fall 2024, so none is given.
  await expect(sections).toHaveCount(0)
  await dialog.getByLabel('Instructor').selectOption('Avery Reed')
  await expect(
    dialog.getByRole('heading', { name: '300 students · Spring 2025 to Fall 2025' }),
  ).toBeVisible()
  await audit(page)
  await semester.selectOption('2025 Fall')
  await dialog.getByLabel('Instructor').selectOption('')
  await sections.locator('summary').click()
  await page.setViewportSize({ width: 390, height: 844 })
  const box = (await sections.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(await dialog.locator('.dialog-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
})
test('grade history counts the sections of the chosen source only', async ({ page }) => {
  // Synthetic grades from two sources that both cover Fall 2025.
  const first = {
    source: 'Test fixture grades',
    url: 'https://example.com/grades',
    convention: 'letter',
  }
  const second = { source: 'Other release', url: 'https://example.org/', convention: 'letter' }
  const record = (series: typeof first, period: string, counts: Record<string, number>) => ({
    ...series,
    period,
    instructor: 'Avery Reed',
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [
          record(first, '2025 Fall', { A: 20, B: 10 }),
          record(second, '2025 Fall', { A: 8, C: 2 }),
          record(second, '2024 Fall', { B: 6 }),
        ],
        coverage: [
          {
            ...first,
            period: '2025 Fall',
            shown: 1,
            excluded: [{ reason: 'enrollment_mismatch', sections: 1, students: 40 }],
          },
          { ...second, period: '2025 Fall', shown: 2, excluded: [] },
          {
            ...second,
            period: '2024 Fall',
            shown: 1,
            excluded: [{ reason: 'missing_instructor', sections: 1, students: 9 }],
          },
        ],
      },
    }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  const source = dialog.getByLabel('Years')
  const sections = dialog.locator('.coverage')
  await expect(dialog.getByRole('heading', { name: '30 students · Fall 2025' })).toBeVisible()
  await expect(sections.locator('summary')).toHaveText(
    'Grades from 1 section of this course · 1 left out',
  )
  await expect(sections.locator('p')).toHaveText(
    '1 of 2 sections (40 students) not shown: grade totals that do not match enrollment.',
  )
  await source.selectOption({ label: 'Fall 2025 · Other release · letter' })
  await expect(dialog.getByRole('heading', { name: '10 students · Fall 2025' })).toBeVisible()
  await expect(sections).toHaveText('Grades from 2 sections of this course')
  await dialog.getByLabel('Semester').selectOption('All semesters')
  await expect(
    dialog.getByRole('heading', { name: '16 students · Fall 2024 to Fall 2025' }),
  ).toBeVisible()
  await expect(sections.locator('summary')).toHaveText(
    'Grades from 3 sections of this course · 1 left out',
  )
  await expect(sections.locator('p')).toHaveText(
    '1 of 4 sections (9 students) not shown: no instructor named.',
  )
  await expect(source.locator('option')).toHaveText(['Fall 2025', 'Fall 2024 to Fall 2025'])
  await source.selectOption({ label: 'Fall 2025' })
  await expect(dialog.getByRole('heading', { name: '30 students · Fall 2025' })).toBeVisible()
  await expect(sections.locator('summary')).toHaveText(
    'Grades from 1 section of this course · 1 left out',
  )
})
test('grade history explains a course whose every section was left out', async ({ page }) => {
  // Synthetic coverage with no section shown.
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [],
        coverage: [
          {
            period: '2018 Fall',
            source: 'Test fixture grades',
            url: 'https://example.com/grades',
            convention: 'letter',
            shown: 0,
            excluded: [
              { reason: 'no_grades', sections: 2, students: null },
              { reason: 'enrollment_mismatch', sections: 1, students: 30 },
            ],
          },
        ],
      },
    }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.getByRole('heading', { name: 'No grades shown for Fall 2018' })).toBeVisible()
  await expect(dialog.locator('.coverage p')).toHaveText([
    '1 of 1 section (30 students) not shown: grade totals that do not match enrollment.',
    '2 more sections list no grades.',
  ])
  await expect(dialog.getByRole('link', { name: 'Source: UNT public records' })).toBeVisible()
  await audit(page)
})

test('a course without records says it has no grade history', async ({ page }) => {
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({ json: { records: [], coverage: [] } }),
  )
  await page.reload()
  await courseRow(page, 'CSCE 1030', 'Computer Science I').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.locator('.dialog-body')).toHaveText('No grade history for CSCE 1030.')
})
test('a made-up term shows past grades as a term of UNT does', async ({ page }) => {
  let term: object = { ...testTerm, kind: 'synthetic' }
  await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [term] }))
  await page.route('**/api/v1/courses?*', (route) =>
    route.fulfill({
      json: {
        items: [course('CSCE 1030', '001', [meeting(1, 540, 590, [null, null])])],
        hasMore: false,
      },
    }),
  )
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({
      json: {
        records: [
          {
            period: '2025 Fall',
            instructor: 'Instructor 001',
            source: 'Test fixture grades',
            url: 'https://example.com/grades',
            convention: 'letter',
            counts: { A: 6, B: 4 },
            sample: 10,
          },
        ],
        coverage: [],
      },
    }),
  )
  const dialog = page.getByRole('dialog')
  for (term of [term, testTerm]) {
    await page.setViewportSize({ width: 1366, height: 844 })
    await page.reload()
    await courseRow(page, 'CSCE 1030', 'Test course 001').click()
    await expect(dialog.locator('.drawer-title p').first()).toHaveText('3 credits')
    await expect(dialog.locator('.section-row')).toContainText(
      '3.60 GPA · 10 students · last taught Fall 2025',
    )
    await dialog.getByRole('button', { name: 'Grades by semester for Instructor 001' }).click()
    await expect(dialog.getByLabel('Instructor')).toHaveValue('Instructor 001')
    await audit(page)
    // The chart names its semester even where a phone has scrolled the choice of it away.
    await page.setViewportSize({ width: 360, height: 480 })
    await dialog.locator('.bars').evaluate((bars) => bars.scrollIntoView({ block: 'end' }))
    await expect(dialog.getByLabel('Semester')).not.toBeInViewport()
    await expect(
      dialog.getByRole('heading', { name: '10 students · Fall 2025', exact: true }),
    ).toBeInViewport()
    await expect(page.getByText(/demo|fictional/i)).toHaveCount(0)
  }
})

test('closing the drawer after pinning from the calendar keeps keyboard focus', async ({ page }) => {
  const event = page.getByRole('button', { name: /^HIST 2610 · Lecture/ }).first()
  const before = await event.getAttribute('title')
  await event.click()
  const dialog = page.getByRole('dialog')
  const current = before!.match(/Lecture (\d+)/)![1]
  const other = current === '001' ? '002' : '001'
  await dialog.getByRole('button', { name: 'Pin section ' + other }).click()
  await expect(
    page.getByRole('button', { name: new RegExp('^HIST 2610 · Lecture ' + other) }).first(),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const focused = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return {
      body: el === document.body,
      id: el?.id,
      course: el?.closest('[data-course]')?.getAttribute('data-course'),
      label: el?.getAttribute('title'),
    }
  })
  expect(focused.body).toBe(false)
  expect(
    focused.course === 'HIST 2610' ||
      focused.id === 'schedule-title' ||
      !!focused.label?.startsWith('HIST 2610 · Lecture ' + other),
  ).toBe(true)
})

const testTerm = {
  id: 'test-2027',
  label: 'Spring 2027',
  starts: '2027-01-11',
  ends: '2027-05-07',
  source: 'Test catalog',
  kind: 'official',
  collected: '2026-12-19',
}
type Dates = readonly [string | null, string | null]
const firstHalf: Dates = ['2027-01-11', '2027-03-05'],
  secondHalf: Dates = ['2027-03-08', '2027-05-07']
const meeting = (
  day: number,
  start: number,
  end: number,
  [starts, ends]: Dates,
  place = { campus: 'Denton', room: 'GAB 105' },
) => ({ day, start, end, ...place, starts, ends })
type Meeting = ReturnType<typeof meeting>
const course = (
  code: string,
  number: string,
  meetings: Meeting[],
  { component = 'Lecture', status = 'Open' } = {},
) => ({
  code,
  title: 'Test course ' + number,
  credits: 3,
  description: '',
  prerequisites: '',
  corequisites: '',
  sections: [
    {
      classNumber: '5' + number,
      number,
      component,
      mode: 'In person',
      status,
      seats: 5,
      capacity: 30,
      timing: 'scheduled',
      instructors: [{ id: 'test:' + number, name: 'Instructor ' + number }],
      meetings,
    },
  ],
  options: [['5' + number]],
  matches: [],
})

/** Serves a test term whose only schedule takes one section of every course, all saved. */
async function testCatalog(page: Page, courses: ReturnType<typeof course>[]) {
  const plan = {
    classes: Object.fromEntries(courses.map((c) => [c.code, [c.sections[0].classNumber]])),
    penalty: 0,
    breakdown: { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 },
    days: 4,
    gapMinutes: 0,
    transfers: 0,
    longestDay: 150,
    outsideMinutes: 0,
  }
  await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [testTerm] }))
  await page.route('**/api/v1/courses?*', (route) =>
    route.fulfill({ json: { items: courses, hasMore: false } }),
  )
  await page.route('**/api/v1/courses/batch?*', (route) => route.fulfill({ json: courses }))
  await page.route('**/api/v1/schedules/generate', (route) =>
    route.fulfill({ json: { plans: [plan], reasons: [], truncated: false } }),
  )
  await page.evaluate(
    (codes) =>
      localStorage.setItem(
        'planner:v1:test-2027',
        JSON.stringify({
          codes,
          option: 0,
          example: false,
          prefs: { pinned: [], excluded: [], blocked: [], preferredInstructors: [] },
        }),
      ),
    courses.map((c) => c.code),
  )
  await page.reload()
}

// Two eight-week courses meet at overlapping times on the same days, and one course spans the term.
async function partialTerm(page: Page) {
  await testCatalog(page, [
    course('MATH 1100', '081', [meeting(2, 600, 710, firstHalf), meeting(4, 600, 710, firstHalf)]),
    course('ENGL 1310', '082', [meeting(2, 630, 750, secondHalf), meeting(4, 630, 750, secondHalf)]),
    course('HIST 2610', '001', [
      meeting(1, 540, 590, [null, null]),
      meeting(3, 540, 590, [testTerm.starts, testTerm.ends]),
    ]),
    course('BIOL 1710', '083', [meeting(5, 540, 590, firstHalf)]),
    course('CHEM 1410', '084', [meeting(3, 640, 810, [null, null])]),
  ])
}
test('classes below the visible hours are named with a way to them', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const all: Dates = [null, null]
  await testCatalog(page, [
    course('CSCE 1030', '001', [meeting(1, 480, 530, all)]),
    course('ART 1300', '002', [meeting(4, 1130, 1210, all)]),
    course('MATH 1710', '003', [meeting(2, 1120, 1260, all), meeting(4, 1220, 1260, all)]),
    course('HIST 2610', '004', [meeting(5, 1140, 1190, all)]),
  ])
  // The earliest comes first, and a course with two such classes is named once.
  const later = page.getByRole('button', { name: /^Later: / })
  await expect(later).toHaveText('Later: MATH 1710, ART 1300 + 1')
  const math = page.getByRole('button', { name: /^MATH 1710 · Lecture 003 · Tuesday/ })
  await expect(math).not.toBeInViewport()
  await audit(page)
  await later.click()
  await expect(math).toBeInViewport({ ratio: 0.99 })
  await expect(math).toBeFocused()
  // At the end of the week nothing is left to name.
  await page.locator('.calendar-scroll').evaluate((area) => area.scrollTo(0, area.scrollHeight))
  await expect(later).toHaveCount(0)
  await page.locator('.calendar-scroll').evaluate((area) => area.scrollTo(0, 0))
  await expect(later).toHaveCount(1)
  // Nor in a window with room for the whole week.
  await page.setViewportSize({ width: 1280, height: 1500 })
  await expect(later).toHaveCount(0)
  // A phone has room for the names in one line.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(later).toHaveText('Later: MATH 1710, ART 1300 + 1')
  expect((await later.boundingBox())!.height).toBeLessThan(36)
})
test('the lists of the planner scroll and the page behind them does not', async ({ page }) => {
  const below = (at: Locator) => at.evaluate((e) => e.scrollHeight - e.clientHeight)
  const coursesTab = page.getByRole('button', { name: /^Courses \(\d+\)$/ })
  for (const [width, height] of [
    [1366, 768],
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    if (await coursesTab.isVisible()) await coursesTab.click()
    for (const tab of [/^Explore/, /^In schedule/]) {
      await page.getByRole('button', { name: tab }).click()
      await expect(page.locator('.course-row .staff').last()).toBeAttached()
      const view = String(tab) + ' at ' + width
      expect(await below(page.locator('.course-list')), view).toBeGreaterThan(0)
      expect(await below(page.locator('html')), view).toBe(0)
    }
    const schedule = page.getByRole('button', { name: 'Schedule', exact: true })
    if (await schedule.isVisible()) await schedule.click()
    for (const name of ['List', 'Week']) {
      await page.getByRole('button', { name, exact: true }).click()
      await expect(page.locator(name === 'Week' ? '.event' : '.agenda-row').first()).toBeVisible()
      expect(await below(page.locator('html')), name + ' at ' + width).toBe(0)
    }
  }
})
test('a class away from the main campus shows its campus in the week', async ({ page }) => {
  const all: Dates = [null, null]
  const frisco = { campus: 'Frisco', room: 'FRLD 300' }
  const discovery = { campus: 'Discovery Park', room: 'NTDP F218' }
  await testCatalog(page, [
    course('ACCT 2020', '501', [meeting(1, 600, 680, all, frisco)]),
    course('CSCE 1030', '303', [meeting(2, 640, 810, all, discovery)]),
    course('MATH 1710', '001', [meeting(3, 600, 680, all)]),
  ])
  const event = (code: string) => page.getByRole('button', { name: new RegExp('^' + code + ' · ') })
  const name = 'ACCT 2020 · Lecture 501 · Monday · 10:00–11:20 AM · FRLD 300 · Frisco · Instructor 501'
  await expect(event('ACCT 2020')).toHaveAccessibleName(name)
  await expect(event('ACCT 2020')).toHaveAttribute('title', name)
  await expect(event('MATH 1710')).toHaveAccessibleName(/ · GAB 105 · Instructor/)
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    for (const [code, place] of [
      ['ACCT 2020', 'FRLD 300 · Frisco'],
      ['CSCE 1030', 'NTDP F218 · Discovery Park'],
    ])
      await expect
        .poll(
          async () =>
            (await eventText(event(code))).find(({ text }) => text.replace(/\s/g, ' ') === place)?.state,
          code + ' at ' + width,
        )
        .toBe('whole')
  }
  await audit(page)
})
test('the lists of a phone keep dates whole and class numbers beside their classes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const flagged = { status: 'Waitlist' }
  await testCatalog(page, [
    course('ACCT 2010', '401', [meeting(1, 600, 680, firstHalf)], flagged),
    course('HIST 2620', '434', [meeting(2, 600, 680, secondHalf)], flagged),
    course('MATH 1710', '001', [meeting(3, 600, 680, [null, null])]),
  ])
  await page.getByRole('button', { name: 'Registration list' }).click()
  const lines = page.getByRole('dialog').locator('.compare-line')
  await expect(lines).toHaveCount(3)
  const drawn = await lines.evaluateAll((all) =>
    all.map((line) => {
      const [text, number] = [...line.children].map((part) => part.getBoundingClientRect())
      return {
        beside: number.left >= text.right && number.top < text.bottom,
        dates: [...line.querySelectorAll('.date')].map((date) => date.getClientRects().length),
      }
    }),
  )
  expect(drawn).toEqual([
    { beside: true, dates: [1] },
    { beside: true, dates: [1] },
    { beside: true, dates: [] },
  ])
})
test('a class that has begun says so wherever it can be chosen', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00'))
  const winter = { starts: '2026-12-14', ends: '2027-01-08' }
  const online = course('TECM 2700', '700', [])
  Object.assign(online.sections[0], { ...winter, mode: 'Online', timing: 'async' })
  await testCatalog(page, [online, course('HIST 2610', '001', [meeting(1, 540, 590, [null, null])])])
  const started = page.locator('.flag', { hasText: 'Already started' })
  const dialog = page.getByRole('dialog')
  await expect(page.locator('.async')).toContainText('Already started')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expect(page.locator('.agenda-row').filter({ has: started })).toHaveCount(1)
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.locator('.compare-line').filter({ has: started })).toContainText('TECM 2700')
  await audit(page)
  await page.keyboard.press('Escape')
  await page.locator('.agenda-row', { hasText: 'TECM 2700' }).click()
  await expect(dialog.locator('.section-row').filter({ has: started })).toHaveCount(1)
  await audit(page)
})
test('a term that is the only one is plain text in the header', async ({ page }) => {
  await testCatalog(page, [course('HIST 2610', '001', [meeting(1, 540, 590, [null, null])])])
  await expect(page.locator('.app-header .term-select')).toHaveText('Spring 2027')
  await expect(page.getByRole('combobox', { name: 'Term' })).toHaveCount(0)
  // At a small width the two buttons show only an icon, which their title names.
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['Preferences', 'Registration list'])
    await expect(page.getByRole('button', { name })).toHaveAttribute('title', name)
})
test('meetings for part of the term show their dates side by side in each view', async ({ page }) => {
  await partialTerm(page)
  const math = page.getByRole('button', {
    name: 'MATH 1100 · Lecture 081 · Tuesday · 10:00–11:50 AM · Jan 11 – Mar 5 · GAB 105 · Instructor 081',
  })
  const english = page.getByRole('button', {
    name: /^ENGL 1310 · Lecture 082 · Tuesday · 10:30 AM–12:30 PM · Mar 8 – May 7 · /,
  })
  await expect(math).toContainText('Jan 11 – Mar 5')
  await expect(english).toContainText('Mar 8 – May 7')
  await expect(math).toHaveAttribute('title', /Jan 11 – Mar 5/)
  const [a, b] = [(await math.boundingBox())!, (await english.boundingBox())!]
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1)
  expect(b.y).toBeLessThan(a.y + a.height)
  expect(b.width).toBeCloseTo(a.width, 0)
  // Each half-width event shows its whole date range rather than truncating it.
  for (const event of [math, english])
    expect(
      await event.locator('.event-dates').evaluate((dates) => {
        const box = dates.closest('.event-box')!.getBoundingClientRect(),
          own = dates.getBoundingClientRect()
        return dates.scrollWidth <= dates.clientWidth && own.top >= box.top && own.bottom <= box.bottom
      }),
    ).toBe(true)
  await expect(page.getByRole('button', { name: /^HIST 2610 · Lecture 001 · / })).toHaveCount(2)
  await expect(page.getByRole('button', { name: /^HIST 2610 .*(Jan|May)/ })).toHaveCount(0)
  await audit(page)

  await page.getByRole('button', { name: 'List', exact: true }).click()
  const row = (code: string) => page.locator('.agenda-row', { hasText: code })
  await expect(row('MATH 1100')).toContainText('Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5')
  await expect(row('ENGL 1310')).toContainText('Tue / Thu · 10:30 AM–12:30 PM · Mar 8 – May 7')
  await expect(row('HIST 2610')).toContainText('Mon / Wed · 9:00–9:50 AM')
  await expect(row('HIST 2610')).not.toContainText(/Jan|May/)
  await row('ENGL 1310').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.section-row')).toContainText(
    'Tue / Thu · 10:30 AM–12:30 PM · Mar 8 – May 7',
  )
  await audit(page)
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(row('MATH 1100')).toContainText('Jan 11 – Mar 5')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
test('a status in the list stands beside the course code', async ({ page }) => {
  const whole: [null, null] = [null, null]
  await testCatalog(page, [
    course('ENGL 1310', '001', [meeting(1, 540, 590, whole)], { status: 'Waitlist' }),
    course('HIST 2610', '001', [meeting(2, 540, 590, whole)], { status: 'Closed' }),
  ])
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const flags = page.locator('.agenda-row .flag')
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(flags).toHaveText(['Waitlist', 'Closed'])
    // The colored bar belongs to the course, not to its status as well.
    for (const flag of await flags.all()) await expect(flag).toHaveCSS('border-left-width', '0px')
    await expect(flags.first()).toHaveCSS('color', 'rgb(112, 70, 20)')
    await expect(flags.last()).toHaveCSS('color', 'rgb(138, 44, 34)')
    const apart = await flags.evaluateAll((all) =>
      all.map((flag) => {
        const code = document.createRange()
        code.selectNode(flag.parentElement!.firstChild!)
        const [text, box] = [code.getBoundingClientRect(), flag.getBoundingClientRect()]
        return Math.abs(text.top + text.bottom - box.top - box.bottom) / 2
      }),
    )
    for (const distance of apart) expect(distance, width + ' px').toBeLessThan(4)
  }
})
test('a location too long for one line wraps beside its pin', async ({ page }) => {
  const whole: [null, null] = [null, null]
  const rooms = { room: 'NTDP B185 · Discovery Park, GAB 105 · Denton, SAGE 116', campus: 'Denton' }
  await testCatalog(page, [course('ENGL 1310', '001', [meeting(1, 540, 590, whole, rooms)])])
  for (const width of [1366, 360]) {
    await page.setViewportSize({ width, height: 844 })
    if (width === 360) await page.getByRole('button', { name: 'List', exact: true }).click()
    await page
      .getByRole('button', { name: /^ENGL 1310/ })
      .last()
      .click()
    const fact = page.getByRole('dialog').locator('.fact', { hasText: 'Discovery Park' })
    const place = await fact.evaluate((row) => {
      const icon = row.querySelector('svg')!.getBoundingClientRect()
      const lines = document.createRange()
      lines.selectNodeContents(row.querySelector('span')!)
      const rects = [...lines.getClientRects()]
      const level = (icon.top + icon.bottom) / 2 - (rects[0].top + rects[0].bottom) / 2
      return {
        lines: new Set(rects.map((r) => r.top)).size,
        level: Math.abs(level) <= 2,
        beside: rects.every((r) => r.left >= icon.right),
      }
    })
    expect(place, 'at ' + width).toEqual({ lines: 2, level: true, beside: true })
    await page.keyboard.press('Escape')
  }
})
test('short meetings show their time like full-term ones and name every detail', async ({ page }) => {
  await partialTerm(page)
  const short = page.getByRole('button', {
    name: 'BIOL 1710 · Lecture 083 · Friday · 9:00–9:50 AM · Jan 11 – Mar 5 · GAB 105 · Instructor 083',
  })
  const full = page.getByRole('button', {
    name: 'HIST 2610 · Lecture 001 · Monday · 9:00–9:50 AM · GAB 105 · Instructor 001',
  })
  for (const event of [short, full]) {
    const shown = await event
      .locator('.event-when > span')
      .first()
      .evaluate((time) => {
        const box = time.closest('.event-box')!.getBoundingClientRect(),
          own = time.getBoundingClientRect()
        return {
          text: time.textContent,
          hidden: !!time.closest('.visually-hidden'),
          whole: time.scrollWidth <= time.clientWidth,
          inside: own.top >= box.top && own.bottom <= box.bottom && own.width > 30,
        }
      })
    expect(shown).toEqual({ text: '9:00–9:50 AM', hidden: false, whole: true, inside: true })
  }
  // Dates either fit whole beside the time or stay out of view; they are never cut off.
  const dates = await short.locator('.event-dates').evaluate((dates) => {
    const row = dates.parentElement!.getBoundingClientRect(),
      own = dates.getBoundingClientRect()
    return own.bottom <= row.bottom ? 'beside' : own.top >= row.bottom ? 'out of view' : 'cut off'
  })
  expect(['beside', 'out of view']).toContain(dates)
  await page.setViewportSize({ width: 1920, height: 1000 })
  await expect
    .poll(() =>
      short.locator('.event-dates').evaluate((dates) => {
        const row = dates.parentElement!.getBoundingClientRect()
        return dates.getBoundingClientRect().bottom <= row.bottom
      }),
    )
    .toBe(true)
  // Every event's accessible name starts with its visible text and matches its tooltip.
  const events = await page.locator('button.event').all()
  expect(events).toHaveLength(8)
  for (const event of events)
    await expect(event).toHaveAccessibleName((await event.getAttribute('title'))!)
  await audit(page)

  // A long event in a narrow column wraps its time after the dash instead of cutting it off.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  const long = page.getByRole('button', { name: /^CHEM 1410 · Lecture 084 · Wednesday · / })
  const time = await long
    .locator('.event-when > span')
    .first()
    .evaluate((time) => {
      const box = time.closest('.event-box')!.getBoundingClientRect(),
        own = time.getBoundingClientRect()
      return {
        text: time.textContent,
        lines: Math.round(own.height / parseFloat(getComputedStyle(time).lineHeight)),
        whole: time.scrollWidth <= time.clientWidth && own.bottom <= box.bottom,
      }
    })
  expect(time).toEqual({ text: '10:40\u00a0AM–1:30\u00a0PM', lines: 2, whole: true })
})
/**
 * How each text shown in a calendar event appears: whole, out of view, or shortened by a drawn
 * ellipsis. Anything else is cut, so that it could read as a different value.
 */
const eventText = (event: Locator) =>
  event.evaluate((e) => {
    const shown: { text: string; state: 'whole' | 'hidden' | 'ellipsis' | 'cut' }[] = []
    const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent!.trim()
      const parent = node.parentElement!
      const ancestors: Element[] = []
      for (let a: Element | null = parent; a && a !== e; a = a.parentElement) ancestors.push(a)
      if (!text || ancestors.some((a) => getComputedStyle(a).clipPath !== 'none')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()].filter((r) => r.width > 0)
      if (!rects.length) continue
      const own = {
        left: Math.min(...rects.map((r) => r.left)),
        right: Math.max(...rects.map((r) => r.right)),
        top: Math.min(...rects.map((r) => r.top)),
        bottom: Math.max(...rects.map((r) => r.bottom)),
      }
      // Lines may extend a pixel or two past their box and glyphs a pixel past their advance.
      const clip = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity }
      for (const a of ancestors) {
        const style = getComputedStyle(a)
        if (style.display === 'contents' || style.overflow === 'visible') continue
        const box = a.getBoundingClientRect()
        clip.left = Math.max(clip.left, box.left - 1)
        clip.right = Math.min(clip.right, box.right + 1)
        clip.top = Math.max(clip.top, box.top - 2)
        clip.bottom = Math.min(clip.bottom, box.bottom + 2)
      }
      const style = getComputedStyle(parent)
      const ellipsis =
        style.textOverflow === 'ellipsis' &&
        !style.display.includes('flex') &&
        parent.scrollWidth > parent.clientWidth
      const state =
        own.left >= clip.right || own.top >= clip.bottom
          ? 'hidden'
          : own.left >= clip.left &&
              own.right <= clip.right &&
              own.top >= clip.top &&
              own.bottom <= clip.bottom
            ? 'whole'
            : ellipsis && own.top >= clip.top && own.bottom <= clip.bottom
              ? 'ellipsis'
              : 'cut'
      shown.push({ text, state })
    }
    return shown
  })
test('a room too long for its column ends in an ellipsis', async ({ page }) => {
  const hall = { campus: 'Denton', room: 'Environmental Education Science and Technology 130' }
  await testCatalog(page, [course('ENGL 1310', '001', [meeting(2, 600, 710, [null, null], hall)])])
  const event = page.getByRole('button', { name: /^ENGL 1310 · Lecture 001 · Tuesday · / })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    if (width < 680) await page.getByRole('button', { name: 'Week', exact: true }).click()
    await expect(event).toHaveAccessibleName(new RegExp(' · ' + hall.room + ' · '))
    expect(await eventText(event)).toContainEqual({ text: hall.room, state: 'ellipsis' })
  }
})
const thirds: Dates[] = [
  ['2027-01-11', '2027-02-12'],
  ['2027-02-15', '2027-03-26'],
  ['2027-03-29', '2027-05-07'],
]
/**
 * The dates in an event's title, in words such as "Feb 15 – Mar 26" and in numbers such as
 * "2/15–3/26", which a lane too short for the words shows.
 */
function titleDates(title: string) {
  const words = title.match(/\w{3} \d+ – \w{3} \d+/)![0]
  const month = (name: string) => 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(name) / 3 + 1
  const numbers = words
    .split(' – ')
    .map((date) => month(date.slice(0, 3)) + '/' + date.slice(4))
    .join('–')
  return [words, numbers]
}
/**
 * Sessions at one time in different parts of the term: two halves at 110 and 50 minutes, one on
 * a waitlist, and three thirds at 50 minutes with long course codes, one closed.
 */
async function lanes(page: Page) {
  const room = { campus: 'Discovery Park', room: 'NTDP B185' }
  const twice = (days: [number, number], start: number, end: number, dates: Dates) =>
    days.map((day) => meeting(day, start, end, dates, room))
  await testCatalog(page, [
    course('CSCE 1030', '081', twice([2, 4], 600, 710, firstHalf)),
    course('CSCE 2100', '082', twice([2, 4], 600, 710, secondHalf)),
    course('MATH 1710', '083', twice([1, 3], 540, 590, firstHalf)),
    course('ENGL 1310', '084', twice([1, 3], 540, 590, secondHalf), {
      component: 'Recitation',
      status: 'Waitlist',
    }),
    course('WGST 2100', '085', [meeting(5, 480, 530, thirds[0])]),
    course('MGMT 3820', '086', [meeting(5, 480, 530, thirds[1])], { status: 'Closed' }),
    course('MUMH 1600', '087', [meeting(5, 480, 530, thirds[2])], { component: 'Laboratory' }),
  ])
}
test('sessions at one time in different parts of the term show code, dates and status in lanes', async ({
  page,
}) => {
  await lanes(page)
  const events = page.locator('button.event')
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1280, 800],
    [1024, 768],
    [768, 1024],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    if (width < 680) {
      await page.reload()
      await page.getByRole('button', { name: 'Week', exact: true }).click()
    }
    await expect(events).toHaveCount(11)
    for (const event of await events.all()) {
      const title = (await event.getAttribute('title'))!
      const label = width + ' · ' + title
      const shown = await eventText(event)
      expect(
        shown.filter((t) => t.state === 'cut'),
        label,
      ).toEqual([])
      // Fifty-minute sessions too show which part of the term they meet in and their seat status.
      const expected = [title.slice(0, 9), ...(title.match(/(?<= · )(?:Closed|Waitlist)$/) ?? [])]
      const whole = shown.filter((t) => t.state === 'whole').map((t) => t.text.replace(/\s/g, ' '))
      expect(whole, label).toEqual(expect.arrayContaining(expected))
      expect(whole.filter((text) => titleDates(title).includes(text)).length, label).toBe(1)
      await expect(event).toHaveAccessibleName(title)
      expect((await event.boundingBox())!.width, label).toBeGreaterThanOrEqual(62)
    }
  }
  await audit(page)
})
test('lane course codes break only between subject and number with wider text spacing', async ({
  page,
}) => {
  await lanes(page)
  await page.setViewportSize({ width: 1024, height: 768 })
  await spaceText(page)
  const events = page.locator('button.event')
  await expect(events).toHaveCount(11)
  // The lanes make room for the wider lines, so each still shows its dates and status whole.
  await expect
    .poll(async () => {
      const missing = []
      for (const event of await events.all()) {
        const title = (await event.getAttribute('title'))!
        const shown = await eventText(event)
        const whole = shown.filter((t) => t.state === 'whole').map((t) => t.text.replace(/\s/g, ' '))
        const expected = [title.slice(0, 9), ...(title.match(/(?<= · )(?:Closed|Waitlist)$/) ?? [])]
        missing.push(
          ...expected.filter((text) => !whole.includes(text)).map((text) => title + ': ' + text),
        )
        if (!titleDates(title).some((text) => whole.includes(text))) missing.push(title + ': dates')
        missing.push(...shown.filter((t) => t.state === 'cut').map((t) => title + ' cuts ' + t.text))
      }
      return missing
    })
    .toEqual([])
  for (const event of await events.all()) {
    const title = (await event.getAttribute('title'))!
    // The line on which each character of the course code is drawn.
    const lines = await event.evaluate(
      (e, code) => {
        const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
        let node = walker.nextNode()
        while (node && node.textContent !== code) node = walker.nextNode()
        return [...code].map((_, i) => {
          const range = document.createRange()
          range.setStart(node!, i)
          range.setEnd(node!, i + 1)
          return Math.round(range.getBoundingClientRect().top)
        })
      },
      title.slice(0, 9),
    )
    expect(new Set(lines.slice(0, 4)).size, title).toBe(1)
    expect(new Set(lines.slice(5)).size, title).toBe(1)
  }
})
test('lanes too short for their dates in words show them in numbers, not taller hours', async ({
  page,
}) => {
  await lanes(page)
  const body = page.locator('.week-body')
  const hour = () => body.evaluate((b) => b.clientHeight / b.querySelectorAll('.axis span').length)
  const engl = page.getByRole('button', { name: /^ENGL 1310 Rec · .* · Mar 8 – May 7 · .* · Waitlist$/ })
  const whole = async () =>
    (await eventText(engl.first()))
      .filter((t) => t.state === 'whole')
      .map((t) => t.text.replace(/\s/g, ' '))
  // In narrow lanes, the code takes two lines. Dates in words would take two more and make every
  // hour 90 pixels or more; in numbers they take one.
  for (const [width, height, spacing] of [
    [1280, 800, false],
    [1024, 768, false],
    [390, 844, false],
    [1024, 768, true],
  ] as const) {
    await page.setViewportSize({ width, height })
    if (width < 680) {
      await page.reload()
      await page.getByRole('button', { name: 'Week', exact: true }).click()
    }
    if (spacing) await spaceText(page)
    const label = width + (spacing ? ' with wider text spacing' : '')
    await expect.poll(hour, label).toBeLessThan(spacing ? 95 : 80)
    // At 1280 the Monday lanes have room for single lines, but not narrower.
    if (width === 1280) continue
    await expect.poll(whole, label).toEqual(expect.arrayContaining(['ENGL 1310', '3/8–5/7', 'Waitlist']))
    // The names of both lanes, which the locator matches, keep the dates in words.
    await expect(engl).toHaveCount(2)
  }
  // Where lanes have room, the dates stay in words.
  await page.reload()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect.poll(whole).toContain('Mar 8 – May 7')
  await audit(page)
  // The course details give the dates in words.
  await page.setViewportSize({ width: 1024, height: 768 })
  await engl.first().click()
  await expect(page.getByRole('dialog').locator('.section-row')).toContainText('Mar 8 – May 7')
})
test('lanes of every length settle and show their code, dates and status with wider text spacing', async ({
  page,
}) => {
  const on = (days: number[], start: number, end: number, dates: Dates, room?: string) =>
    days.map((day) => meeting(day, start, end, dates, room ? { campus: 'Denton', room } : undefined))
  await testCatalog(page, [
    course('PSYC 1630', '301', on([2, 4], 570, 645, firstHalf, 'Environmental Education Science 130')),
    course('SOCI 1510', '302', on([2, 4], 570, 645, secondHalf, 'Business Leadership Building 155'), {
      status: 'Waitlist',
    }),
    course('ACCT 2010', '303', on([1, 3], 600, 650, firstHalf), { status: 'Closed' }),
    course('ECON 1110', '304', on([1, 3], 600, 650, secondHalf)),
    course('HIST 2620', '305', on([5], 780, 810, firstHalf)),
    course('PHIL 2050', '306', on([5], 780, 810, secondHalf), { status: 'Waitlist' }),
    course('BIOL 1720', '307', on([1, 3], 780, 890, firstHalf)),
    course('KINE 2050', '308', on([1, 3], 780, 890, secondHalf)),
    course('MATH 1710', '309', on([1, 3, 5], 480, 530, [null, null]), { component: 'Recitation' }),
    course('ENGL 1320', '310', on([2, 4], 840, 915, [null, null])),
  ])
  const lanes = page.locator('button.lane')
  await expect(lanes).toHaveCount(14)
  await spaceText(page)
  // Lane widths read from the drawn lanes once rounded differently on each pass at 1366 pixels,
  // so the week was measured and drawn again without end.
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [1280, 800],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(async () => {
        const missing = []
        for (const lane of await lanes.all()) {
          const title = (await lane.getAttribute('title'))!
          const shown = await eventText(lane)
          const whole = shown.filter((t) => t.state === 'whole').map((t) => t.text.replace(/\s/g, ' '))
          const full = Number(await lane.getAttribute('data-minutes')) >= 50
          const expected = [
            title.slice(0, 9),
            ...(full ? (title.match(/(?<= · )(?:Closed|Waitlist)$/) ?? []) : []),
          ]
          missing.push(
            ...expected.filter((text) => !whole.includes(text)).map((text) => title + ': ' + text),
          )
          if (full && !titleDates(title).some((text) => whole.includes(text)))
            missing.push(title + ': dates')
          missing.push(...shown.filter((t) => t.state === 'cut').map((t) => title + ' cuts ' + t.text))
        }
        return missing
      }, String(width))
      .toEqual([])
  }
  await audit(page)
})
test('lanes take the room a week has, and a week without enough marks its hidden days', async ({
  page,
}) => {
  await lanes(page)
  const area = page.getByRole('region', { name: 'Weekly schedule' })
  const frame = page.locator('.calendar-frame')
  const sideways = () => area.evaluate((a) => a.scrollWidth - a.clientWidth)
  // Where narrow lanes fit, the week never scrolls sideways, even where wide ones would not.
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height })
    await expect.poll(sideways, String(width)).toBe(0)
    await expect(frame).toHaveAttribute('data-more', '')
  }
  // Narrower, the time axis stays in view and a fade marks each side with days out of view.
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect.poll(sideways).toBeGreaterThan(0)
  await expect(frame).toHaveAttribute('data-more', 'right')
  const fades = () =>
    frame.evaluate((f) =>
      [getComputedStyle(f, '::before'), getComputedStyle(f, '::after')].map((s) => s.content),
    )
  expect(await fades()).toEqual(['none', '""'])
  await area.evaluate((a) => a.scrollTo({ left: a.scrollWidth }))
  await expect(frame).toHaveAttribute('data-more', 'left')
  expect(await fades()).toEqual(['""', 'none'])
  const [axis, region] = [(await page.locator('.axis').boundingBox())!, (await area.boundingBox())!]
  expect(axis.x).toBeCloseTo(region.x, 0)
  await expect(page.getByRole('button', { name: /^MUMH 1600 Laboratory · / })).toBeInViewport({
    ratio: 1,
  })
  await audit(page)
})
test('days that hold the same lanes draw them alike', async ({ page }) => {
  await lanes(page)
  await expect(page.locator('button.lane')).toHaveCount(11)
  // The width, style and line heights of the code, dates and status of each lane on a day.
  const drawn = () =>
    page.locator('button.lane').evaluateAll((all) => {
      const days: Record<string, string[]> = {}
      for (const lane of all) {
        const box = lane.firstElementChild!
        const parts = ['strong > span', '.event-dates', '.flag'].map((part) =>
          Math.round(box.querySelector(part)?.getBoundingClientRect().height ?? 0),
        )
        const day = lane.getAttribute('title')!.split(' · ')[2]
        days[day] = [
          ...(days[day] ?? []),
          [
            Math.round(lane.getBoundingClientRect().width),
            getComputedStyle(box).getPropertyValue('--compact'),
            ...parts,
          ].join(' '),
        ]
      }
      return days
    })
  const differences = async () => {
    const days = await drawn()
    return [
      ['Monday', 'Wednesday'],
      ['Tuesday', 'Thursday'],
    ]
      .filter(([a, b]) => days[a].join() !== days[b].join())
      .map(([a, b]) => a + ' ' + days[a].join() + ', ' + b + ' ' + days[b].join())
  }
  for (const spaced of [false, true]) {
    if (spaced) await spaceText(page)
    for (const [width, height] of [
      [1920, 1080],
      [1440, 900],
      [1366, 768],
      [1280, 800],
      [1024, 768],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height })
      await expect.poll(differences, width + (spaced ? ' with wider text spacing' : '')).toEqual([])
    }
  }
})
test('days beside crowded lanes keep course codes whole with wider text spacing', async ({ page }) => {
  const on = (days: number[], start: number, end: number, dates: Dates) =>
    days.map((day) => meeting(day, start, end, dates))
  await testCatalog(page, [
    course('WGST 2100', '501', on([1, 3, 5], 480, 530, thirds[0])),
    course('MGMT 3820', '502', on([1, 3, 5], 480, 530, thirds[1]), { status: 'Closed' }),
    course('MUMH 1600', '503', on([1, 3, 5], 480, 530, thirds[2]), { component: 'Laboratory' }),
    course('MGMT 3830', '504', on([2, 4], 540, 615, [null, null])),
  ])
  await spaceText(page)
  // The lanes take the room the week has spare, and the other days keep what their codes need.
  const ordinary = page.getByRole('button', { name: /^MGMT 3830 · / })
  await expect(ordinary).toHaveCount(2)
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [1280, 800],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height })
    for (const event of await ordinary.all())
      await expect
        .poll(() => eventText(event), String(width))
        .toContainEqual({ text: 'MGMT 3830', state: 'whole' })
  }
})
test('keyboard focus in a week scrolled sideways keeps lanes clear of the time axis', async ({
  page,
}) => {
  await lanes(page)
  await page.setViewportSize({ width: 1024, height: 768 })
  const area = page.getByRole('region', { name: 'Weekly schedule' })
  await expect.poll(() => area.evaluate((a) => a.scrollWidth - a.clientWidth)).toBeGreaterThan(0)
  const events = page.locator('button.event')
  const count = await events.count()
  // Where a focused event is drawn, and what is drawn over its left edge.
  const placement = (event: Locator) =>
    event.evaluate((e) => {
      const frame = e.closest('.calendar-frame')!
      const fade = frame.getAttribute('data-more')!.includes('left') ? 36 : 0
      const axis = frame.querySelector('.axis')!.getBoundingClientRect()
      const own = e.getBoundingClientRect()
      const top = document.elementFromPoint(own.left + 2, own.top + own.height / 2)
      return { clear: own.left >= axis.right + fade - 1, drawn: e.contains(top) }
    })
  await events.last().focus()
  await area.evaluate((a) => a.scrollTo({ left: a.scrollWidth }))
  // Moving back through every event after scrolling right brings each beside the axis and fade.
  for (let i = count - 2; i >= 0; i--) {
    await page.keyboard.press('Shift+Tab')
    await expect(events.nth(i)).toBeFocused()
    await expect
      .poll(() => placement(events.nth(i)), (await events.nth(i).getAttribute('title'))!)
      .toEqual({ clear: true, drawn: true })
  }
  // Scrolled under the axis, a focused lane and its focus ring stay below the axis.
  await area.evaluate((a) => a.scrollTo({ left: a.scrollWidth }))
  const covered = await events.first().evaluate((e) => {
    const axis = e.closest('.calendar-frame')!.querySelector('.axis')!.getBoundingClientRect()
    const own = e.getBoundingClientRect()
    const [left, right] = [Math.max(own.left, axis.left), Math.min(own.right, axis.right)]
    const top = document.elementFromPoint((left + right) / 2, own.top + own.height / 2)
    return right - left > 8 && !!top?.closest('.axis')
  })
  expect(covered).toBe(true)
  await audit(page)
})
test('a click on a lane partly under a fade opens its course details where it is', async ({ page }) => {
  await lanes(page)
  await page.setViewportSize({ width: 1024, height: 768 })
  const area = page.getByRole('region', { name: 'Weekly schedule' })
  await expect.poll(() => area.evaluate((a) => a.scrollWidth - a.clientWidth)).toBeGreaterThan(0)
  await expect(page.locator('.calendar-frame')).toHaveAttribute('data-more', 'right')
  // The lane is cut by the right edge, and the middle of its part in view is under the fade,
  // which lets clicks through.
  const target = await page.getByRole('button', { name: /^MGMT 3820 · / }).evaluate((e) => {
    const area = e.closest('.calendar-scroll')!
    const right = area.getBoundingClientRect().left + area.clientLeft + area.clientWidth
    const own = e.getBoundingClientRect()
    const [x, y] = [(own.left + right) / 2, own.top + own.height / 2]
    return {
      x,
      y,
      cut: own.left < right - 8 && own.right > right,
      faded: x > right - 36,
      hit: e.contains(document.elementFromPoint(x, y)),
    }
  })
  expect(target).toMatchObject({ cut: true, faded: true, hit: true })
  const scrolled = () => area.evaluate((a) => a.scrollLeft)
  const before = await scrolled()
  await page.mouse.click(target.x, target.y)
  await expect(page.getByRole('dialog', { name: 'MGMT 3820' })).toBeVisible()
  expect(await scrolled()).toBe(before)
})
test('keyboard focus on a phone brings each lane with its day beside the time axis', async ({
  page,
}) => {
  await lanes(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  const area = page.getByRole('region', { name: 'Weekly schedule' })
  const events = page.locator('button.event')
  await expect(events).toHaveCount(11)
  // Whether a focused event is drawn whole between the time axis and the area's right edge.
  const shown = (event: Locator) =>
    event.evaluate((e) => {
      const view = e.closest('.calendar-scroll')!.getBoundingClientRect()
      const axis = e.closest('.calendar-frame')!.querySelector('.axis')!.getBoundingClientRect()
      const own = e.getBoundingClientRect()
      return own.left >= axis.right - 1 && own.right <= view.right + 1
    })
  // Days snap into place on phones, so scrolling a few pixels to show a lane cut by either edge
  // would snap back. Each focused lane comes into view with its day instead.
  await events.first().focus()
  for (let i = 1; i < 11; i++) {
    await page.keyboard.press('Tab')
    await expect(events.nth(i)).toBeFocused()
    await expect
      .poll(() => shown(events.nth(i)), (await events.nth(i).getAttribute('title'))!)
      .toBe(true)
  }
  await area.evaluate((a) => a.scrollTo({ left: a.scrollWidth }))
  for (let i = 9; i >= 0; i--) {
    await page.keyboard.press('Shift+Tab')
    await expect(events.nth(i)).toBeFocused()
    await expect
      .poll(() => shown(events.nth(i)), (await events.nth(i).getAttribute('title'))!)
      .toBe(true)
  }
})
test('keyboard focus in a week scrolled down keeps events clear of the day headings', async ({
  page,
}) => {
  await lanes(page)
  const area = page.getByRole('region', { name: 'Weekly schedule' })
  const events = page.locator('button.event')
  // How far the sticky day headings reach over the top of a focused event.
  const covered = (event: Locator) =>
    event.evaluate((e) => {
      const head = e.closest('.week')!.querySelector('.week-head')!.getBoundingClientRect()
      return Math.max(0, head.bottom - e.getBoundingClientRect().top)
    })
  for (const [width, height] of [
    [1366, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    if (width < 680) {
      await page.reload()
      await page.getByRole('button', { name: 'Week', exact: true }).click()
    }
    await expect.poll(() => area.evaluate((a) => a.scrollHeight - a.clientHeight)).toBeGreaterThan(0)
    const count = await events.count()
    await events.last().focus()
    // Moving back to each event from the bottom of the week scrolls it in below the headings.
    for (let i = count - 2; i >= 0; i--) {
      await area.evaluate((a) => a.scrollTo({ top: a.scrollHeight }))
      await page.keyboard.press('Shift+Tab')
      await expect(events.nth(i)).toBeFocused()
      const name = width + ' ' + (await events.nth(i).getAttribute('title'))
      await expect.poll(() => covered(events.nth(i)), name).toBeLessThan(1)
    }
  }
})
test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test('a tap on an event cut by the edge of the week opens its course details where it is', async ({
    page,
  }) => {
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    const area = page.getByRole('region', { name: 'Weekly schedule' })
    await expect(page.locator('button.event').first()).toBeVisible()
    await expect.poll(() => area.evaluate((a) => a.scrollWidth - a.clientWidth)).toBeGreaterThan(0)
    // The middle of the part in view of the first event that the right edge of the week cuts.
    const target = await area.evaluate((a) => {
      const right = a.getBoundingClientRect().left + a.clientLeft + a.clientWidth
      const event = [...a.querySelectorAll('button.event')].find((e) => {
        const own = e.getBoundingClientRect()
        return own.left < right - 8 && own.right > right
      })!
      const own = event.getBoundingClientRect()
      const [x, y] = [(own.left + right) / 2, own.top + own.height / 2]
      const hit = event.contains(document.elementFromPoint(x, y))
      return { x, y, hit, code: event.getAttribute('title')!.match(/^\S+ \S+/)![0] }
    })
    expect(target.hit).toBe(true)
    const scrolled = () => area.evaluate((a) => a.scrollLeft)
    const before = await scrolled()
    await page.touchscreen.tap(target.x, target.y)
    await expect(page.getByRole('dialog', { name: target.code })).toBeVisible()
    expect(await scrolled()).toBe(before)
  })
})
test('only lanes too narrow for the full style use the compact one', async ({ page }) => {
  await partialTerm(page)
  const style = (code: string) =>
    page
      .getByRole('button', { name: new RegExp('^' + code + ' · ') })
      .first()
      .evaluate((e) => ({
        code: getComputedStyle(e.querySelector('strong > span')!).fontSize,
        text: getComputedStyle(e.querySelector('.event-when > span')!).fontSize,
        icon: getComputedStyle(e.querySelector('.event-room svg')!).display !== 'none',
      }))
  // A lane as wide as an ordinary event at 1920 pixels uses the same type and icons.
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect.poll(() => style('MATH 1100')).toEqual(await style('CHEM 1410'))
  expect(await style('MATH 1100')).toEqual({ code: '13px', text: '11.5px', icon: true })
  await audit(page)
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect.poll(() => style('MATH 1100')).toEqual({ code: '11.5px', text: '10px', icon: false })
})
test('a short pair of lanes shows each code without making every hour taller', async ({ page }) => {
  await testCatalog(page, [
    course('CSCE 1030', '201', [meeting(1, 600, 630, firstHalf)], { status: 'Closed' }),
    course('CSCE 2100', '202', [meeting(1, 600, 630, secondHalf)]),
    course('MATH 1710', '203', [meeting(2, 540, 615, [null, null]), meeting(4, 540, 615, [null, null])]),
  ])
  const area = page.getByRole('region', { name: 'Weekly schedule' })
  const short = page.getByRole('button', { name: /^CSCE (1030|2100) · / })
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height })
    // The hours keep the height the window gives them, so the week does not scroll.
    await expect.poll(() => area.evaluate((a) => a.scrollHeight - a.clientHeight)).toBe(0)
    for (const lane of await short.all()) {
      const title = (await lane.getAttribute('title'))!
      expect(await eventText(lane), title).toContainEqual({ text: title.slice(0, 9), state: 'whole' })
      expect((await eventText(lane)).filter((t) => t.state === 'cut')).toEqual([])
      await expect(lane).toHaveAccessibleName(title)
    }
  }
  await audit(page)
  await expect(short.first()).toHaveAttribute('title', /· Jan 11 – Mar 5 · .* · Closed$/)
  // The course details give the section's dates and seats.
  await short.first().click()
  await expect(page.getByRole('dialog').locator('.section-row')).toContainText('Jan 11 – Mar 5')
  await expect(page.getByRole('dialog').locator('.section-row')).toContainText('Closed')
})
test('comparisons, registration lists and exports carry part-of-term dates', async ({ page }) => {
  await partialTerm(page)
  // A second schedule gives something to compare.
  const generate = '**/api/v1/schedules/generate'
  await page.route(generate, async (route) => {
    const { courses } = route.request().postDataJSON() as { courses: string[] }
    const numbers = ['081', '082', '001', '083', '084']
    const plan = {
      classes: Object.fromEntries(courses.map((code, i) => [code, ['5' + numbers[i]]])),
      breakdown: { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 },
      ...{ days: 4, gapMinutes: 0, transfers: 0, longestDay: 150, outsideMinutes: 0 },
    }
    const plans = [0, 1].map((penalty) => ({ ...plan, penalty }))
    await route.fulfill({ json: { plans, reasons: [], truncated: false } })
  })
  await page.reload()
  const dialog = page.getByRole('dialog')
  const line = (code: string) => dialog.locator('.compare-line', { hasText: code })
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(line('MATH 1100')).toContainText(
    'Lecture 081 · Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5',
  )
  await expect(line('HIST 2610')).not.toContainText(/Jan|May/)
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(line('ENGL 1310')).toContainText(/Lecture 082.* · Mar 8 – May 7/)
  await expect(line('HIST 2610')).not.toContainText(/Jan|May/)
  const saved = async (name: string) => {
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name }).click()
    return readFile((await (await download).path())!, 'utf8')
  }
  const calendar = await saved('Download calendar')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270112T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TU')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270309T103000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=9;BYDAY=TU')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270111T090000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=17;BYDAY=MO')
  expect((await saved('Download list')).split('\n')).toContain(
    'MATH 1100 · 3 credits · Lecture 081 · #5081 · Tue / Thu · 10:00–11:50 AM · Jan 11 – Mar 5',
  )
})
test('a first-half session still conflicts with a weekly class and explains averaged figures', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Start my own' }).click()
  const search = page.getByLabel('Find courses')
  const dialog = page.getByRole('dialog')
  const pin = async (code: string, title: string, number: string) => {
    await search.fill(code)
    await courseRow(page, code, title).click()
    await dialog.getByRole('button', { name: 'Pin section ' + number }).click()
    await page.keyboard.press('Escape')
  }
  const note =
    'Some classes run only part of the term, so days, gaps and campus changes are weekly averages.'
  // The first option is the online section 002, but the comparison also lists the half-term sections.
  await search.fill('PSYC 1630')
  await page.getByRole('button', { name: 'Add PSYC 1630' }).click()
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(dialog.locator('.compare-line')).toContainText('002')
  await expect(dialog.locator('tbody tr')).toHaveCount(4)
  await expect(dialog.getByText(note)).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // Demo PSYC 1630 801 meets Monday and Wednesday 1:00–3:40 PM from July 7 to August 29.
  await pin('PSYC 1630', 'General Psychology', '801')
  await expect(
    page.getByRole('button', {
      name: /^PSYC 1630 · Lecture 801 · Monday · 1:00–3:40 PM · Jul 7 – Aug 29/,
    }),
  ).toBeVisible()
  await expect(page.locator('.schedule-head p')).toHaveText('1 course · 3 credits · 2 class days')
  const summary = page.locator('.option-bar .summary')
  await expect(summary).toContainText('(weekly average)')
  // Only one schedule has this section, so there is nothing to compare.
  await expect(page.locator('.arrows')).toContainText('Schedule 1 of 1')
  await expect(page.getByRole('button', { name: 'Compare schedules' })).toHaveCount(0)

  // HIST 2610 002 meets Monday and Wednesday 2:00–3:20 PM all term, so it overlaps the first half.
  await pin('HIST 2610', 'United States History to 1865', '002')
  await expect(page.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(page.getByText('HIST 2610 and PSYC 1630 overlap in every combination.')).toBeVisible()

  // Section 001 meets all term, so the plan's figures are weekly.
  await pin('PSYC 1630', 'General Psychology', '001')
  await expect(page.locator('.arrows')).toContainText('Schedule 1')
  await expect(summary).toContainText('No gaps')
  await expect(summary).not.toContainText('weekly average')
})
test('a variable-credit course shows its range and turns the plan total into one', async ({ page }) => {
  const summary = page.locator('.schedule-head p')
  await keepExample(page)
  await expect(summary).toHaveText(/^4 courses · 13 credits · \d class days$/)
  await page.getByLabel('Find courses').fill('PHYS 1710')
  await expect(page.locator('.course-row', { hasText: 'PHYS 1710' })).toContainText('3–4 credits')
  const row = courseRow(page, 'PHYS 1710', 'Mechanics')
  await expect(row).toHaveAccessibleName(/^PHYS 1710 Mechanics 3–4 credits · 2 open sections /)
  await row.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('.drawer-title p').first()).toHaveText('3–4 credits')
  await dialog.getByRole('button', { name: 'Add to schedule' }).click()
  await page.keyboard.press('Escape')
  await expect(summary).toHaveText(/^5 courses · 16–17 credits · \d class days$/)
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.locator('.compare-line', { hasText: 'PHYS 1710' })).toContainText(
    'PHYS 1710 · 3–4 credits · Lecture 00',
  )
})
test('saved listings with unconfirmed instruction modes never show the raw value', async ({ page }) => {
  // Synthetic sections in the shape of saved myUNT listings: generic "Section" components whose
  // room did not confirm how the class is taught.
  const term = {
    id: 'test-2027',
    label: 'Spring 2027',
    starts: '2027-01-11',
    ends: '2027-05-07',
    source: 'Test catalog',
    kind: 'official',
    collected: '2026-12-19',
  }
  const section = (
    classNumber: string,
    mode: string,
    timing: string,
    meetings: { day: number; start: number; end: number }[] = [],
  ) => ({
    classNumber,
    number: classNumber.slice(-3),
    component: 'Section',
    mode,
    status: 'Open',
    seats: 5,
    capacity: 30,
    timing,
    instructors: [{ id: 'test:' + classNumber, name: 'Instructor ' + classNumber }],
    meetings: meetings.map((m) => ({ ...m, campus: null, room: null, starts: null, ends: null })),
  })
  const course = (code: string, sections: ReturnType<typeof section>[]) => ({
    code,
    title: 'Test listing',
    credits: 3,
    description: '',
    prerequisites: '',
    corequisites: '',
    sections,
    options: sections.map((s) => [s.classNumber]),
    matches: [],
  })
  const courses = [
    {
      ...course('CSCE 1030', [
        section('7001', 'Unconfirmed', 'scheduled', [{ day: 1, start: 540, end: 640 }]),
        section('7002', 'Unconfirmed', 'async'),
        section('7003', 'Online', 'async'),
      ]),
      options: [
        ['7001', '7002'],
        ['7001', '7003'],
      ],
    },
    course('ENGL 1310', [section('7010', 'Unconfirmed', 'async')]),
  ]
  const plan = {
    classes: { 'CSCE 1030': ['7001', '7002'], 'ENGL 1310': ['7010'] },
    penalty: 0,
    breakdown: { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 },
    days: 1,
    gapMinutes: 0,
    transfers: 0,
    longestDay: 100,
    outsideMinutes: 0,
  }
  await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [term] }))
  await page.route('**/api/v1/courses?*', (route) =>
    route.fulfill({ json: { items: courses, hasMore: false } }),
  )
  await page.route('**/api/v1/courses/batch?*', (route) => route.fulfill({ json: courses }))
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({ json: { records: [], coverage: [] } }),
  )
  await page.route('**/api/v1/schedules/generate', (route) =>
    route.fulfill({ json: { plans: [plan], reasons: [], truncated: false } }),
  )
  await page.evaluate(() =>
    localStorage.setItem(
      'planner:v1:test-2027',
      JSON.stringify({
        codes: ['CSCE 1030', 'ENGL 1310'],
        option: 0,
        example: false,
        prefs: { pinned: [], excluded: [], blocked: [], preferredInstructors: [] },
      }),
    ),
  )
  await page.reload()

  // A generic "Section" gets no abbreviation, and an unconfirmed mode is not shown as a place.
  const event = page.locator('button.event')
  await expect(event).toHaveCount(1)
  await expect(event).toHaveAccessibleName(
    'CSCE 1030 · Section 001 · Monday · 9:00–10:40 AM · Instructor 7001',
  )
  await expect(event).toHaveAttribute(
    'title',
    'CSCE 1030 · Section 001 · Monday · 9:00–10:40 AM · Instructor 7001',
  )
  await expect(event.locator('strong')).toHaveText('CSCE 1030')
  await expect(event).not.toContainText('Unconfirmed')
  await audit(page)

  await page.getByRole('button', { name: 'List', exact: true }).click()
  const row = (code: string) => page.locator('.agenda-row', { hasText: code })
  const lecture = row('CSCE 1030').first()
  await expect(lecture).toContainText('Mon · 9:00–10:40 AM')
  await expect(lecture).toContainText('Location to be announced')
  await expect(row('ENGL 1310')).toContainText('No set times')
  await expect(row('ENGL 1310')).toContainText('Instruction mode unknown')
  await expect(page.locator('.agenda')).not.toContainText('Unconfirmed')

  await lecture.click()
  const dialog = page.getByRole('dialog')
  const details = (id: string) => dialog.locator('.section-row', { hasText: '#' + id })
  const fact = (id: string) => details(id).locator('.fact').first()
  await expect(fact('7001')).toHaveText('Location to be announced')
  await expect(fact('7002')).toHaveText('Instruction mode unknown')
  await expect(fact('7003')).toHaveText('Online')
  await expect(dialog.locator('.dialog-body')).not.toContainText('Unconfirmed')
  // Sections without a name of their kind are named together.
  await expect(details('7001')).toContainText('Goes with sections 002 and 003')
  await expect(details('7002')).toContainText('Goes with section 001')
  await audit(page)
})
test('offers grade history recorded under an identical instructor name', async ({ page }) => {
  // Synthetic instructors and grade records; the labels follow the grade import's format.
  const record = (period: string, instructor: string, counts: Record<string, number>) => ({
    period,
    instructor,
    source: 'Test fixture grades',
    url: 'https://example.com/grades',
    convention: 'letter',
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  const history = [
    record('2018 Fall', 'Avery Reed', { A: 6, B: 4 }),
    record('2018 Fall', 'Jordan Silva; Mina Chen', { A: 2, B: 2, C: 1 }),
    record('2018 Spring', 'Avery Reed', { A: 1, B: 1, C: 3 }),
    record('2018 Spring', 'Kai Nguyen', { A: 5, F: 5 }),
    // Grade files unify the case of a name only within themselves.
    record('2018 Spring', 'Mina McDonald', { B: 4 }),
    record('2017 Fall', 'Mina Mcdonald', { A: 2, B: 1 }),
  ]
  await page.route('**/api/v1/grades?*', (route) =>
    route.fulfill({ json: { records: history, coverage: [] } }),
  )

  const dialog = page.getByRole('dialog')
  const term = {
    id: 'test-2027',
    label: 'Spring 2027',
    starts: '2027-01-11',
    ends: '2027-05-07',
    source: 'Test catalog',
    kind: 'official',
    collected: '2026-12-19',
  }
  const section = (number: string, day: number, names: string[]) => ({
    classNumber: '6' + number,
    number,
    component: 'Lecture',
    mode: 'In person',
    status: 'Open',
    seats: 5,
    capacity: 30,
    timing: 'scheduled',
    instructors: names.map((name, i) => ({ id: number + '-' + i, name })),
    meetings: [
      { day, start: 540, end: 590, campus: 'Denton', room: 'GAB 105', starts: null, ends: null },
    ],
  })
  const sections = [
    section('001', 1, ['Avery Reed']),
    section('002', 2, ['kai  NGUYEN']),
    section('003', 3, ['Jordan Silva']),
    section('004', 4, ['Avery R. Reed']),
    section('005', 5, ['Mina McDonald']),
  ]
  const course = {
    code: 'CSCE 1030',
    title: 'Test course',
    credits: 3,
    description: '',
    prerequisites: '',
    corequisites: '',
    sections,
    options: sections.map((s) => [s.classNumber]),
    matches: [],
  }
  await page.route('**/api/v1/terms', (route) => route.fulfill({ json: [term] }))
  await page.route('**/api/v1/courses?*', (route) =>
    route.fulfill({ json: { items: [course], hasMore: false } }),
  )
  await page.reload()
  await expect(courseRow(page, 'CSCE 1030', 'Test course')).toBeVisible()
  const stored = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))
  const before = await stored()
  await courseRow(page, 'CSCE 1030', 'Test course').click()
  const row = (number: string) => dialog.locator('.section-row', { hasText: '#6' + number })
  const link = (number: string) => row(number).getByRole('button', { name: /^Grades by semester/ })
  await expect(link('001')).toHaveAccessibleName('Grades by semester for Avery Reed')
  await expect(link('002')).toHaveAccessibleName('Grades by semester for kai NGUYEN')
  // Part of a team-taught label, or a similar spelling, is not the same name.
  await expect(link('003')).toHaveCount(0)
  await expect(link('004')).toHaveCount(0)
  // The name is plain text, and the link beside it says which site has the reviews.
  const search = row('001').getByRole('link')
  await expect(search).toHaveText('Reviews')
  await expect(search).toHaveAccessibleName('Reviews of Avery Reed on Rate My Professors')
  await expect(search).toHaveAttribute(
    'href',
    'https://www.ratemyprofessors.com/search/professors?q=Avery%20Reed%20University%20of%20North%20Texas',
  )
  await expect(row('001').locator('.instructor')).toHaveText(/^Avery Reed/)
  await audit(page)
  // At the narrowest width the instructors icon stays on the line of the first name it labels.
  await page.setViewportSize({ width: 320, height: 844 })
  for (const number of ['001', '002', '005']) {
    const facts = row(number).locator('.fact').nth(1)
    const icon = (await facts.locator(':scope > svg').boundingBox())!
    const name = (await facts.locator('.instructor > span').first().boundingBox())!
    const middle = icon.y + icon.height / 2
    expect([middle > name.y, middle < name.y + name.height]).toEqual([true, true])
  }
  await page.setViewportSize({ width: 1366, height: 844 })

  const semester = dialog.getByLabel('Semester')
  const instructor = dialog.getByLabel('Instructor')
  const heading = (n: number) => dialog.getByRole('heading', { name: n + ' students · ' })
  await link('001').click()
  await expect(dialog.getByRole('button', { name: 'Grade history', pressed: true })).toBeVisible()
  // The link leaves the page, so focus moves to what is now shown.
  await expect(heading(10)).toBeFocused()
  await expect(dialog.getByRole('note')).toHaveCount(0)
  await expect(instructor).toHaveValue('Avery Reed')
  await expect(semester).toHaveValue('2018 Fall')
  await expect(semester.locator('option')).toHaveText([
    'All semesters',
    'Fall 2018',
    'Spring 2018',
    'Fall 2017',
  ])
  await expect(heading(10)).toBeVisible()
  await expect(instructor.locator('option')).toHaveText([
    'All instructors',
    'Avery Reed',
    'Jordan Silva & Mina Chen (team-taught)',
  ])
  await audit(page)
  await semester.selectOption('2018 Spring')
  await expect(instructor).toHaveValue('Avery Reed')
  await expect(heading(5)).toBeVisible()
  await semester.selectOption('All semesters')
  await expect(instructor).toHaveValue('Avery Reed')
  await expect(heading(15)).toBeVisible()

  await dialog.getByRole('button', { name: 'Sections' }).click()
  await link('002').focus()
  await page.keyboard.press('Enter')
  // Records that spell the name in another way say so first.
  await expect(dialog.getByRole('note')).toHaveText('Also recorded as “Kai Nguyen”.')
  await expect(dialog.getByRole('note')).toBeFocused()
  await expect(semester).toHaveValue('2018 Spring')
  await expect(instructor).toHaveValue('Kai Nguyen')
  await expect(heading(10)).toBeVisible()
  await semester.selectOption('2018 Fall')
  await expect(instructor).toHaveValue('')
  await expect(dialog.getByRole('note')).toHaveCount(0)

  // Each spelling of the name is offered, and the instructor choice follows it between semesters.
  await dialog.getByRole('button', { name: 'Sections' }).click()
  await expect(link('005')).toHaveAccessibleName('Grades by semester for Mina McDonald')
  await link('005').click()
  await expect(dialog.getByRole('note')).toHaveText('Also recorded as “Mina Mcdonald”.')
  await expect(semester).toHaveValue('2018 Spring')
  await expect(instructor).toHaveValue('Mina McDonald')
  await expect(heading(4)).toBeVisible()
  await semester.selectOption('2017 Fall')
  await expect(instructor).toHaveValue('Mina Mcdonald')
  await expect(heading(3)).toBeVisible()
  await expect(dialog.getByRole('note')).toBeVisible()
  await semester.selectOption('2018 Fall')
  await expect(instructor).toHaveValue('')
  await expect(dialog.getByRole('note')).toHaveCount(0)

  await dialog.getByRole('button', { name: 'Sections' }).click()
  const tab = dialog.getByRole('button', { name: 'Grade history', exact: true })
  await tab.click()
  await expect(tab).toBeFocused()
  await expect(instructor).toHaveValue('')
  await expect(dialog.getByRole('note')).toHaveCount(0)
  await expect(heading(15)).toBeVisible()
  expect(await stored()).toBe(before)
})
