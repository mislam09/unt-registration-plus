import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import packageJson from '../package.json' with { type: 'json' }
import { sampleSummaries } from './extension-pages'
import * as tools from './extension-tools'
import {
  askForCredits,
  detail,
  directory,
  howToSave,
  injected,
  search,
  stored,
  words,
  workerOf,
} from './extension-tools'

// Signed in, myUNT opens class options at this address and swaps in its other class pages there.
const signedIn = directory + 'SSR_STUDENT_FL.SSR_MD_CRSEINFO_FL.GBL'
const listing = 'listing:public-2027-Spring:CSCE 1030'
const otherListing = 'listing:public-2027-Spring:CSCE 1040'
let context: BrowserContext
let page: Page

const launch = async (...options: Parameters<typeof tools.launch>) =>
  void ({ context, page } = await tools.launch(...options))
test.beforeEach(() => launch())
test.afterEach(async () => {
  await context?.close()
})

const fixture = (url: string, file: string, edit?: (body: string) => string, target = page) =>
  tools.fixture(target, url, file, edit)
const saveAll = (count = 3, key = listing) => tools.saveAll(page, count, key)

async function popup() {
  const view = await context.newPage()
  await view.goto(new URL('popup.html', (await workerOf(context)).url()).href)
  return view
}

/** Today's date as the panel writes the date of a save. */
const today = (target: Page) =>
  target.evaluate(() =>
    new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }),
  )

const grades = 'Grades for CSCE 1030'
/** Answers for the service that the course has these grades in short, and none by instructor. */
const graded = (courses = [{ ...sampleSummaries[0], code: 'CSCE 1030' }]) =>
  context.route('**/api/v1/grades**', (route) =>
    route.fulfill({ json: { records: [], coverage: [], courses } }),
  )
const hosts = (target: Page) =>
  target.evaluate(() =>
    [...document.querySelectorAll('*')]
      .map((e) => e.localName)
      .filter((name) => name.startsWith('unt-planner')),
  )

test('stays off until the student agrees to the data notice', async () => {
  await context.close()
  await launch({}, false)
  const sent: string[] = []
  context.on('request', (request) => {
    if (request.url().includes('/api/v1/')) sent.push(request.url())
  })
  await graded()
  await fixture(search, 'search')
  const other = await context.newPage()
  await fixture(detail, 'class-options', undefined, other)
  // Long enough for a panel to appear, as the same page shows below.
  await page.waitForTimeout(1000)
  expect([await hosts(page), await hosts(other)]).toEqual([[], []])
  expect(sent).toEqual([])

  await tools.agree(context)
  for (const target of [page, other])
    await target.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => injected(page).count(grades)).toBe(1)
  await expect.poll(() => injected(other).count('Save all')).toBe(1)
})

test('injects once through PeopleSoft re-renders without changing the native listing', async () => {
  await graded()
  await fixture(search, 'search')
  const ui = injected(page)
  const line = ['2.81', 'average GPA ·', '124 students', 'Grades']
  await expect.poll(ui.spoken).toEqual(line)
  expect((await ui.state(grades))?.description).toBe('Grades by instructor and semester')
  expect((await ui.state(grades))?.expanded).toBe(false)
  await ui.click(grades)
  await expect.poll(ui.status).toBe('No grades for CSCE 1030 yet.')
  expect(await ui.state(grades)).toMatchObject({ focused: true, expanded: true })
  await ui.click(grades)
  await expect.poll(async () => (await ui.state(grades))?.expanded).toBe(false)
  expect(await ui.spoken()).toEqual(line)
  await page.evaluate(() => {
    const li = document.querySelector('li')!
    const next = li.cloneNode(true) as HTMLElement
    for (const e of next.querySelectorAll('*')) if (e.localName.startsWith('unt-planner-')) e.remove()
    li.replaceWith(next)
  })
  await expect.poll(() => ui.count(grades)).toBe(1)
  await expect.poll(ui.spoken).toEqual(line)
  await expect(page.locator('a[id^=PTS_LIST_TITLE]')).toHaveText('CSCE 1030')
  await expect(page.getByText('2 Class Options Available')).toBeVisible()
  await page.locator('li').evaluate((row) => row.remove())
  await expect.poll(() => hosts(page)).toEqual([])
})

test('offers no table for a course without grades', async () => {
  await graded([])
  await fixture(search, 'search')
  const ui = injected(page)
  await expect.poll(ui.spoken).toEqual(['No grades yet'])
  expect(await ui.count(grades)).toBe(0)
  // Nor does the keyboard come to a button there.
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
})

test('asks for a reload after the extension was updated under an open page', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await expect.poll(() => ui.count('Save all')).toBe(1)
  // Chromium brings an unpacked extension back after a reload only in developer mode.
  const extensions = await context.newPage()
  await extensions.goto('chrome://extensions')
  await extensions.evaluate(
    'chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })',
  )
  await extensions.close()
  const [worker] = context.serviceWorkers()
  const restarted = context.waitForEvent('serviceworker')
  // The worker may stop before it answers this call.
  await worker.evaluate(() => chrome.runtime.reload()).catch(() => {})
  await restarted
  const updated = 'UNT Registration Plus was updated. Reload this page to keep using it.'
  await expect.poll(ui.spoken).not.toContain(updated)
  for (const button of ['Save option 2, sections 400 and 302', 'Save all', 'Open planner']) {
    await ui.click(button)
    await expect.poll(ui.spoken).toContain(updated)
  }
  // Nothing was saved, and the panel does not claim it.
  await expect.poll(ui.spoken).toContain('0 of 3 options saved')
  await page.reload()
  await saveAll()
})

test('says how many of the class options it cannot read', async () => {
  // One row shows its classes as plain text, as a changed page might.
  await fixture(detail, 'class-options')
  await page.evaluate(() => {
    for (const link of document.querySelectorAll('tr:nth-child(2) a[id*="CMPNT_DESCR"]'))
      link.replaceWith(link.textContent!)
  })
  const ui = injected(page)
  await expect.poll(ui.spoken).toContain('1 option could not be read and cannot be saved.')
  expect(await ui.count(/^Save option /)).toBe(2)
  expect((await ui.links()).map((l) => [l.text, l.href])).toContainEqual([
    'Report this problem',
    'https://github.com/mislam09/unt-registration-plus/issues',
  ])
})

test('says so when it can read none of the class options', async () => {
  await context.route('**/api/v1/grades**', (route) =>
    route.fulfill({ json: { records: [], coverage: [] } }),
  )
  await fixture(detail, 'class-options', (body) => body.replaceAll('Section ', 'Class '))
  const ui = injected(page)
  await expect.poll(async () => (await hosts(page)).length).toBe(1)
  await expect
    .poll(ui.spoken)
    .toEqual(
      expect.arrayContaining([
        'UNT Registration Plus',
        'Open planner',
        'The class options on this page could not be read.',
        'Report this problem',
        'No grades for CSCE 1030 yet.',
      ]),
    )
  expect(await ui.count(/^Save/)).toBe(0)
  expect(await ui.links()).toContainEqual({
    text: 'Report this problem',
    href: 'https://github.com/mislam09/unt-registration-plus/issues',
    rel: 'noreferrer',
    target: '_blank',
  })
  // The panel recovers when myUNT shows options it can read.
  await page.evaluate(() => {
    for (const link of document.querySelectorAll('tr a'))
      link.textContent = link.textContent!.replace(/^Class /, 'Section ')
  })
  await expect.poll(() => ui.count('Save all')).toBe(1)
  expect(await ui.count(/^Save option /)).toBe(3)
})

