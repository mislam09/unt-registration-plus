import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Weekly schedule' })).toBeVisible()
})
test('search, inspect, pin, save, compare and persist a new plan', async ({ page }) => {
  await page.getByRole('button', { name: 'Start empty' }).click()
  await expect(page.getByText('Build your week')).toBeVisible()
  const search = page.getByLabel('Find courses')
  await search.fill('csce1030')
  await page.getByRole('button', { name: /Inspect CSCE 1030/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/Linked with Lab/).first()).toBeVisible()
  await dialog.getByRole('button', { name: 'Pin section 001' }).click()
  await dialog.getByText('Grade history').click()
  await expect(dialog.getByText(/recorded outcomes|No verified historical/)).toBeVisible()
  await page.keyboard.press('Escape')
  await search.fill('MATH 1710')
  await page.getByRole('button', { name: 'Save MATH 1710' }).click()
  await expect(page.getByText('2 courses', { exact: false })).toBeVisible()
  await expect(page.locator('.event').first()).toBeVisible()
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await dialog.getByRole('button', { name: 'Option 2', exact: true }).click()
  await dialog.getByRole('button', { name: 'Use option 2' }).click()
  await expect(page.locator('.arrows')).toContainText('Option 2')
  await page.reload()
  await expect(page.locator('.arrows')).toContainText('Option 2')
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByText('#11001')).toBeVisible()
  await expect(dialog.getByText(/fictional/)).toBeVisible()
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Calendar' }).click()
  expect((await download).suggestedFilename()).toBe('schedule.ics')
})
test('filters, empty results and recoverable failures', async ({ page }) => {
  await page.getByRole('button', { name: 'Filters' }).click()
  await page.getByLabel('Subject').fill('BIOL')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.locator('.course-row')).toHaveCount(1)
  await page.getByLabel('Find courses').fill('not a subject')
  await expect(page.getByText('No courses found')).toBeVisible()
  await page.route('**/api/v1/courses?*', (route) => route.fulfill({ status: 503, body: '' }))
  await page.getByText('Reset search').click()
  await expect(page.getByRole('alert')).toContainText('unavailable')
  await page.unroute('**/api/v1/courses?*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.course-row')).toHaveCount(12)
})
test('blocked time disqualifies the pinned sample lecture', async ({ page }) => {
  await page.getByRole('button', { name: 'Preferences' }).click()
  await page.getByLabel('Block start').fill('09:00')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Apply preferences' }).click()
  await expect(page.getByText('No compatible schedule')).toBeVisible()
  await expect(page.getByText(/CSCE 1030 has no eligible option/)).toBeVisible()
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
  const audit = async () => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    expect(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
  }
  await audit()
  const button = page.getByRole('button', { name: /Inspect CSCE 1030/ })
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await audit()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
})
test('narrow screens support both panels without document overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.locator('.agenda-row')).toHaveCount(6)
  await page.getByRole('button', { name: 'Courses (4)' }).click()
  await expect(page.getByLabel('Find courses')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
test('keeps the current schedule visible while new options load', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/api/v1/schedules/generate', async (route) => {
    await held
    await route.continue()
  })
  await page.getByRole('button', { name: /Inspect HIST 2610/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Pin section 001' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByText('Updating…')).toBeVisible()
  await expect(page.locator('.plan-view.updating .event')).toHaveCount(11)
  await expect(page.getByText('Generating schedules')).toHaveCount(0)
  release()
  await expect(page.getByText('Updating…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /HIST 2610 · Lecture 001 · Tuesday/ })).toBeVisible()
})
test('drops saved courses and sections the catalog no longer lists', async ({ page }) => {
  await page.evaluate(() => {
    const key = 'planner:v1:demo-2027'
    const ws = JSON.parse(localStorage.getItem(key)!)
    ws.codes.push('ZZZZ 9999')
    ws.prefs.pinned.push('99999')
    localStorage.setItem(key, JSON.stringify(ws))
  })
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: 'Removed ZZZZ 9999' })).toContainText(
    'Cleared pinned or excluded sections',
  )
  await expect(page.locator('.event')).toHaveCount(11)
  await expect(page.getByRole('button', { name: 'Saved 4' })).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss notice' }).click()
  await expect(page.locator('.notice')).toHaveCount(0)
})
test('flags closed sections wherever a schedule lists them', async ({ page }) => {
  await page.evaluate(() => {
    const key = 'planner:v1:demo-2027'
    const ws = JSON.parse(localStorage.getItem(key)!)
    ws.prefs.openOnly = false
    ws.prefs.pinned = ['11103']
    ws.sample = false
    localStorage.setItem(key, JSON.stringify(ws))
  })
  await page.reload()
  const lab = page.getByRole('button', { name: /CSCE 1030 · Lab 303 .* Closed$/ })
  await expect(lab).toBeVisible()
  await expect(lab.locator('.flag')).toHaveText('Closed')
  await page.getByRole('button', { name: 'Registration list' }).click()
  await expect(page.getByRole('dialog').locator('.compare-line', { hasText: 'Lab 303' })).toContainText(
    'Closed',
  )
})
test('planner tabs for the same term stay in step', async ({ page, context }) => {
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('button', { name: 'Saved 4' })).toBeVisible()
  await page.getByRole('button', { name: 'Save BIOL 1710' }).click()
  await expect(page.getByRole('button', { name: 'Saved 5' })).toBeVisible()
  await expect(other.getByRole('button', { name: 'Saved 5' })).toBeVisible()
  await expect(other.getByRole('button', { name: 'Remove BIOL 1710' })).toBeVisible()
})
test('the saved panel reports loading and failures instead of an empty list', async ({ page }) => {
  await page.route('**/api/v1/courses/batch?*', (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await page.getByRole('button', { name: /^Saved/ }).click()
  await expect(page.locator('.discovery').getByRole('alert')).toContainText('unavailable')
  await expect(page.getByText('No saved courses')).toHaveCount(0)
  await page.unroute('**/api/v1/courses/batch?*')
  await page.locator('.discovery').getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.discovery .course-row')).toHaveCount(4)
})
test('schedule generation failures can be retried or cleared', async ({ page }) => {
  await page.route('**/api/v1/schedules/generate', (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await expect(page.locator('.plan-view').or(page.locator('.empty')).getByRole('alert')).toContainText(
    'The planner service is unavailable.',
  )
  await page.unroute('**/api/v1/schedules/generate')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.event')).toHaveCount(11)

  await page.route('**/api/v1/schedules/generate', (route) =>
    route.fulfill({
      status: 422,
      contentType: 'application/problem+json',
      body: JSON.stringify({ status: 422, detail: 'HIST 2610 is not offered in Spring 2027 (demo).' }),
    }),
  )
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('HIST 2610 is not offered in Spring 2027 (demo).')
  await page.getByRole('button', { name: 'Clear saved selections' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Clear this term' }).click()
  await expect(page.getByRole('heading', { name: 'Build your week' })).toBeVisible()
})
test('a failed term list at startup can be retried', async ({ page }) => {
  await page.route('**/api/v1/terms', (route) => route.fulfill({ status: 503, body: '' }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('The planner service is unavailable.')
  await page.unroute('**/api/v1/terms')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Weekly schedule' })).toBeVisible()
  await expect(page.locator('.event')).toHaveCount(11)
})
test('the chosen comparison option is the schedule shown', async ({ page }) => {
  await expect(page.locator('.event')).toHaveCount(11)
  const dialog = page.getByRole('dialog')
  const sections = () => dialog.locator('.compare-line').allInnerTexts()
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  await expect(dialog.getByRole('heading', { name: 'Option 1 · Section numbers' })).toBeVisible()
  const first = await sections()
  await dialog.getByRole('button', { name: 'Option 2', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Option 2 · Section numbers' })).toBeVisible()
  const second = await sections()
  expect(second).not.toEqual(first)
  const row = dialog.locator('tr.chosen td')
  const [gaps, transfers, penalty] = await Promise.all([
    row.nth(2).innerText(),
    row.nth(4).innerText(),
    row.nth(5).innerText(),
  ])
  await expect(dialog.locator('.ranking')).toContainText(penalty + ' penalty points')
  await dialog.getByRole('button', { name: 'Use option 2' }).click()
  const summary = page.locator('.summary')
  await expect(summary).toContainText(gaps + ' in gaps')
  await expect(summary).toContainText(transfers + ' campus')

  const agenda = async () => {
    await page.getByRole('button', { name: 'List', exact: true }).click()
    const rows = (await page.locator('.agenda-row > span:first-child > strong').allInnerTexts()).map(
      (t) => t.replace(/\s+/g, ' ').trim(),
    )
    await page.getByRole('button', { name: 'Week', exact: true }).click()
    return rows
  }
  // "CSCE 1030 Lecture 002 + Lab 102" → ["CSCE 1030 · 002", "CSCE 1030 · 102"]
  const expected = second
    .flatMap((line) => {
      const [code, rest] = [line.slice(0, line.indexOf('\n')), line.slice(line.indexOf('\n') + 1)]
      return rest.split(' + ').map((part) => code.trim() + ' · ' + part.trim().split(/\s+/)[1])
    })
    .sort()
  expect((await agenda()).sort()).toEqual(expected)
  await page.reload()
  await expect(page.locator('.arrows')).toContainText('Option 2')
  expect((await agenda()).sort()).toEqual(expected)
  await page.getByRole('button', { name: 'Compare schedules' }).click()
  expect(await sections()).toEqual(second)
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
      json: [
        record('Instructor A', { A: 30, B: 10, C: 5, D: 3, F: 2 }),
        record('Instructor B', { A: 10, B: 20, C: 10, W: 10 }),
      ],
    }),
  )
  await page.getByRole('button', { name: /Inspect CSCE 1030/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Grade history' }).click()
  await expect(dialog.getByRole('heading', { name: '100 recorded outcomes' })).toBeVisible()
  const bar = (grade: string) =>
    dialog.locator('.bar').filter({ has: page.locator('b', { hasText: grade }) })
  await expect(bar('A')).toContainText('40.0%')
  await expect(bar('W')).toContainText('10.0%')
  await expect(dialog.getByRole('link', { name: 'Test fixture grades' })).toHaveAttribute(
    'href',
    'https://example.com/grades',
  )
  await dialog.getByLabel('Historical instructor').selectOption('Instructor A')
  await expect(dialog.getByRole('heading', { name: '50 recorded outcomes' })).toBeVisible()
  await expect(bar('A')).toContainText('60.0%')
  await expect(bar('F')).toContainText('4.0%')
  await expect(bar('W')).toHaveCount(0)
})
test('closing the drawer after pinning from the calendar keeps keyboard focus', async ({ page }) => {
  const event = page.getByRole('button', { name: /^HIST 2610 · Lecture/ }).first()
  const before = await event.getAttribute('aria-label')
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
      label: el?.getAttribute('aria-label'),
    }
  })
  expect(focused.body).toBe(false)
  expect(
    focused.course === 'HIST 2610' ||
      focused.id === 'schedule-title' ||
      !!focused.label?.startsWith('HIST 2610 · Lecture ' + other),
  ).toBe(true)
})
