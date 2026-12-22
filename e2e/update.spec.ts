import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import { classPage, classPages } from './class-pages'
import { agree, detail, injected, launch, serve, workerOf } from './extension-tools'
import { notice, noticeKey, noticeVersion } from '../shared/consent'

/**
 * What `dist/extension` makes of the storage that version 1.0.0 leaves. Version 1.0.0 wrote
 * version-1.0.0.json itself: saved options of two semesters with a plan for each, and a plan in a term
 * of the service, which was the last one open. The plan of the demo term is in the same form.
 */
type Stored = Record<string, { course?: { options: string[][] }; sample?: boolean }>
const spring = 'planner:v1:public-2027-Spring'
const course = 'listing:public-2027-Spring:CSCE 1030'

let context: BrowserContext
let page: Page
let before: Stored
let errors: string[]
let asked: string[]

test.beforeEach(async () => {
  before = JSON.parse(await readFile('e2e/version-1.0.0.json', 'utf8'))
  ;({ context, page } = await launch({}, false))
  await (await workerOf(context)).evaluate((entries) => chrome.storage.local.set(entries), before)
  errors = []
  asked = []
  context.on('weberror', (error) => errors.push(error.error().message))
  context.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/v1/')) asked.push(pathname.slice('/api/v1'.length))
  })
})
test.afterEach(async () => {
  await context?.close()
})

const stored = async () =>
  (await workerOf(context)).evaluate(() => chrome.storage.local.get<Stored>(null))
const open = async (name: string) =>
  page.goto(new URL(name + '.html', (await workerOf(context)).url()).href)
const term = () => page.getByLabel('Term')
const pressed = (action: string) => page.getByRole('dialog').getByRole('button', { name: action })
const details = (code: string) => page.locator(`.course-row[data-course="${code}"] .course-link`)

test('an update from version 1.0.0 keeps every saved course and plan and shows the new notice', async () => {
  await open('index')
  // The notice says more than the one the student agreed to, so nothing is sent before the new answer.
  await expect(page.getByRole('heading', { name: notice.title })).toBeVisible()
  expect(asked).toEqual([])
  await page.getByRole('button', { name: notice.agree }).click()
  // The term of the service is on the website now, so the semester saved last opens.
  await expect(page.getByRole('heading', { name: 'Weekly schedule' })).toBeVisible()
  await expect(term()).toHaveValue('public-2027-Summer')
  await expect(term().locator('option')).toHaveText([/^Summer 2027/, /^Spring 2027/])
  await expect(page.locator('.event', { hasText: 'MATH 1710' }).first()).toBeVisible()
  await expect(page.locator('.schedule-head p')).toHaveText(/^1 course /)
  await details('MATH 1710').click()
  await expect(pressed('Pin section 120')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')

  await term().selectOption('public-2027-Spring')
  await expect(page.locator('.event', { hasText: 'HIST 2610' }).first()).toBeVisible()
  await expect(page.locator('.arrows b')).toHaveText(/^Schedule 2 of /)
  await details('CSCE 1030').click()
  await expect(pressed('Pin section 002')).toHaveAttribute('aria-pressed', 'true')
  await expect(pressed('Pin section 001')).toHaveAttribute('aria-pressed', 'false')
  await expect(pressed('Exclude section 304')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Preferences' }).click()
  const preferences = page.getByRole('dialog')
  for (const [name, checked] of [
    ['Linnea Foxgrove', true],
    ['Nadia Quillfeather', true],
    ['Tobin Merrowby', false],
  ] as const)
    await expect(preferences.getByRole('checkbox', { name })).toBeChecked({ checked })
  await expect(preferences.locator('input[type=time]').first()).toHaveValue('08:30')
  await page.keyboard.press('Escape')

  // Opening the plans changed nothing in them, and none went to another term.
  const after = await stored()
  expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
  for (const [key, { sample: _, ...entry }] of Object.entries(before))
    if (key.startsWith('planner:v1:')) expect(after[key], key).toMatchObject(entry)
    else if (key !== 'planner:term' && key !== noticeKey) expect(after[key], key).toEqual(entry)
  expect(after[noticeKey]).toEqual({ version: noticeVersion })
  expect(after['planner:term']).toMatchObject({ term: 'public-2027-Spring' })
  expect(asked.filter((path) => /terms|courses|generate/.test(path))).toEqual([])
  expect(errors).toEqual([])
})

test('options saved with version 1.0.0 can be changed on myUNT', async () => {
  await agree(context)
  const ui = injected(page)
  await serve(page, detail, classPage(classPages[0]))
  // The welcome page opened in front, and Chrome on Linux names nothing on a page behind another.
  await page.bringToFront()
  await expect.poll(ui.spoken).toContain('4 of 4 options saved')
  await ui.click(/option 4, sections 002 and 304$/)
  await expect.poll(ui.spoken).toContain('3 of 4 options saved')
  const { options } = before[course].course!
  await expect.poll(async () => (await stored())[course].course!.options).toEqual(options.slice(0, 3))

  // The plan loses the choice for the class that is no longer saved, and keeps the rest.
  await open('index')
  await term().selectOption('public-2027-Spring')
  await expect
    .poll(async () => (await stored())[spring])
    .toMatchObject({ codes: ['CSCE 1030', 'HIST 2610'], prefs: { pinned: ['90115'], excluded: [] } })

  await open('popup')
  for (const name of ['CSCE 1030 · Spring 2027', 'HIST 2610 · Spring 2027', 'MATH 1710 · Summer 2027'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