test('opens the planner without a course when nothing is saved', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await planner.waitForURL(/^chrome-extension:\/\/[a-p]{32}\/index\.html$/)
})

test('is usable by keyboard and keeps its text away from page scripts', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await expect.poll(() => ui.count('Save all')).toBe(1)
  expect(new Set(await ui.modes())).toEqual(new Set(['closed']))
  await page.evaluate(() => {
    const events: string[] = []
    Object.assign(window, { events })
    const name = (e: Element) => (e.localName.startsWith('unt-planner-') ? 'host' : e.localName)
    const types = 'focusin keydown keypress keyup click pointerdown pointerup mousedown mouseup'
    for (const type of types.split(' '))
      for (const capture of [true, false])
        document.addEventListener(
          type,
          (e) => events.push((capture ? '' : 'bubble ') + type + ' ' + name(e.target as Element)),
          capture,
        )
  })
  // Sequential focus enters the closed roots, and Enter and Space activate their buttons.
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await ui.state('Save all'))?.focused).toBe(true)
  await page.keyboard.press('Enter')
  await expect.poll(ui.spoken).toContain('3 of 3 options saved')
  expect(await ui.state('Save all')).toMatchObject({ focused: true, disabled: true })
  // Removing all takes a second press. The button leaves with the last saved option, and the focus
  // stays in the panel.
  await page.keyboard.press('Shift+Tab')
  await expect.poll(async () => (await ui.state('Remove all'))?.focused).toBe(true)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await ui.state('Confirm'))?.focused).toBe(true)
  expect(await ui.spoken()).toContain('3 of 3 options saved')
  await page.keyboard.press('Enter')
  await expect.poll(ui.spoken).toContain('0 of 3 options saved')
  expect(await ui.state('Save all')).toMatchObject({ focused: true, disabled: false })
  expect(await ui.count(/^(Remove all|Confirm)$/)).toBe(0)
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await ui.state('Open planner'))?.focused).toBe(true)
  const option = 'Save option 1, sections 400 and 301'
  for (let i = 0; i < 40 && !(await ui.state(option))?.focused; i++) await page.keyboard.press('Tab')
  expect(await ui.state(option)).toMatchObject({ focused: true, pressed: false })
  await page.keyboard.press('Space')
  await expect.poll(async () => (await ui.state(option))?.pressed).toBe(true)
  const date = 'Seats as of ' + (await today(page))
  const note = askForCredits + ' ' + date
  await expect.poll(ui.spoken).toEqual(expect.arrayContaining(['1 of 3 options saved', note, 'Saved']))
  await ui.click('Save option 2, sections 400 and 302')
  await expect.poll(ui.spoken).toContain('2 of 3 options saved')

  const seen = await page.evaluate((date) => {
    const hosts = [...document.querySelectorAll<HTMLElement>('*')].filter((e) =>
      e.localName.startsWith('unt-planner-'),
    )
    const focus = hosts.includes(document.activeElement as HTMLElement) ? 'host' : 'elsewhere'
    const find = (text: string) =>
      (window as unknown as { find(...args: unknown[]): boolean }).find(text, false, false, true)
    const selection = getSelection()!
    selection.removeAllRanges()
    // Generated content is not searched, so no saved state, date or count can be tested.
    const found = [date, 'Saved', '2 of 3', 'options saved', 'Remove all', 'Fits'].map(find)
    const selected = selection.toString()
    const label = find('Open planner')
    selection.removeAllRanges()
    find('COMPUTER SCIENCE I')
    selection.modify('extend', 'forward', 'documentboundary')
    const across = selection.toString()
    return {
      roots: hosts.map((host) => host.shadowRoot),
      focus,
      found,
      selected,
      label,
      across,
      hosts: hosts.map((host) => host.innerText + host.textContent + host.getAttributeNames().join()),
      text: [document.body.innerText, document.body.textContent],
      events: [...new Set((window as unknown as { events: string[] }).events)],
    }
  }, date)
  // A page script sees the host elements and focus, and with capture-phase listeners the input that
  // reaches them, and can test whether a label is displayed. It cannot reach the roots, read or select
  // their text, or test the saved state.
  expect(seen).toMatchObject({
    roots: seen.roots.map(() => null),
    focus: 'host',
    found: Array(6).fill(false),
    selected: '',
    label: true,
    hosts: seen.hosts.map(() => ''),
  })
  expect(seen.hosts).toHaveLength(13)
  const reached = 'focusin keydown keyup click pointerdown pointerup mousedown mouseup'.split(' ')
  expect(seen.events).toEqual(expect.arrayContaining(reached.map((type) => type + ' host')))
  // Of these, only focus changes bubble out of the hosts.
  expect(seen.events.filter((e) => e.startsWith('bubble') && e.endsWith(' host'))).toEqual([
    'bubble focusin host',
  ])
  const added = /Registration Plus|[Ss]aved?\b|Grades|Open planner|Source|Average/
  for (const text of seen.text) {
    expect(text).toContain('COMPUTER SCIENCE I')
    expect(text).not.toMatch(added)
  }
  expect(seen.across).toContain('Section 400 - Class Nbr 90001')
  expect(seen.across).not.toMatch(added)
})

test('keeps the closed roots from a page that defines the host elements first', async () => {
  // The page registers unt-planner and defines any new unt-planner-* element on sight. Its
  // constructor keeps each instance's ElementInternals, whose shadowRoot returns even a closed
  // root when the element was already custom as the root was attached.
  const probe = `<script>
    window.internals = []
    const grab = class extends HTMLElement {
      constructor() { super(); window.internals.push(this.attachInternals()) }
    }
    customElements.define('unt-planner', class extends grab {})
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node.localName?.startsWith('unt-planner-') && !customElements.get(node.localName))
            customElements.define(node.localName, class extends grab {})
    }).observe(document, { subtree: true, childList: true })
  </script>`
  // Reads through the internals of every host the page constructed or upgraded, as the page could.
  const roots = () =>
    page.evaluate(() =>
      (window as unknown as { internals: ElementInternals[] }).internals.map((i) => !!i.shadowRoot),
    )
  await fixture(detail, 'class-options', (body) => probe + body)
  const ui = injected(page)
  await saveAll()
  // The page upgraded each host after its root was attached, so no internals expose a root.
  expect(await roots()).toEqual(Array(13).fill(false))
  // A host that comes back after the page defined its name is still the same closed one, and an
  // option that myUNT adds gets hosts of new names.
  await page.evaluate(() => {
    const [first, , last] = document.querySelectorAll('tr[id^="SSR_CLS_DTLS_VW$"]')
    first.replaceWith(first.cloneNode(true))
    last.remove()
  })
  await expect.poll(() => ui.count(/^Save option /)).toBe(2)
  await expect.poll(ui.spoken).toContain('2 of 2 options saved, plus 1 not listed')
  expect(new Set(await roots())).toEqual(new Set([false]))

  await graded()
  await fixture(search, 'search', (body) => probe + body)
  await ui.click(grades)
  await expect.poll(async () => (await ui.state(grades))?.expanded).toBe(true)
  // The key above the list, the line of the course and its table.
  await expect.poll(async () => (await roots()).length).toBe(3)
  expect(await roots()).toEqual([false, false, false])
})

