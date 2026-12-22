import { chromium, expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { noticeKey, noticeVersion } from '../shared/consent'
import type { Capture } from '../shared/public'
import { extensionArgs } from './launch'

/** What the planner's dialogs say about courses saved with the extension in `dist/extension`. */

/** A made-up course in the form the extension saves: a lecture on one day and a lab on the next. */
function listing(code: string, first: number, day: number, collected: string): Capture {
  const sections = ['Lecture', 'Lab'].map((component, i) => ({
    classNumber: String(first + i),
    number: '00' + (i + 1),
    component,
    mode: 'In person',
    status: 'Open' as const,
    seats: 5,
    capacity: 30,
    timing: 'scheduled' as const,
    instructors: [{ id: first + '-' + i, name: 'Sample Instructor' }],
    meetings: [
      {
        day: day + i,
        start: 600,
        end: 650,
        campus: 'Denton',
        room: 'GAB 105',
        starts: '2027-01-11',
        ends: '2027-05-07',
      },
    ],
  }))
  return {
    term: '2027 Spring',
    collected,
    course: {
      code,
      title: 'Sample course',
      credits: 3,
      description: '',
      prerequisites: '',
      corequisites: '',
      sections,
      options: [sections.map((s) => s.classNumber)],
      matches: [],
    },
  }
}

test('each course saved from myUNT keeps the day the student saved it', async () => {
  const extension = resolve('dist/extension')
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    timezoneId: 'America/Chicago',
    viewport: { width: 1366, height: 844 },
    args: extensionArgs(extension),
  })
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    // The second was saved on December 21 at 7:30 PM in Texas, which is December 22 in UTC.
    const saved = [
      listing('CSCE 1030', 90001, 1, '2026-10-01T15:00:00.000Z'),
      listing('MATH 1710', 90101, 3, '2026-12-22T01:30:00.000Z'),
    ]
    await worker.evaluate((values) => chrome.storage.local.set(values), {
      [noticeKey]: { version: noticeVersion },
      ...Object.fromEntries(saved.map((c) => ['listing:public-2027-Spring:' + c.course.code, c])),
    })
    const page = await context.newPage()
    for (const { course } of saved) {
      const query = '?term=public-2027-Spring&add=' + encodeURIComponent(course.code)
      await page.goto(new URL('index.html' + query, worker.url()).href)
      await expect(page.locator('.event', { hasText: course.code })).toHaveCount(2)
    }
    const dialog = page.getByRole('dialog')
    await page.getByRole('button', { name: 'Registration list' }).click()
    await expect(dialog.locator('.dialog-body > p').first()).toHaveText(
      'Copy these class numbers and add them to your cart in myUNT.',
    )
    // A course's first line says when it was saved, as it says its credits.
    await expect(dialog.locator('.compare-line')).toHaveText([
      /^CSCE 1030 · 3 credits · Lecture 001 +Mon · 10:00–10:50 AMSaved October 1, 2026#90001$/,
      /^CSCE 1030 · Lab 002 +Tue · 10:00–10:50 AM#90002$/,
      /^MATH 1710 · 3 credits · Lecture 001 +Wed · 10:00–10:50 AMSaved December 21, 2026#90101$/,
      /^MATH 1710 · Lab 002 +Thu · 10:00–10:50 AM#90102$/,
    ])
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download list' }).click()
    expect((await readFile(await (await download).path(), 'utf8')).split('\n').slice(1)).toEqual([
      'Copy these class numbers and add them to your cart in myUNT.',
      expect.stringMatching(/^CSCE 1030 · .* · #90001 · .* · Saved October 1, 2026$/),
      expect.stringMatching(/^CSCE 1030 · .* · #90002 · .* AM$/),
      expect.stringMatching(/^MATH 1710 · .* · #90101 · .* · Saved December 21, 2026$/),
      expect.stringMatching(/^MATH 1710 · .* · #90102 · .* AM$/),
    ])
    await page.setViewportSize({ width: 360, height: 740 })
    expect(await dialog.locator('.dialog-body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    )
    await page.keyboard.press('Escape')
    await page.locator('.app-header .brand').click()
    await expect(dialog).toContainText('Class details last saved December 21, 2026')
  } finally {
    await context.close()
  }
})
