import { expect, test } from '@playwright/test'
import { launch, workerOf } from './extension-tools'
import { history, serveGrades, stored } from './saved-courses'

test('a class of fifty minutes shows its time and its status when it is full', async () => {
  const { context, page } = await launch()
  await serveGrades(context)
  const [section] = history.course.sections
  const meetings = section.meetings.map((m) => ({ ...m, end: m.start + 50 }))
  const full = { ...section, status: 'Waitlist' as const, seats: null, capacity: null, meetings }
  const entries = {
    ...stored({ ...history, course: { ...history.course, sections: [full] } }),
    'planner:v1:public-2027-Spring': {
      codes: ['HIST 2610'],
      option: 0,
      prefs: { pinned: [], excluded: [], blocked: [], preferredInstructors: [], openOnly: false },
    },
  }
  const worker = await workerOf(context)
  await worker.evaluate((entries) => chrome.storage.local.set(entries), entries)
  for (const width of [1366, 1024, 700]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(new URL('index.html', worker.url()).href)
    const event = page.locator('.event').first()
    await expect(event).toHaveAccessibleName(/ · Waitlist$/)
    await expect(event.locator('.flag svg')).toBeInViewport({ ratio: 1 })
    // A narrow column has room for the sign alone.
    const word = expect(event.locator('.flag span'))
    await (width > 1300 ? word.toBeInViewport({ ratio: 1 }) : word.not.toBeInViewport())
    const room = await event.locator('.event-box').evaluate((box) => {
      const bottom = (e: Element) => e.getBoundingClientRect().bottom
      return bottom(box) - bottom(box.querySelector('.event-when')!)
    })
    expect(room, width + ' px').toBeGreaterThanOrEqual(0)
  }
  await context.close()
})