test('keeps every piece the same size whether or not an option is saved or fits', async () => {
  // The page can measure the hosts and its own cells. In a narrow window the date of a save wraps.
  const sizes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('td, [id]')]
        .concat(
          [...document.querySelectorAll('*')].filter((e) => e.localName.startsWith('unt-planner-')),
        )
        .map((e) => {
          const { x, y, width, height } = e.getBoundingClientRect()
          return [e.localName.replace(/-.*/, ''), x, y, width, height].join(' ')
        }),
    )
  const settled = async (...texts: string[]) => {
    const ui = injected(page)
    await expect.poll(ui.spoken).toEqual(expect.arrayContaining(texts))
    await expect.poll(ui.spoken).toContain('No grades for CSCE 1030 yet.')
    return sizes()
  }
  const quiet = () =>
    context.route('**/api/v1/**', (route) =>
      route.fulfill({ json: { records: [], coverage: [], instructors: [] } }),
    )
  await quiet()
  for (const width of [160, 390, 1366]) {
    await page.setViewportSize({ width, height: 800 })
    await fixture(detail, 'class-options')
    const before = await settled('0 of 3 options saved')
    await saveAll()
    expect(await settled('3 of 3 options saved')).toEqual(before)
    // Another saved course overlaps the lab of the first option.
    const other = (await stored(context))[listing]
    const math = { ...other, course: { ...other.course, code: 'MATH 1710' } }
    await (
      await workerOf(context)
    ).evaluate((entry) => chrome.storage.local.set(entry), {
      'listing:public-2027-Spring:MATH 1710': math,
    })
    expect(await settled('Overlaps some MATH 1710 options')).toEqual(before)
    // The credits were saved from a page that showed them.
    const known = { ...other, course: { ...other.course, credits: 3 } }
    await (
      await workerOf(context)
    ).evaluate((entry) => chrome.storage.local.set(entry), { [listing]: known })
    expect(await settled('3 credits Seats as of ' + (await today(page)))).toEqual(before)
    await injected(page).click('Remove all')
    await injected(page).click('Confirm')
    expect(await settled('0 of 3 options saved')).toEqual(before)
    await (
      await workerOf(context)
    ).evaluate((key) => chrome.storage.local.remove(key), 'listing:public-2027-Spring:MATH 1710')
  }

  // The default date format of the Persian calendar, which fa-IR uses, gives some days one digit,
  // so it could reserve less space than a save on 2025-12-31, 1404/10/10, takes.
  await context.close()
  await launch({ locale: 'fa-IR', timezoneId: 'UTC' })
  await quiet()
  for (const width of [150, 166, 182]) {
    await page.setViewportSize({ width, height: 800 })
    await fixture(detail, 'class-options')
    const persian = await settled('0 of 3 options saved')
    await saveAll()
    const entry = { ...(await stored(context))[listing], collected: '2025-12-31T12:00:00.000Z' }
    await (
      await workerOf(context)
    ).evaluate((entry) => chrome.storage.local.set(entry), { [listing]: entry })
    expect(await settled(askForCredits + ' Seats as of ۱۴۰۴/۱۰/۱۰')).toEqual(persian)
    await injected(page).click('Remove all')
    await injected(page).click('Confirm')
    await settled('0 of 3 options saved')
  }
})

test('preserves public options offline and opens the right term with a real solver', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await expect.poll(() => ui.count('Save all')).toBe(1)
  await context.setOffline(true)
  await saveAll()
  await context.setOffline(false)
  const rows = page.locator('tr[id^="SSR_CLS_DTLS_VW$"]')
  await expect(rows).toHaveCount(3)
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await expect(planner.locator('.app-header .term-select')).toHaveText(/^Spring 2027/)
  // The online lecture listed as "None" is asynchronous, so all three options can be scheduled.
  await expect(planner.locator('.option-bar b')).toHaveText('Schedule 1 of 3')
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
  await expect(view.getByRole('button', { name: 'CSCE 1030 · Spring 2027', exact: true })).toBeVisible()
  // Arrows mark new tabs visually and are left out of the announced names.
  await expect(view.getByRole('link', { name: 'Open class search', exact: true })).toBeVisible()
  const reopened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'Open planner', exact: true }).click()
  const fresh = await reopened
  await expect(fresh.locator('.app-header .term-select')).toHaveText(/^Spring 2027/)
  await expect(fresh.getByRole('heading', { name: 'Build your week' })).toBeVisible()
  const manage = await popup()
  await manage.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await manage.getByRole('button', { name: 'Confirm removing CSCE 1030' }).click()
  await expect(manage.getByText(/Open the course/)).toBeVisible()
})

test('a saved instructor preference stays with the same name in all their sections on refresh', async () => {
  const ui = injected(page)
  async function save(name: string) {
    await fixture(detail, 'class-options', (body) => body.replaceAll('Sample,Instructor', name))
    if (!(await stored(context))[listing]) await saveAll()
    // Options that are saved already follow the page by themselves.
    const [last, first] = name.split(',')
    await expect
      .poll(async () => JSON.stringify((await stored(context))[listing]))
      .toContain(`"${first} ${last}"`)
  }
  await save('Sample,Instructor')
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  const preferences = planner.getByRole('button', { name: 'Preferences' })
  const check = (name: string) => planner.getByRole('checkbox', { name, exact: true })
  const chosen = check('Instructor Sample · CSCE 1030')
  const preview = () => planner.waitForRequest('**/schedules/preview')
  // The list can be open from the start.
  async function openList(selected: number) {
    await preferences.click()
    const list = planner.getByText(`Preferred instructors (${selected})`)
    await expect(list).toBeVisible()
    if (!(await list.evaluate((summary) => (summary.parentElement as HTMLDetailsElement).open)))
      await list.click()
  }
  await expect(planner.locator('.option-bar b')).toHaveText('Schedule 1 of 3')
  await openList(0)
  await chosen.check()
  const first = preview()
  await planner.getByRole('button', { name: 'Apply preferences' }).click()
  const request = await first
  expect(request.postData()).not.toMatch(/Instructor Sample|90002|CSCE/)
  const preferred = Array(5).fill(expect.objectContaining({ preferred: true }))
  expect(request.postDataJSON().groups[0].slots).toEqual(preferred)

  await save('Sample,Instructor')
  await planner.reload()
  await openList(1)
  await expect(chosen).toBeChecked()
  await planner.keyboard.press('Escape')

  await save('Sample,Replacement')
  const next = preview()
  await planner.reload()
  expect((await next).postDataJSON().groups[0].slots).toEqual(
    Array(5).fill(expect.objectContaining({ preferred: false })),
  )
  await openList(0)
  await expect(check('Replacement Sample · CSCE 1030')).not.toBeChecked()
})

test('reuses the planner tab and drops pins for a removed listing', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await saveAll()
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await planner.getByRole('button', { name: /^CSCE 1030 Computer Science I / }).click()
  await planner.getByRole('dialog').getByRole('button', { name: 'Pin section 002' }).click()
  await planner.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(planner.locator('.event')).toHaveCount(3)
  const tabs = context.pages().length

  await fixture(detail, 'class-options', (body) =>
    body.replaceAll('CSCE 1030', 'CSCE 1040').replaceAll('Class Nbr 9000', 'Class Nbr 9100'),
  )
  await saveAll(3, otherListing)
  await ui.click('Open planner')
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1030' })).toBeVisible()
  await expect(planner.locator('.event')).toHaveCount(4)
  expect(context.pages()).toHaveLength(tabs)

  const view = await popup()
  await view.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await view.getByRole('button', { name: 'Confirm removing CSCE 1030' }).click()
  await expect(view.getByRole('button', { name: 'CSCE 1040 · Spring 2027', exact: true })).toBeVisible()
  await planner.reload()
  await expect(planner.locator('.event')).toHaveCount(1)
  await expect(planner.locator('.event')).toHaveAccessibleName(/^CSCE 1040 · Section 301 · Monday/)
  await expect(planner.locator('.async')).toContainText('CSCE 1040 · 400')
  await expect(planner.getByRole('alert')).toHaveCount(0)
})

test('reads multi-line fields and seat states in Chromium and discloses unread rows', async () => {
  await fixture(detail, 'class-states')
  const ui = injected(page)
  const link = page.getByText('Section 005 - Class Nbr 91005')
  await expect.poll(() => ui.count(/^Save option /)).toBe(5)
  await link.evaluate((a) => (a.textContent = 'Lecture 005 - Class Nbr 91005'))
  await expect.poll(ui.spoken).toContain('1 option could not be read and cannot be saved.')
  await expect.poll(ui.spoken).toContain('0 of 4 options saved')
  await page
    .getByText('Lecture 005 - Class Nbr 91005')
    .evaluate((a) => (a.textContent = 'Section 005 - Class Nbr 91005'))
  await expect.poll(ui.spoken).toContain('0 of 5 options saved')
  // Page scripts cannot reach the closed roots. Synthetic clicks on their buttons, as from a script
  // that obtained them another way, are ignored.
  const tabs = context.pages().length
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('*')].flatMap((e) =>
        e.localName.startsWith('unt-planner-') && e.shadowRoot ? [e.localName] : [],
      ),
    ),
  ).toEqual([])
  await ui.scriptClicks()
  await page.waitForTimeout(300)
  expect(await ui.spoken()).toContain('0 of 5 options saved')
  expect(await stored(context)).toEqual({})
  expect(context.pages()).toHaveLength(tabs)
  await saveAll(5)
  await expect.poll(ui.spoken).toContain(askForCredits + ' Seats as of ' + (await today(page)))

  const view = await popup()
  const sections = Object.fromEntries(
    (await stored(context))['listing:public-2027-Spring:CSCE 1030'].course.sections.map((s) => [
      s.classNumber,
      s,
    ]),
  )
  expect(sections['91001'].instructors.map((i) => i.name)).toEqual([
    'Instructor J Sample Jr',
    'Teacher Alan Example II',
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
  await expect(view.getByRole('button', { name: 'CSCE 1030 · Spring 2027', exact: true })).toBeVisible()
  await expect(view.getByRole('alert')).toHaveCount(0)
  const opened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'CSCE 1030 · Spring 2027', exact: true }).click()
  const planner = await opened
  await expect(planner.locator('.app-header .term-select')).toHaveText(/^Spring 2027/)
  // Only the open section with confirmed times can be scheduled while open seats are required.
  await expect(planner.locator('.option-bar b')).toHaveText('Schedule 1 of 1')
  await expect(planner.locator('.event')).toHaveCount(3)
})

test('keeps eight-week dates from the listing in the planner and its calendar export', async () => {
  await fixture(detail, 'class-sessions')
  const ui = injected(page)
  await saveAll()
  const view = await popup()
  const { sections } = (await stored(context))['listing:public-2027-Spring:CSCE 1030'].course
  expect(
    sections.map((s) => [s.classNumber, ...s.meetings.map((m) => m.starts + ' ' + m.ends)]),
  ).toEqual([
    ['92001', '2027-01-11 2027-05-07', '2027-01-11 2027-05-07'],
    ['92081', '2027-01-11 2027-03-05', '2027-01-11 2027-03-05'],
    ['92082', '2027-03-08 2027-05-07', '2027-03-08 2027-05-07'],
  ])
  await view.close()
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  const course = planner.getByRole('button', { name: /^CSCE 1030 Computer Science I / })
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
  await planner.getByRole('dialog').getByRole('button', { name: 'Download calendar' }).click()
  const calendar = await readFile((await (await download).path())!, 'utf8')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270112T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TU')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270114T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TH')
})

test('takes classes without set times into schedules with their dates', async () => {
  // Section 081 is arranged with its instructor, and 082 meets online in the weeks before the term.
  const grid = await readFile('extension/fixtures/class-sessions.html', 'utf8')
  const [head, full, first, second] = grid.split(/(?=<tr id="SSR_CLS_DTLS_VW)/)
  const row = (html: string, times: string, room: string, dates: string) =>
    html
      .replace(/>[A-Z][a-z]+day [^<]*</, `>${times}<`)
      .replace('>NTDP B185<', `>${room}<`)
      .replace(/>\d\d\/\d\d\/\d{4}[^<]*</, `>${dates}<`)
  const body = [
    head,
    full,
    row(first, 'None', 'None', '03/15/2027&nbsp;- 05/07/2027'),
    row(second, 'None', 'UNT Internet Course', '12/14/2026&nbsp;- 01/08/2027'),
  ].join('')
  await tools.serve(
    page,
    detail,
    `<!doctype html><html lang="en"><body><main>${body}</main></body></html>`,
  )
  await saveAll()
  const { sections } = (await stored(context))[listing].course
  expect(sections.map((s) => [s.number, s.timing, s.starts, s.ends])).toEqual([
    ['001', 'scheduled', '2027-01-11', '2027-05-07'],
    ['081', 'arranged', '2027-03-15', '2027-05-07'],
    ['082', 'async', '2026-12-14', '2027-01-08'],
  ])
  const opened = context.waitForEvent('page')
  await injected(page).click('Open planner')
  const planner = await opened
  const dialog = planner.getByRole('dialog')
  const section = (number: string) => dialog.locator('.section-row', { hasText: 'Section ' + number })
  const course = planner.getByRole('button', { name: /^CSCE 1030 Computer Science I / })
  await course.click()
  await expect(section('081')).toContainText('No set times · Mar 15 – May 7')
  await expect(section('081')).toContainText('No set room')
  await expect(section('082')).toContainText('No set times · Dec 14 – Jan 8')
  await expect(section('001')).not.toContainText(/Dec|Jan|Mar|May/)
  for (const [number, dates] of [
    ['081', 'Mar 15 – May 7'],
    ['082', 'Dec 14 – Jan 8'],
  ]) {
    await dialog.getByRole('button', { name: 'Pin section ' + number }).click()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(planner.locator('.async button')).toHaveText(
      new RegExp(`^CSCE 1030 · ${number} · (.+ · )?${dates}( Already started)?\\s*$`),
    )
    await planner.getByRole('button', { name: 'Registration list' }).click()
    await expect(dialog.locator('.compare-line')).toContainText(`No set times · ${dates}`)
    await expect(dialog.locator('.compare-line')).toContainText(`Section ${number}`)
    await dialog.getByRole('button', { name: 'Done' }).click()
    await course.click()
    await dialog.getByRole('button', { name: 'Pin section ' + number }).click()
  }
})

test('brings the exact dates of a class from its details to the planner and its calendar', async () => {
  // myUNT's grid has the weekend once for each time it is held, and one range for all of them.
  const weekend = 'Saturday Sunday<br>8:00AM to 11:20AM<br>'.repeat(4)
  await fixture(detail, 'class-options', (body) =>
    body
      .replace('>Monday 10:40AM to 1:30PM<', `>${weekend}<`)
      .replace(
        /(id="SSR_CLSRCH_F_WK_SSR_MTG_LOC_LONG_2\$0"[^>]*)>[^<]*</,
        `$1>${'FRLD&nbsp; 458<br>'.repeat(4)}<`,
      ),
  )
  const ui = injected(page)
  // Another saved course meets on two Saturdays on which this class does not.
  const other = (code: string, starts: string, ends: string) => {
    const meeting = { day: 6, start: 540, end: 710, campus: 'Frisco', room: 'FRLD 228', starts, ends }
    const [classNumber] = [starts.replace(/\D/g, '').slice(3)]
    return {
      ['listing:public-2027-Spring:' + code]: {
        term: '2027 Spring',
        collected: new Date().toISOString(),
        course: {
          ...{ code, title: 'Sample course', credits: 3, description: '' },
          ...{ prerequisites: '', corequisites: '', matches: [], options: [[classNumber]] },
          sections: [
            {
              ...{ classNumber, number: '501', component: 'Section', mode: 'In person' },
              ...{ status: 'Open', seats: 9, capacity: 30, timing: 'scheduled', instructors: [] },
              meetings: [meeting],
            },
          ],
        },
      },
    }
  }
  const worker = await workerOf(context)
  await worker.evaluate(
    (entry) => chrome.storage.local.set(entry),
    other('ZZ 4360', '2027-02-06', '2027-02-13'),
  )
  const said = async () => (await ui.spoken()).filter((text) => /overlap|Overlap|Fits/.test(text))
  await expect.poll(said).toContain('May overlap ZZ 4360')
  const dates = async () => (await ui.read('.dates')).map(({ text }) => text)
  expect(await dates()).toEqual(['Section 301: Exact dates under Meeting Information'])
  await ui.click('Save option 1, sections 400 and 301')
  await expect.poll(async () => (await stored(context))[listing]?.course.options.length).toBe(1)

  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  const dialog = planner.getByRole('dialog')
  const course = planner.getByRole('button', { name: /^CSCE 1030 Computer Science I / })
  await course.click()
  const row = dialog.locator('.section-row', { hasText: '#90002' })
  await expect(row).toContainText('Sat / Sun · 8:00–11:20 AM · Dates in class details')
  await dialog.getByRole('button', { name: 'Close' }).click()
  // The first visit plans every saved course.
  await expect(planner.getByRole('button', { name: 'Remove ZZ 4360' })).toBeVisible()
  await expect(planner.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(
    planner.getByText(
      'CSCE 1030 section 301 meets only on certain dates. ' +
        'To add them, open the class in myUNT and select Meeting Information.',
    ),
  ).toBeVisible()

  // The student opens the tab in myUNT, which also reaches the option saved before and the open planner.
  const meetings = await factFixture('meetings')
  await page.route(classInfo, (route) => route.fulfill({ contentType: 'text/html', body: meetings }))
  await page.bringToFront()
  await page.evaluate((url) => {
    const frame = document.createElement('iframe')
    frame.name = 'ptModFrame_0'
    frame.src = url
    document.body.append(frame)
  }, classInfo)
  await expect.poll(dates).toEqual(['Section 301: Jan 30 – 31, Feb 27 – 28, Mar 20 – 21, Apr 24 – 25'])
  await expect.poll(said).not.toContain('May overlap ZZ 4360')
  const answers = await said()
  expect(answers).toEqual(Array(3).fill('Fits your saved courses'))
  await planner.bringToFront()
  const saturday = planner.getByRole('button', {
    name: /^CSCE 1030 · Section 301 · Saturday · 8:00–11:20 AM · Jan 30, Feb 27, Mar 20, Apr 24 · FRLD 458/,
  })
  await expect(saturday).toBeVisible()
  await expect(planner.getByText(/class details|only on certain dates/)).toHaveCount(0)
  await planner.getByRole('button', { name: 'Registration list' }).click()
  const download = planner.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download calendar' }).click()
  const calendar = await readFile((await (await download).path())!, 'utf8')
  const starts = [...calendar.matchAll(/^DTSTART;TZID=America\/Chicago:(\d{8})T080000/gm)]
  expect(starts.map(([, date]) => date).sort()).toEqual([
    ...['20270130', '20270131', '20270227', '20270228'],
    ...['20270320', '20270321', '20270424', '20270425'],
  ])

  // The page opened again shows no detail. How the option fits still follows from the saved dates.
  await page.bringToFront()
  await page.reload()
  await expect.poll(said).toEqual(answers)
  // The page can measure its own cells, so this line says the same whether or not they are saved.
  expect(await dates()).toEqual(['Section 301: Exact dates under Meeting Information'])
})

test('offers a calendar export for each schedule whose meetings all have dates', async () => {
  // A saved listing without readable dates leaves its captured term without dates.
  await fixture(detail, 'class-options', (body) =>
    body
      .replaceAll('CSCE 1030', 'CSCE 1040')
      .replaceAll('Class Nbr 9000', 'Class Nbr 9100')
      .replaceAll('01/11/2027&nbsp;- 05/07/2027', 'TBA'),
  )
  const ui = injected(page)
  await saveAll(3, otherListing)
  await fixture(detail, 'class-sessions')
  await saveAll()
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  const dialog = planner.getByRole('dialog')
  const undated = dialog.getByText('Some classes have no dates yet, so there is no calendar file.')
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1030' })).toBeVisible()
  // The first visit plans every saved course.
  await planner.getByRole('button', { name: 'Remove CSCE 1040' }).click()
  await expect(planner.getByRole('button', { name: 'Add CSCE 1040' })).toBeVisible()
  await planner.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByRole('button', { name: 'Download calendar' })).toBeVisible()
  await expect(undated).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Open myUNT' })).toHaveAttribute(
    'href',
    'https://my.unt.edu/',
  )
  await dialog.getByRole('button', { name: 'Done' }).click()

  await planner.getByRole('button', { name: /^CSCE 1040 Computer Science I / }).click()
  await dialog.getByRole('button', { name: 'Add to schedule' }).click()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  await expect(planner.locator('.event', { hasText: 'CSCE 1040' }).first()).toBeVisible()
  await planner.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByText(/^#910/)).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: 'Download list' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Download calendar' })).toHaveCount(0)
  await expect(undated).toBeVisible()
})

test('goes by one name in Chrome and in its popup', async () => {
  const view = await popup()
  const manifest = await view.evaluate(() => chrome.runtime.getManifest())
  expect(manifest.version).toBe(packageJson.version)
  expect(manifest.name).toBe('UNT Registration Plus')
  expect(manifest.action?.default_title).toBe('UNT Registration Plus')
  await expect(view).toHaveTitle('UNT Registration Plus')
  const heading = view.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText('UNT Registration Plus')
  // The popup's body has a fixed width, which Chrome gives its window. The name fits on one line.
  const fit = await heading.evaluate((e) => {
    const text = document.createRange()
    text.selectNodeContents(e.lastChild!)
    return {
      lines: text.getClientRects().length,
      inside: text.getBoundingClientRect().right <= e.getBoundingClientRect().right,
    }
  })
  expect(fit).toEqual({ lines: 1, inside: true })
  // Chrome's window for the popup is as wide as its body.
  await view.setViewportSize({ width: 350, height: 600 })
  expect(await view.evaluate(() => document.documentElement.scrollWidth)).toBe(350)
})

test('schedules first- and second-half sections at the same time through preview', async () => {
  const ui = injected(page)
  const previews: string[] = []
  context.on('request', (request) => {
    if (request.url().endsWith('/schedules/preview')) previews.push(request.postData()!)
  })
  // Sections 081 (Jan 11 – Mar 5) and 082 (Mar 8 – May 7) both meet Tue / Thu 10:00–11:50 AM.
  await fixture(detail, 'class-sessions')
  await saveAll()
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await fixture(detail, 'class-sessions', (body) =>
    body.replaceAll('CSCE 1030', 'CSCE 1040').replaceAll('Class Nbr 920', 'Class Nbr 930'),
  )
  await saveAll(3, otherListing)
  await ui.click('Open planner')
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  const dialog = planner.getByRole('dialog')
  const pin = async (code: string, number: string) => {
    await planner.getByRole('button', { name: new RegExp('^' + code + ' Computer Science I ') }).click()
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
  await expect(planner.locator('.option-bar b')).toHaveText('Schedule 1 of 1')
  await expect(planner.locator('.option-bar .summary')).toContainText('(weekly average)')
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
  await expect(planner.getByRole('heading', { name: 'No schedule fits' })).toBeVisible()
  await expect(planner.getByText('CSCE 1030 and CSCE 1040 overlap in every combination.')).toBeVisible()

  // Marked optional, the conflicting course is left out instead.
  const panels = planner.getByRole('navigation', { name: 'Course lists' })
  const scheduled = panels.getByRole('button', { name: / 2$/ })
  await scheduled.click()
  await planner.getByRole('checkbox', { name: 'Optional CSCE 1040' }).check()
  await expect(planner.locator('.omitted')).toHaveText('Optional course not scheduled: CSCE 1040')
  await expect(planner.locator('.option-bar b')).toHaveText('Schedule 1 of 1')
  await expect(planner.locator('.event', { hasText: 'CSCE 1040' })).toHaveCount(0)
  await expect(planner.locator('.event', { hasText: 'CSCE 1030' }).first()).toBeVisible()
  const marked = JSON.parse(previews.at(-1)!)
  expect(marked.groups.map((group: { optional: boolean }) => group.optional)).toEqual([false, true])
  expect(previews.at(-1)).not.toMatch(/CSCE/)
  await planner.reload()
  await scheduled.click()
  await expect(planner.getByRole('checkbox', { name: 'Optional CSCE 1040' })).toBeChecked()
  await expect(planner.locator('.omitted')).toHaveText('Optional course not scheduled: CSCE 1040')
})

test('shows the panel at the signed-in address only while class options are on the page', async () => {
  await fixture(signedIn, 'class-options')
  const ui = injected(page)
  await expect.poll(() => ui.count('Save all')).toBe(1)
  const main = page.locator('main')
  const swap = (body: string) => main.evaluate((node, html) => void (node.innerHTML = html), body)
  const options = (await readFile('extension/fixtures/class-options.html', 'utf8')).trim()

  // The menu beside the options replaces them with the student's own classes at the same address.
  await swap(
    '<h1>View My Classes</h1><table><tr id="STDNT_ENRL_SSVW$0_row_0"><td>MATH 1710</td>' +
      '<td>Section 100 - Class Nbr 90999</td><td>Enrolled</td></tr></table>',
  )
  await expect.poll(() => hosts(page)).toEqual([])
  await swap(options)
  await expect.poll(() => ui.count('Save all')).toBe(1)

  await saveAll()
  expect(Object.keys(await stored(context))).toEqual([listing])
})

test('never injects outside the supported page paths', async () => {
  await fixture(directory + 'UNSUPPORTED.GBL', 'class-options')
  await expect(page.locator('tr[id^="SSR_CLS_DTLS_VW$"]')).toHaveCount(3)
  // The same page at a supported path, loaded afterwards in another tab, gets its panel. The
  // extension would have reached the unsupported page, which finished loading first, by then.
  const supported = await context.newPage()
  await fixture(detail, 'class-options', undefined, supported)
  await expect.poll(() => injected(supported).count('Save all')).toBe(1)
  expect(await hosts(supported)).not.toEqual([])
  expect(await hosts(page)).toEqual([])
})

const classInfo = directory + 'SSR_STUDENT_FL.SSR_CRSE_INFO_FL.GBL'
const factFixture = (tab: string) => readFile('extension/fixtures/class-detail-' + tab + '.html', 'utf8')

test('saves expanded course facts and visited section tabs only on request', async () => {
  const earliest = Date.now()
  const enrollment = await factFixture('enrollment')
  await page.route(classInfo, (route) => route.fulfill({ contentType: 'text/html', body: enrollment }))
  await fixture(detail, 'class-options')
  const ui = injected(page)
  const hint = async () => (await ui.read('.hint'))[0]?.text
  await expect.poll(ui.spoken).toContain(howToSave)
  await page.locator('[aria-expanded]').evaluate((e) => e.setAttribute('aria-expanded', 'true'))
  await expect.poll(hint).toContain('3 credits')
  await page.evaluate((url) => {
    const frame = document.createElement('iframe')
    frame.name = 'ptModFrame_0'
    frame.src = url
    document.body.append(frame)
  }, classInfo)
  // The script reads a change at once, and again at most a tenth of a second later.
  const frame = page.frameLocator('iframe')
  await frame.getByText('Synthetic requirement').waitFor()
  await page.waitForTimeout(300)
  await frame.locator('body').evaluate(
    (node, html) => {
      node.innerHTML = html
    },
    await factFixture('details'),
  )
  await page.waitForTimeout(300)
  await page.locator('iframe').evaluate((e) => e.remove())
  await page.locator('table').evaluate((e) => e.replaceWith(e.cloneNode(true)))
  await page.locator('[aria-expanded]').evaluate((e) => e.setAttribute('aria-expanded', 'false'))
  await expect.poll(() => ui.count(/^Save option /)).toBe(3)
  expect(await stored(context)).toEqual({})
  await saveAll()
  // The page showed the credits, so the panel does not ask for them.
  await expect.poll(ui.spoken).toContain('Seats as of ' + (await today(page)))
  const entry = (await stored(context))['listing:public-2027-Spring:CSCE 1030']
  expect(Date.parse(entry.collected)).toBeGreaterThanOrEqual(earliest)
  expect(entry.course).toMatchObject({
    credits: 3,
    description: expect.stringContaining('Synthetic description'),
  })
  expect(entry.course.sections.filter((s) => s.requirements)).toEqual([
    expect.objectContaining({
      classNumber: '90002',
      mode: 'In person',
      requirements: expect.stringContaining('SAMP 1000'),
    }),
  ])
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await planner.getByRole('button', { name: /^CSCE 1030 Computer Science I /i }).click()
  const drawer = planner.getByRole('dialog')
  await expect(drawer.locator('.drawer-title')).toContainText('3 credits')
  await expect(drawer.locator('.course-facts')).toContainText('Corequisite(s): SAMP 1015.')
  await expect(drawer.locator('.requirement')).toHaveCount(1)
  await expect(drawer.locator('.section-row').filter({ hasText: '#90002' })).toContainText('SAMP 1000')
  await expect(drawer.locator('.section-row').filter({ hasText: '#90002' })).toContainText('In person')
})

test('adds what a student opens later to the saved options and keeps it from then on', async () => {
  const saved = async () => (await stored(context))[listing]
  const lab = async () => {
    const section = (await saved()).course.sections.find((s) => s.classNumber === '90002')!
    return [section.mode, section.requirements?.trim()]
  }
  /** Shows a tab of the lab's Class Information as myUNT does, in a frame that the student closes. */
  const visit = async (tab: string) => {
    await page.unroute(classInfo)
    const body = await factFixture(tab)
    await page.route(classInfo, (route) => route.fulfill({ contentType: 'text/html', body }))
    await page.evaluate((url) => {
      document.querySelector('iframe')?.remove()
      const frame = document.createElement('iframe')
      frame.name = 'ptModFrame_0'
      frame.src = url
      document.body.append(frame)
    }, classInfo)
  }
  await fixture(detail, 'class-options')
  await saveAll()
  expect(await lab()).toEqual(['Unconfirmed', undefined])
  const required = expect.stringContaining('SAMP 1000')
  await visit('details')
  await expect.poll(lab).toEqual(['In person', undefined])
  await visit('enrollment')
  await expect.poll(lab).toEqual(['In person', required])
  await page.locator('[aria-expanded]').evaluate((e) => e.setAttribute('aria-expanded', 'true'))
  await expect.poll(async () => (await saved()).course.credits).toBe(3)

  // A new page view knows none of it, and takes over the seats that it shows.
  const before = (await saved()).collected
  await fixture(detail, 'class-options', (html) => html.replaceAll('Seats 4 of 20', 'Seats 2 of 20'))
  await expect.poll(async () => (await saved()).collected > before).toBe(true)
  const now = await saved()
  expect(now.course.sections.map((s) => s.seats)).toEqual([2, 2, 2, 2, 2])
  expect(await lab()).toEqual(['In person', required])
  expect(now.course).toMatchObject({ credits: 3, description: expect.stringContaining('Synthetic') })
  // The panel shows the saved credits and does not ask for them again.
  const { spoken } = injected(page)
  const note = 'Seats as of ' + (await today(page))
  await expect.poll(spoken).toContain('3 credits ' + note)
  expect((await spoken()).join()).not.toContain(askForCredits)

  // Opening again what is saved already stores nothing.
  const worker = await workerOf(context)
  await worker.evaluate(() => {
    const changes: string[] = []
    Object.assign(self, { changes })
    chrome.storage.local.onChanged.addListener((all) => void changes.push(...Object.keys(all)))
  })
  await visit('enrollment')
  await page.frameLocator('iframe').getByText('Synthetic requirement').waitFor()
  await page.waitForTimeout(500)
  expect(await worker.evaluate(() => (self as unknown as { changes: string[] }).changes)).toEqual([])
  expect(await saved()).toEqual(now)
})

test('ignores hidden and unrelated frames and forgets course facts when the term changes', async () => {
  const body = await factFixture('enrollment')
  const wrong = directory + 'UNSUPPORTED.GBL'
  for (const url of [classInfo, wrong])
    await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body }))
  await fixture(
    detail,
    'class-options',
    (html) =>
      html.replace('aria-expanded="false"', 'aria-expanded="true"') +
      '<iframe hidden name="ptModFrame_0" src="' +
      classInfo +
      '"></iframe>' +
      '<iframe name="ptModFrame_1" src="' +
      wrong +
      '"></iframe>' +
      '<iframe name="unrelated" src="' +
      classInfo +
      '"></iframe>',
  )
  const ui = injected(page)
  const hint = async () => (await ui.read('.hint'))[0]?.text
  await expect.poll(hint).toBe('3 credits')
  await page.evaluate(() => {
    document.querySelector('[aria-expanded]')!.setAttribute('aria-expanded', 'false')
    document.getElementById('TERM_VAL_TBL_DESCR')!.textContent = '2027 Summer'
  })
  await expect.poll(hint).toBe('')
  await saveAll(3, 'listing:public-2027-Summer:CSCE 1030')
  await expect.poll(async () => (await ui.spoken()).join()).toContain(askForCredits)
  const { course } = (await stored(context))['listing:public-2027-Summer:CSCE 1030']
  expect(course).toMatchObject({ credits: null, description: '' })
  expect(course.sections.some((s) => s.requirements)).toBe(false)
})

/** What myUNT's pages say about a request of theirs that is still running. */
type MyUnt = { loader?: { GetInProcess(): boolean } }

test('signed-out public myUNT class search', async () => {
  test.skip(process.env.LIVE_MYUNT !== '1', 'Opt-in check against the public registrar')
  test.setTimeout(85000)
  page.setDefaultTimeout(20000)
  const ui = injected(page)
  const wait = { timeout: 20000 }
  await page.goto('https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL')
  await page.getByText('Search for Classes', { exact: true }).first().click()
  await page.locator('a[id^="SSR_CSTRMCUR_VW_DESCR"]').first().click()
  await page.locator('#PTS_KEYWORDS3').fill('CSCE 1030')
  await page.locator('#PTS_SRCH_BTN').click()
  const title = page.locator('a[id^="PTS_LIST_TITLE"]').first()
  await title.waitFor()
  await expect.poll(() => ui.count(grades), wait).toBe(1)
  await ui.click(grades, wait)
  await expect.poll(ui.status, wait).toMatch(/^Grades from (Spring|Summer|Fall) \d{4} to /)
  await title.click()
  await page.locator('tr[id^="SSR_CLS_DTLS_VW"]').first().waitFor()
  const save = /^Save option \d+, sections? /
  await expect.poll(() => ui.count(save), wait).toBeGreaterThan(0)
  const units = page.locator('#SSR_CLSRCH_F_WK_UNITS_RANGE')
  if (!(await units.isVisible())) await page.locator('a#SSR_CLSRCH_F_WK_SSR_GROUP_BOX_3').click()
  await units.waitFor()
  const credits = Number(await units.innerText())
  const description = words(await page.locator('#SSR_CRSE_INFO_V_DESCRLONG').innerText())
  const hint = async () => (await ui.read('.hint'))[0]?.text
  await expect.poll(hint, wait).toContain(credits + ' credits')

  const links = page.locator('a[id^="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_"]:visible')
  const link = (await links.count()) > 1 ? links.nth(1) : links.first()
  const section = words(await link.innerText())
  // While a request of its own runs, myUNT ignores the next click.
  await page.waitForFunction(() => !(window as unknown as MyUnt).loader?.GetInProcess())
  await link.click()
  const modal = page.frameLocator('iframe[name^=ptModFrame]').first()
  await expect(modal.getByText('Class Information', { exact: true }).first()).toBeVisible(wait)
  await expect(modal.locator('#DERIVED_SSR_FL_SSR_SESSION_TRAN')).toHaveText(section, wait)
  await modal
    .locator('label:visible')
    .filter({ hasText: /^Class Details$/ })
    .first()
    .click()
  const mode = modal.locator('span[id^="DERIVED_SSR_FL_SSR_DTL_FIELD3$"]:visible').first()
  const displayedMode = words(await mode.innerText())
  await modal
    .locator('label:visible')
    .filter({ hasText: /^Enrollment Information$/ })
    .first()
    .click()
  // Every visible row of the requirements grid, joined as the parser joins them.
  const requirementRows = modal.locator(
    '[id$="divDERIVED_SSR_FL_SSR_GRP_EI"] span[id^="SSR_CLASSDT2_FL_SSR_CLASSDTL_DATA$"]:visible',
  )
  await requirementRows.first().waitFor()
  const requirementLines = (await requirementRows.allInnerTexts()).map(words).filter(Boolean)
  const requirementText = requirementLines.join(' ')
  // The script reads a change at once, and again at most a tenth of a second later.
  await page.waitForTimeout(300)
  await modal.locator('a[id="#ICCancel"]').click()
  await expect(page.locator('iframe[name^=ptModFrame]:visible')).toHaveCount(0, wait)

  // The grid as shown, read before saving.
  const shown = await page.evaluate(() => {
    const visible = (e: Element) => (e as HTMLElement).checkVisibility()
    const lines = (e: Element | null) =>
      ((e as HTMLElement | null)?.innerText ?? '').split('\n').map((t) => t.replace(/\s+/g, ' ').trim())
    const rows = [...document.querySelectorAll('tr[id^="SSR_CLS_DTLS_VW$"]')].filter(visible)
    const ranges = rows.map((row) =>
      [...row.querySelectorAll('span[id^="SSR_CLSRCH_F_WK_SSR_MTG_DT_LONG_"]')]
        .filter(visible)
        .flatMap(lines)
        .filter((t) => /^\d\d\/\d\d\/\d{4} - \d\d\/\d\d\/\d{4}$/.test(t)),
    )
    return {
      term: lines(document.getElementById('TERM_VAL_TBL_DESCR')).join(' '),
      rows: rows.length,
      components: rows.flatMap((row) =>
        [...row.querySelectorAll('a[id^="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_"]')]
          .filter(visible)
          .map((a) => lines(a).join(' ')),
      ),
      ranges: ranges.flat(),
      everyRow: ranges.every((r) => r.length > 0),
    }
  })
  const readable = await ui.count(save)
  const key = 'listing:public-' + shown.term.replace(' ', '-') + ':CSCE 1030'
  await saveAll(readable, key)
  const { term, course } = (await stored(context))[key]
  expect(term).toBe(shown.term)
  expect(course.credits).toBe(credits)
  expect(course.description).toBe(description)
  const openedSection = course.sections.find(
    (s) => section === 'Section ' + s.number + ' - Class Nbr ' + s.classNumber,
  )
  expect(openedSection).toBeDefined()
  expect(openedSection?.requirements).toBe(requirementText)
  expect(openedSection?.mode).toBe(
    displayedMode === 'Face to Face'
      ? 'In person'
      : displayedMode === '100-Percent Online Course'
        ? 'Online'
        : displayedMode,
  )
  expect(course.sections.filter((s) => s.requirements)).toHaveLength(1)
  // Each saved component is listed on the grid under the same section number, and a fully read
  // grid saves every listed component.
  const listed = new Map(
    shown.components.map((c) => {
      const [, number, classNumber] = /^Section (\S+) - Class Nbr (\d+)$/.exec(c) ?? []
      return [classNumber, number]
    }),
  )
  expect(course.sections.length).toBeGreaterThan(0)
  for (const s of course.sections) expect(listed.get(s.classNumber), s.classNumber).toBe(s.number)
  if (readable === shown.rows)
    expect(course.sections.map((s) => s.classNumber).sort()).toEqual([...listed.keys()].sort())
  // Saved dates come from ranges the grid shows, and a grid that shows ranges yields dated meetings.
  const iso = (date: string) => date.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$1-$2')
  const starts = shown.ranges.map((r) => iso(r.split(' - ')[0]))
  const ends = shown.ranges.map((r) => iso(r.split(' - ')[1]))
  const timed = course.sections.flatMap((s) => s.meetings)
  expect(timed.length).toBeGreaterThan(0)
  const dated = timed.filter((m) => m.starts !== null || m.ends !== null)
  for (const m of dated) {
    expect(starts).toContain(m.starts)
    expect(ends).toContain(m.ends)
  }
  expect(dated.length > 0).toBe(shown.ranges.length > 0)
  // When every row shows the same single range, each component owns or borrows it.
  if (shown.everyRow && new Set(shown.ranges).size === 1)
    for (const m of timed) expect([m.starts, m.ends]).toEqual([starts[0], ends[0]])
  test.info().annotations.push({
    type: 'checked',
    description: [
      new Date().toISOString().slice(0, 10),
      term,
      course.code,
      course.sections.length + ' sections',
      readable + ' of ' + shown.rows + ' options',
      dated.length + ' of ' + timed.length + ' meetings dated',
      requirementLines.length + ' requirement rows',
      'grid ranges ' + ([...new Set(shown.ranges)].join(', ') || 'none'),
    ].join(' · '),
  })

  const opened = context.waitForEvent('page')
  await ui.click('Open planner', wait)
  const planner = await opened
  await expect(planner.locator('.app-header .term-select')).toHaveText(/^(Spring|Summer|Fall) \d{4}/)
  await expect(planner.getByRole('button', { name: /^CSCE 1030 Computer Science I /i })).toBeVisible()
  await expect(planner.locator('.event').first()).toBeVisible()
  await planner.getByRole('button', { name: /^CSCE 1030 Computer Science I /i }).click()
  const drawer = planner.getByRole('dialog')
  await expect(drawer.locator('.requirement')).toContainText(requirementText)
  await expect(drawer.locator('.course-facts')).toContainText(description)
})
