import { expect, test } from '@playwright/test'
import type { BrowserContext, Page, Route } from '@playwright/test'
import { optionsPage, record, sampleInstructors, sampleOptions, sampleRecords } from './extension-pages'
import type { Option } from './extension-pages'
import { askForCredits, detail, injected, launch, serve, stored, workerOf } from './extension-tools'
import type { Capture } from '../shared/public'

// The class options page of myUNT, with invented instructors and grades.
const listing = 'listing:public-2027-Spring:CSCE 1030'
let context: BrowserContext
let page: Page
let ui: ReturnType<typeof injected>
/** What the extension asked the service for, without the address of the API. */
let requests: string[]
let answers: Record<string, (route: Route) => Promise<void> | void>

test.beforeEach(async () => {
  ;({ context, page } = await launch())
  ui = injected(page)
  requests = []
  answers = {
    '/grades': (route) => route.fulfill({ json: { records: sampleRecords, coverage: [] } }),
    '/instructors': (route) => route.fulfill({ json: { instructors: sampleInstructors } }),
  }
  await context.route('**/api/v1/**', (route) => {
    const { pathname, search } = new URL(route.request().url())
    const path = pathname.split('/api/v1')[1]
    requests.push(decodeURIComponent(path + search.replaceAll('+', ' ')))
    return answers[path]?.(route) ?? route.fulfill({ status: 404, json: {} })
  })
})
test.afterEach(async () => {
  await context?.close()
})

const open = (options?: Option[], code?: string, target = page) =>
  serve(target, detail, optionsPage(options, code))
const options = async (target = page) =>
  (await stored(target.context()))[listing]?.course.options.map((classes) => classes.join(' '))
const saveButtons = [
  'Save option 1, sections 400 and 301',
  'Save option 2, sections 400 and 302',
  'Save option 3, sections 001 and 303',
  'Save option 4, sections 002 and 304',
  'Save option 5, sections 003 and 305',
]
const [first, second, third, fourth] = saveButtons
const put = async (entries: object) =>
  (await workerOf(context)).evaluate((values) => chrome.storage.local.set(values), entries)
/** The table of instructors as it reads, one text for each row. */
const table = async () => (await ui.read('tbody tr')).map(({ text }) => text.replace(/\s+/g, ' ').trim())

test('says who teaches a course and how they graded, without a click', async () => {
  await open()
  await expect
    .poll(table)
    .toEqual([
      'Petra Anneliese Willowmere 3.50 29 Summer 2025 · 3.50 4 Reviews',
      'Linnea Foxgrove 2.91 153 Fall 2025 · 2.97 3 Reviews',
      'Maximiliana Theodora Featherstonehaugh-Winterbourne 2.69 111 Fall 2023 · 2.69 5 Reviews',
      'Ansel Reed Larkmoor 2.56 481 Fall 2025 · 2.61 1, 2 Reviews',
      'Tobin Merrowby 2.20 79 Fall 2025 · 2.20 4 Reviews',
      'Maren Dunhollow 4 Fall 2025 2, 3 Reviews',
      'Odell Brackwater No grades in this course yet · 3.44 GPA across 3 other courses 4, 5 Reviews',
      'Whole course 2.64 857 Fall 2025 · 2.61',
    ])
  // The service learns the course and the only listed instructor without grades in it.
  expect(requests).toEqual(['/grades?code=CSCE 1030', '/instructors?name=Odell Brackwater'])
  expect(await ui.status()).toBe('Grades from Fall 2023 to Fall 2025')
  // Each bar says in words what it shows.
  expect((await ui.roles('image')).map((bar) => bar.name)).toContain(
    'A 29.7%, B 24.9%, C 15.8%, D 7.1%, F 13.3%, W 9.1%',
  )
  const links = await ui.links()
  expect(links.filter((link) => link.text === 'Reviews')).toHaveLength(7)
  expect(links).toContainEqual({
    text: 'Reviews',
    href:
      'https://www.ratemyprofessors.com/search/professors?q=' +
      'Linnea%20Foxgrove%20University%20of%20North%20Texas',
    rel: 'noreferrer',
    target: '_blank',
  })
  expect(links.at(-1)).toMatchObject({
    text: 'Source: UNT public records',
    href: expect.stringMatching(/\/legal#grade-data$/),
  })
  expect((await ui.buttons(/^Options? \d/)).map(({ name }) => name).slice(0, 4)).toEqual([
    'Option 4 with Petra Anneliese Willowmere',
    'Option 3 with Linnea Foxgrove',
    'Option 5 with Maximiliana Theodora Featherstonehaugh-Winterbourne',
    'Options 1, 2 with Ansel Reed Larkmoor',
  ])
  // The browser shows a title when the pointer rests on one of these.
  const titled = `function () {
    return [...this.querySelectorAll('.options button, .links span, .parts span')].map((e) => e.title)
  }`
  expect(await ui.each<string>(titled)).toEqual(
    expect.arrayContaining([
      'Show option 3',
      'Options 1, 2. Show the first',
      'Reviews of Linnea Foxgrove on Rate My Professors',
      'W: withdrew',
      'Other: grades such as P, NP or I',
    ]),
  )
  // A title that says the same as the name is not read out after it.
  for (const role of ['link', 'image'])
    expect((await ui.roles(role)).map(({ description }) => description).join('')).toBe('')
  // Each option names the averages of its own instructors, in the order in which they are listed. The
  // column is too narrow for the number of students beside a name.
  expect((await ui.read('.people')).map(({ text }) => text.replace(/\s+/g, ' '))).toEqual([
    '2.56 GPA 481 students',
    'Larkmoor 2.56 GPA Dunhollow 4 students',
    'Foxgrove 2.91 GPA Dunhollow 4 students',
    'Merrowby 2.20 GPA Willowmere 3.50 GPA Brackwater 3.44 elsewhere',
    'Featherstonehaugh-Winterbourne 2.69 GPA Brackwater 3.44 elsewhere',
  ])
  expect((await ui.read('.campus')).map(({ text }) => text)).toEqual([
    'Discovery Park',
    'Discovery Park',
    'Discovery Park, Denton',
    'Discovery Park',
    'Denton, Discovery Park',
  ])
})

test('says that a long list has more options than the page shows', async () => {
  const long = (shown: number) => optionsPage(sampleOptions.slice(0, shown), undefined, undefined, 5)
  const caption = async () => (await ui.read('.caption b')).map(({ text }) => text)
  const note = 'Select “Display 2 More” under the list to see the rest'
  await serve(page, detail, long(3))
  await expect.poll(ui.spoken).toContain('0 of 5 options saved')
  expect(await ui.spoken()).toContain(note)
  expect(await caption()).toEqual(['3 instructors in the 3 options shown'])
  expect(await ui.count('Save all')).toBe(0)
  await ui.click('Save all shown')
  await expect.poll(async () => (await options())?.length).toBe(3)
  await expect.poll(ui.spoken).toContain('3 of 5 options saved')

  // With all of them on the page, the ones saved before stay and the rest can follow.
  await serve(page, detail, long(5))
  await expect.poll(ui.spoken).toContain('3 of 5 options saved')
  expect(await ui.spoken()).not.toContain(note)
  expect(await caption()).toEqual(['7 instructors'])
  await ui.click('Save all')
  await expect.poll(async () => (await options())?.length).toBe(5)

  // The first part alone still counts what is saved of the rest.
  await serve(page, detail, long(3))
  await expect.poll(ui.spoken).toContain('5 of 5 options saved')
})

test('leads from an instructor to the options with their classes', async () => {
  // A list of 28 options with the shortest name last, as a large course can have.
  const { parts } = sampleOptions[0]
  const many = Array.from({ length: 28 }, (_, i) => ({
    parts: parts.map((one, k) => ({
      ...one,
      classNumber: 91000 + 2 * i + k,
      number: String(100 + 100 * k + i),
      instructors: [i > 25 ? 'Merrowby,Tobin' : i % 9 === 4 ? 'Foxgrove,Linnea' : 'Larkmoor,Ansel Reed'],
    })),
  }))
  await open(many)
  await expect
    .poll(table)
    .toEqual([
      'Linnea Foxgrove 2.91 153 Fall 2025 · 2.97 5, 14, 23 Reviews',
      'Ansel Reed Larkmoor 2.56 481 Fall 2025 · 2.61 1–4, 6–13, 15–22, 24–26 Reviews',
      'Tobin Merrowby 2.20 79 Fall 2025 · 2.20 27, 28 Reviews',
      'Whole course 2.64 857 Fall 2025 · 2.61',
    ])
  expect((await ui.read('.caption b')).map(({ text }) => text)).toEqual(['3 instructors'])
  const row = page.locator('tr[id$="_row_26"]')
  await expect(row).not.toBeInViewport()
  await ui.click('Options 27, 28 with Tobin Merrowby')
  await expect(row).toBeInViewport({ ratio: 1 })
  // The keyboard goes on from there, and a ring tells the option from the ones around it.
  expect((await ui.state('Save option 27, sections 126 and 226'))?.focused).toBe(true)
  const ringed = `function () {
    return [...this.querySelectorAll('.save')]
      .filter((e) => getComputedStyle(e).outlineStyle === 'solid')
      .map((e) => e.getAttribute('aria-label'))
  }`
  await expect.poll(() => ui.each(ringed)).toEqual(['Save option 27, sections 126 and 226'])
  await row.locator('td').nth(1).click()
  await expect.poll(() => ui.each(ringed)).toEqual([])
  expect(await table()).toHaveLength(4)
})

test('keeps what a student opened while myUNT redraws the page', async () => {
  await open()
  await expect.poll(async () => (await table()).length).toBe(8)
  await ui.click('Linnea Foxgrove')
  await ui.click('Odell Brackwater')
  await ui.click('Whole course')
  const opened = [
    'Fall 2025 2.97 75',
    'Spring 2024 2.85 78',
    'CSCE 2100 Foundations of Computing 3.44 50 Fall 2025',
    'CSCE 3110 Data Structures and Algorithms 3.36 37 Spring 2025',
    'CSCE 4430 Programming Languages 3.67 15 Fall 2024',
  ]
  await expect.poll(table).toEqual(expect.arrayContaining(opened))
  const before = await table()
  expect(await ui.state('Linnea Foxgrove')).toMatchObject({ expanded: true, focused: false })

  // Course Information expands, a class opens in a frame, and myUNT draws the grid again.
  await page.evaluate(() => {
    const heading = document.querySelector('[aria-expanded]')!
    heading.setAttribute('aria-expanded', 'true')
    document.querySelector('[hidden]')!.removeAttribute('hidden')
  })
  await expect.poll(async () => (await ui.read('.hint'))[0].text).toContain('3 credits')
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.name = 'ptModFrame_0'
    document.body.append(frame)
  })
  const redraw = (keep: boolean) =>
    page.evaluate((keep) => {
      const grid = document.getElementById('win4divSSR_CLS_DTLS_VW$0')!
      const copy = grid.cloneNode(true) as HTMLElement
      for (const e of copy.querySelectorAll('*')) if (e.localName.startsWith('unt-planner-')) e.remove()
      const above = grid.parentElement!
      if (keep) return grid.replaceWith(copy)
      // For a moment there is neither a grid nor a panel.
      above.replaceChildren()
      setTimeout(() => above.append(copy), 250)
    }, keep)
  for (const keep of [true, false]) {
    await redraw(keep)
    await page.waitForTimeout(400)
    await expect.poll(async () => await ui.count(/^Save option /)).toBe(5)
    expect(await table()).toEqual(before)
  }
  // Nothing of it was asked for again.
  expect(requests).toHaveLength(2)
  await ui.click('Linnea Foxgrove')
  await expect.poll(table).not.toContain('Fall 2025 2.97 75')
})

test('saves and removes single options at once', async () => {
  await open()
  await expect.poll(() => ui.count(/^Save option /)).toBe(5)
  expect((await ui.buttons(/^Save option /)).map((button) => button.name)).toEqual(saveButtons)
  await ui.click(third)
  await expect.poll(ui.spoken).toContain('1 of 5 options saved')
  await expect.poll(options).toEqual(['90002 90013'])
  await ui.click(first)
  await expect.poll(async () => (await options())?.length).toBe(2)
  expect((await ui.buttons(/^Save option /)).map((button) => button.pressed)).toEqual([
    true,
    false,
    true,
    false,
    false,
  ])
  const titles = 'function () { return [...this.querySelectorAll(".save")].map((e) => e.title) }'
  expect(await ui.each(titles)).toEqual(['Select to remove', '', 'Select to remove', '', ''])
  const { course } = (await stored(context))[listing]
  expect(course.sections.map((s) => s.number)).toEqual(['001', '301', '303', '400'])

  const popup = await context.newPage()
  await popup.goto(new URL('popup.html', (await workerOf(context)).url()).href)
  const row = popup.locator('.course')
  await expect(row).toHaveText(/^CSCE 1030 · Spring 2027\s*2 options/)

  // The planner opens at the course. Its plan goes with the last option, as the popup's Remove does it.
  const opening = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opening
  await expect(planner).toHaveURL(/\?term=public-2027-Spring&add=CSCE\+1030|\/index\.html$/)
  await expect
    .poll(async () => Object.keys(await stored(context)))
    .toContain('planner:v1:public-2027-Spring')
  await planner.close()
  await page.bringToFront()
  await ui.click(third)
  await expect.poll(options).toEqual(['90001 90011'])
  await popup.reload()
  await expect(row).toHaveText(/ 2027\s*1 option(?!s)/)
  await ui.click(first)
  await expect.poll(ui.spoken).toContain('0 of 5 options saved')
  // Only the term that the planner showed last stays.
  await expect.poll(async () => Object.keys(await stored(context))).toEqual(['planner:term'])
  await popup.reload()
  await expect(row).toHaveCount(0)
})

test('takes a double click for one and keeps the last of quick clicks', async () => {
  await open()
  await expect.poll(() => ui.count(second)).toBe(1)
  await ui.click(second, { clickCount: 2 })
  await expect.poll(options).toEqual(['90001 90012'])
  expect((await ui.state(second))?.pressed).toBe(true)
  // Three clicks with pauses too short for storage to answer in between.
  for (const name of [third, second, first]) await ui.click(name)
  await expect.poll(options).toEqual(['90002 90013', '90001 90011'])
  await page.waitForTimeout(700)
  await ui.click('Save all')
  await ui.click('Remove all')
  await ui.click('Confirm')
  await expect.poll(options).toBeUndefined()
  await expect.poll(ui.spoken).toContain('0 of 5 options saved')
})

test('removes all options of a course only with a second click', async () => {
  await open()
  await ui.click('Save all')
  await expect.poll(async () => (await options())?.length).toBe(5)
  await ui.click('Remove all', { clickCount: 2 })
  await expect.poll(() => ui.count('Confirm')).toBe(1)
  // Going on to something else takes the question back.
  await page.getByText('Class Selection').click()
  await expect.poll(() => ui.count('Remove all')).toBe(1)
  await ui.click('Remove all')
  await page.keyboard.press('Tab')
  await expect.poll(() => ui.count('Remove all')).toBe(1)
  expect(await ui.count('Confirm')).toBe(0)
  await page.waitForTimeout(300)
  expect(await options()).toHaveLength(5)
  expect(await ui.spoken()).toContain('5 of 5 options saved')
  await ui.click('Remove all')
  await ui.click('Confirm')
  await expect.poll(options).toBeUndefined()
})

test('keeps two tabs of one course in step', async () => {
  const other = await context.newPage()
  const there = injected(other)
  await open()
  await open(undefined, undefined, other)
  await expect.poll(() => there.count(first)).toBe(1)
  await expect.poll(() => ui.count(first)).toBe(1)
  await Promise.all([ui.click(first), there.click(second)])
  await expect.poll(async () => (await options())?.length).toBe(2)
  // Chromium slows a tab in the background, on Linux by many seconds.
  await page.bringToFront()
  await expect.poll(ui.spoken).toContain('2 of 5 options saved')
  await other.bringToFront()
  await expect.poll(there.spoken).toContain('2 of 5 options saved')
  await there.click('Remove all')
  await there.click('Confirm')
  await page.bringToFront()
  await expect.poll(ui.spoken).toContain('0 of 5 options saved')
  expect(await options()).toBeUndefined()
})

test('keeps newer seats from a tab that was read before', async () => {
  const other = await context.newPage()
  const there = injected(other)
  await open()
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  // The other tab shows fewer seats in a class of the third option by now.
  const full = structuredClone(sampleOptions)
  full[2].parts[0].seats = 'Open Seats 1 of 60'
  await open(full, undefined, other)
  await expect.poll(() => there.count(third)).toBe(1)
  await there.click(third)
  const seats = async () =>
    (await stored(context))[listing]?.course.sections.find((s) => s.number === '001')?.seats
  await expect.poll(seats).toBe(1)

  // Saving in the first tab dates the listing back to its reading, which must not make its seats count.
  await ui.click(fourth)
  await expect.poll(async () => (await options())?.length).toBe(2)
  await page.evaluate(() => {
    document.querySelector('[aria-expanded]')!.setAttribute('aria-expanded', 'true')
    document.querySelector('[hidden]')!.removeAttribute('hidden')
  })
  await expect.poll(async () => (await stored(context))[listing].course.credits).toBe(3)
  expect(await seats()).toBe(1)
  // It does count once the page itself shows another number.
  await page.evaluate(() => {
    for (const e of document.querySelectorAll('span[id*="DESCR50_1"]'))
      if (e.closest('tr')!.textContent!.includes('Section 001')) e.textContent = 'Open Seats 3 of 60'
  })
  await expect.poll(seats).toBe(3)
})

test('compares and explains more options than one listing can hold', async () => {
  const [{ parts }] = sampleOptions
  const many = Array.from({ length: 139 }, (_, i) => ({
    parts: [parts[0], { ...parts[1], number: String(501 + i), classNumber: 91001 + i }],
  }))
  await open(sampleOptions)
  await ui.click(first)
  await expect.poll(options).toEqual(['90001 90011'])
  const base = (await stored(context))[listing]
  await put(other('MATH 1710', base, [1, 660, 710]))
  await open(many)
  // Reading so many pieces through the accessibility tree would take seconds.
  const drawn = () =>
    ui.each<string>(
      'function () { return [...this.querySelectorAll("[data-text]")].map((e) => e.dataset.text) }',
    )
  const overlaps = async () => (await drawn()).filter((text) => text === 'Overlaps MATH 1710').length
  await expect.poll(overlaps).toBe(139)
  expect(await drawn()).toContain('0 of 139 options saved, plus 1 not listed')
  const limit = 'A course can have up to 120 saved options.'
  await ui.click('Save all')
  await expect.poll(drawn).toContain(limit)
  expect(await options()).toEqual(['90001 90011'])
  // Single options can still be saved at any place of the page.
  await ui.click('Save option 139, sections 400 and 639')
  await expect.poll(async () => (await options())?.length).toBe(2)
  expect(await drawn()).not.toContain(limit)
})

test('leaves saved options alone that a filter of myUNT hides', async () => {
  await open()
  await ui.click(first)
  await ui.click(third)
  await expect.poll(async () => (await options())?.length).toBe(2)
  await open(sampleOptions.slice(2))
  await expect.poll(ui.spoken).toContain('1 of 3 options saved, plus 1 not listed')
  await ui.click('Save option 2, sections 002 and 304')
  await expect.poll(ui.spoken).toContain('2 of 3 options saved, plus 1 not listed')
  await expect
    .poll(async () => (await options())?.sort())
    .toEqual(['90001 90011', '90002 90013', '90003 90014'])
})

test('says so when Chrome cannot save, and keeps what was saved', async () => {
  await open()
  await ui.click(first)
  await expect.poll(options).toEqual(['90001 90011'])
  // Chrome gives an extension ten megabytes.
  const free = await (
    await workerOf(context)
  ).evaluate(async () => chrome.storage.local.QUOTA_BYTES - (await chrome.storage.local.getBytesInUse()))
  await put({ filler: 'x'.repeat(free - 100) })
  await ui.click(third)
  await expect.poll(ui.spoken).toContain('Could not save this. Try again.')
  await expect.poll(ui.spoken).toContain('1 of 5 options saved')
  expect(await options()).toEqual(['90001 90011'])
  // The message has the place of the note, which is as faint as the text that only keeps a size.
  const color = `function () {
    return [...this.querySelectorAll('.notes > .hint')].map((e) => getComputedStyle(e).color)
  }`
  expect(await ui.each(color)).toEqual(['rgba(0, 0, 0, 0.004)'])
  // The panel can be far above, so the option says it too, until the next click.
  const beside = () =>
    ui.each('function () { return [...this.querySelectorAll(".fits span")].map((e) => e.dataset.text) }')
  const reason = expect.stringMatching(/could not save this/i)
  expect(await beside()).toEqual(['', '', reason, '', ''])
  expect((await ui.state(third))?.description).toEqual(reason)
  await ui.click(fourth)
  await expect.poll(beside).toEqual(['', '', '', reason, ''])
  await (await workerOf(context)).evaluate(() => chrome.storage.local.remove('filler'))
  await ui.click(third)
  await expect.poll(async () => (await options())?.length).toBe(2)
  expect(await beside()).toEqual(['', '', '', '', ''])
  await expect.poll(ui.spoken).not.toContain('Could not save this. Try again.')
})

test('updates the seats of saved options by itself, with an honest date', async () => {
  await open()
  await ui.click(first)
  await ui.click(third)
  await expect.poll(async () => (await options())?.length).toBe(2)
  const saved = (await stored(context))[listing]
  const old = structuredClone(saved)
  old.collected = '2026-11-02T18:00:00.000Z'
  for (const section of old.course.sections) section.seats = 1
  await put({ [listing]: old })
  const seats = async () =>
    Object.fromEntries((await stored(context))[listing].course.sections.map((s) => [s.number, s.seats]))

  // Only the third option is on the page, so the date stays that of the other one.
  await open(sampleOptions.slice(2))
  await expect.poll(seats).toEqual({ '001': 12, '303': 5, '301': 1, '400': 1 })
  expect((await stored(context))[listing].collected).toBe(old.collected)
  await expect.poll(ui.spoken).toContain(askForCredits + ' Seats as of 11/02/2026')

  const before = Date.now()
  await open()
  await expect.poll(seats).toEqual({ '001': 12, '303': 5, '301': 5, '400': 12 })
  expect(Date.parse((await stored(context))[listing].collected)).toBeGreaterThan(before - 5000)
  expect((await options())?.length).toBe(2)
})

/** A saved listing with one class that meets as given, in the form of the page's own. */
function other(code: string, base: Capture, ...meetings: [day: number, start: number, end: number][]) {
  const [section] = base.course.sections.filter((s) => s.meetings.length)
  const sections = meetings.map(([day, start, end], i) => ({
    ...section,
    classNumber: String(70001 + i),
    number: String(101 + i),
    meetings: [{ ...section.meetings[0], day, start, end }],
  }))
  const course = { ...base.course, code, sections, options: sections.map((s) => [s.classNumber]) }
  return { ['listing:public-2027-Spring:' + code]: { ...base, course } }
}

test('says how each option fits the other saved courses', async () => {
  await open()
  await ui.click(first)
  await expect.poll(options).toEqual(['90001 90011'])
  const fits = async () => (await ui.read('.fits span')).length
  expect(await fits()).toBe(5)
  const said = async () =>
    (await ui.spoken()).filter((text) => /^(Fits|Overlaps|Some overlap)/.test(text))
  // The course itself is not one of the others.
  expect(await said()).toEqual([])
  const base = (await stored(context))[listing]
  await put(other('MATH 1710', base, [1, 660, 710]))
  await expect
    .poll(said)
    .toEqual([
      'Overlaps MATH 1710',
      'Fits your saved courses',
      'Fits your saved courses',
      'Fits your saved courses',
      'Overlaps MATH 1710',
    ])
  // A screen reader hears it with the button that saves the option.
  expect((await ui.state(first))?.description).toBe('Overlaps MATH 1710')
  await put(other('PHYS 1710', base, [5, 600, 660], [5, 900, 950]))
  await expect
    .poll(said)
    .toEqual([
      'Overlaps MATH 1710',
      'Fits your saved courses',
      'Overlaps some PHYS 1710 options',
      'Fits your saved courses',
      'Overlaps MATH 1710',
    ])
  // It follows a change that the student makes elsewhere, such as in the popup.
  const popup = await context.newPage()
  await popup.goto(new URL('popup.html', (await workerOf(context)).url()).href)
  for (const code of ['MATH 1710', 'PHYS 1710']) {
    await popup.getByRole('button', { name: 'Remove ' + code }).click()
    await popup.getByRole('button', { name: 'Confirm removing ' + code }).click()
  }
  await expect.poll(said).toEqual([])
  expect(requests.join()).not.toMatch(/MATH|PHYS/)
})

test('never keeps the student’s own part of a class’s status', async () => {
  await open()
  await expect(page.getByText('Open / Enrolled')).toBeVisible()
  await ui.click(second)
  await expect.poll(options).toEqual(['90001 90012'])
  const saved = (await stored(context))[listing]
  expect(new Set(saved.course.sections.map((s) => s.status))).toEqual(new Set(['Open']))
  expect(JSON.stringify(saved)).not.toMatch(/enrolled/i)
  expect((await ui.spoken()).join(' ') + requests.join(' ')).not.toMatch(/enrolled/i)
})

test('says why grades are missing and asks again on request', async () => {
  const problem = (status: number) => (route: Route) => route.fulfill({ status, json: {} })
  const grades = answers['/grades']
  const state = async () => (await ui.status()).split('\n').at(-1)
  answers['/grades'] = problem(429)
  await open()
  await expect.poll(state).toBe('Grades are busy right now. Try again in a minute.')
  // The instructors stay listed with their reviews, and options can be saved.
  expect((await table())[0]).toBe('Ansel Reed Larkmoor 1, 2 Reviews')
  expect(await table()).toHaveLength(8)
  await ui.click(first)
  await expect.poll(options).toEqual(['90001 90011'])
  const asked = requests.length
  // Redrawing the page does not ask a troubled service again.
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => document.querySelector('.above')!.append('.'))
    await page.waitForTimeout(150)
  }
  expect(requests).toHaveLength(asked)
  for (const [answer, message] of [
    [problem(503), 'Grades are unavailable right now. Try again in a few minutes.'],
    [
      (route: Route) => route.fulfill({ json: { grades: [] } }),
      'Update UNT Registration Plus to see grades.',
    ],
  ] as const) {
    answers['/grades'] = answer
    await ui.click('Try again')
    await expect.poll(state).toBe(message)
  }
  expect((await ui.links()).map((l) => [l.text, l.href])).toContainEqual([
    'How to update',
    expect.stringMatching(/\/support#update$/),
  ])
  await context.setOffline(true)
  answers['/grades'] = (route) => route.abort()
  await ui.click('Try again')
  await expect.poll(state).toBe('You are offline. Reconnect, then try again.')
  await context.setOffline(false)

  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  answers['/grades'] = async (route) => {
    await held
    await grades(route)
  }
  await ui.click('Try again')
  await expect.poll(state).toBe('Loading grades')
  release()
  await expect.poll(state).toBe('Grades from Fall 2023 to Fall 2025')
  await expect.poll(() => ui.count('Try again')).toBe(0)
})

test('says when the grades include those under an earlier code of the course', async () => {
  const line = 'Includes grades from when this course was SAMP 1030.'
  await open()
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  expect(await ui.spoken()).not.toContain(line)
  answers['/grades'] = (route) =>
    route.fulfill({ json: { records: sampleRecords, coverage: [], formerCode: 'SAMP 1030' } })
  await open(sampleOptions, 'CSCE 1035')
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  expect(await ui.spoken()).toContain(line)
})

test('leaves the other courses out with a service that does not know them', async () => {
  answers['/instructors'] = (route) => route.fulfill({ status: 404, json: {} })
  await open()
  await expect.poll(table).toContain('Odell Brackwater No grades in this course yet 4, 5 Reviews')
  expect(await ui.status()).toBe('Grades from Fall 2023 to Fall 2025')
  answers['/grades'] = (route) => route.fulfill({ json: { records: [], coverage: [] } })
  await open(sampleOptions, 'CSCE 1035')
  await expect.poll(ui.status).toBe('No grades for CSCE 1035 yet.')
  expect((await table()).at(-1)).toBe('Whole course No grades yet')
})

test('shows averages and the first Save button as a course opens', async () => {
  // A course with eleven instructors, as many large ones have.
  const names = Array.from({ length: 11 }, (_, i) => 'Petra Willowmere ' + 'ABCDEFGHIJK'[i])
  answers['/grades'] = (route) =>
    route.fulfill({
      json: {
        records: names.map((name, i) => record('2025 Fall', name, 20 + i, 10, 5)),
        coverage: [],
      },
    })
  const [{ parts }] = sampleOptions
  const course = names.map((name, i) => ({
    parts: [
      {
        ...parts[1],
        classNumber: 91000 + i,
        number: String(301 + i),
        instructors: [name.replace(/(.*) (.*)/, '$2,$1')],
      },
    ],
  }))
  /** The averages in view above the row of the whole course, and whether the first Save button is. */
  const look = async () => {
    const [averages] = await ui.each<number>(`function () {
      const whole = this.querySelector('.whole td')
      if (!whole) return []
      const end = whole.getBoundingClientRect().top
      const averages = [...this.querySelectorAll('tbody:not(.whole) td.gpa')]
      const middles = averages.map((e) => e.getBoundingClientRect()).map((r) => (r.top + r.bottom) / 2)
      return [middles.filter((middle) => middle < end).length]
    }`)
    const [save] = await ui.each<boolean>(`function () {
      const end = document.querySelector('.main').getBoundingClientRect().bottom
      return [...this.querySelectorAll('.save')].map((e) => e.getBoundingClientRect().bottom <= end)
    }`)
    return { averages, save }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  // A list that goes on has one more note above it.
  for (const total of [46, 11]) {
    await serve(page, detail, optionsPage(course, undefined, undefined, total))
    await expect.poll(ui.status).toBe('Grades from Fall 2025')
    // myUNT's column names are this high at every width.
    await page.addStyleTag({ content: 'th { height: 51px; padding-block: 0; white-space: nowrap }' })
    expect(await look(), total + ' options').toEqual({ averages: 2, save: true })
  }
  // In a wide window myUNT has 58 pixels more above the first option and keeps 20 free below its page.
  await page.addStyleTag({ content: '.body { height: calc(100vh - 174px); margin-top: 58px }' })
  for (const [width, height, averages] of [
    [1366, 768, 4],
    [1280, 800, 5],
    [1024, 768, 4],
  ]) {
    await page.setViewportSize({ width, height })
    expect(await look(), width + ' px').toEqual({ averages, save: true })
  }
  // An opened row has more room, and so has a high window.
  await ui.click('Petra Willowmere A')
  await expect.poll(async () => (await look()).averages).toBeGreaterThan(10)
  await ui.click('Petra Willowmere A')
  await page.setViewportSize({ width: 1280, height: 1000 })
  expect((await look()).averages).toBeGreaterThan(9)
})

for (const width of [1366, 1024, 390])
  test(`lines up with myUNT’s grid and moves nothing at ${width} px`, async () => {
    await page.setViewportSize({ width, height: 900 })
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const { '/grades': grades, '/instructors': instructors } = answers
    answers['/grades'] = async (route) => {
      await held
      await grades(route)
    }
    answers['/instructors'] = instructors
    /** Where the cells of the grid and the lines in them are. */
    const places = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('th, td, [data-line]')].map((e) => {
          const { x, y, width, height } = e.getBoundingClientRect()
          return [x, y, width, height].map(Math.round).join(' ')
        }),
      )
    await open()
    await expect.poll(() => ui.count(/^Save option /)).toBe(5)
    const before = await places()
    release()
    await expect.poll(async () => (await table()).join()).toContain('3.44 GPA across 3 other courses')
    expect(await places()).toEqual(before)

    // A lecture and its lab stand on the same lines in every cell of their row.
    const lines = await page.evaluate(() =>
      [...document.querySelectorAll('tbody tr')].flatMap((row) =>
        [0, 1].map(
          (line) =>
            new Set(
              [...row.querySelectorAll(`[data-line="${line}"]`)].map((part) =>
                Math.round(part.getBoundingClientRect().top),
              ),
            ).size,
        ),
      ),
    )
    expect(lines).toEqual(Array(10).fill(1))
    // The panel is as wide as the page's column and scrolls nothing sideways.
    expect(
      await page.evaluate(() => {
        const main = document.querySelector('.main')!
        const grid = document.getElementById('win4divSSR_CLS_DTLS_VW$0')!
        const panel = grid.previousElementSibling!.getBoundingClientRect()
        return [
          panel.left - 15 - main.getBoundingClientRect().left,
          main.getBoundingClientRect().right - 15 - panel.right >= 0,
        ]
      }),
    ).toEqual([0, true])
    const wide = await ui.each<number>(
      'function () { return [...this.querySelectorAll(".panel, .scroll, .cell, .cell button")].map((e) => e.scrollWidth - e.clientWidth) }',
    )
    expect(Math.max(...wide)).toBe(0)
  })

test('shows the whole note about an instructor who teaches an option alone', async () => {
  const taught = {
    'Brackwater,Odell': '3.44 GPA other courses',
    'Hollis,Imre': 'last taught Summer 2018',
    'Vance,Ottilie': 'no grades yet',
    'Reyes,Corin': '3.33 GPA 1,500 students',
  }
  const records = [
    { ...record('2018 Summer', 'Imre Hollis', 20, 10, 5), source: 'An older release' },
    record('2025 Fall', 'Corin Reyes', 750, 500, 250),
  ]
  answers['/grades'] = (route) => route.fulfill({ json: { records, coverage: [] } })
  const [{ parts }] = sampleOptions
  await open(
    Object.keys(taught).map((name, i) => ({
      parts: [{ ...parts[1], classNumber: 91000 + i, number: String(301 + i), instructors: [name] }],
    })),
  )
  await expect.poll(ui.status).toMatch(/^Grades from /)
  const notes = async () =>
    (await ui.read('.people li')).map(({ text }) => text.replace(/\s+/g, ' ').replace('· ', '').trim())
  await expect.poll(notes).toEqual(Object.values(taught))
  for (const width of [1440, 1366, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    const hidden = await ui.each<number>(
      `function () {
        return [...this.querySelectorAll('.people li')].map((e) =>
          Math.max(e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight))
      }`,
    )
    expect(hidden, width + ' px').toEqual([0, 0, 0, 0])
  }
})

test('gives a name the same room before and after its grades arrive', async () => {
  // One narrow letter more each time, so some name just fits on its line, whatever the font.
  const names = Array.from({ length: 40 }, (_, i) => 'Petra Anneliese W' + 'i'.repeat(i))
  const instructors = names.map((name) => name.replace(/(.*) (.*)/, '$2,$1'))
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  answers['/grades'] = async (route) => {
    await held
    const records = names.map((name, i) => record('2025 Fall', name, 20 + i, 10, 5))
    await route.fulfill({ json: { records, coverage: [] } })
  }
  const heights = async () =>
    Object.fromEntries(
      await ui.each<[string, number]>(
        'function () { return [...this.querySelectorAll("td.name")].map((e) => [e.textContent, e.offsetHeight]) }',
      ),
    )
  await page.setViewportSize({ width: 1366, height: 900 })
  await open([{ parts: [{ ...sampleOptions[2].parts[0], instructors }] }])
  await expect.poll(async () => Object.keys(await heights()).length).toBe(names.length + 1)
  const before = await heights()
  // Some of the names need a second line and others do not.
  expect(new Set(names.map((name) => before[name])).size).toBe(2)
  release()
  await expect.poll(ui.status).toBe('Grades from Fall 2025')
  expect(await heights()).toEqual(before)
})

/**
 * How far myUNT's own page moved without the student's input, as the browser measures it. It names no
 * element for what moves inside a piece, such as the instructors once their averages order them.
 */
const watchShifts = `<script>
  window.moves = []
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      if (entry.sources.some((source) => source.node)) window.moves.push(entry.value)
  }).observe({ type: 'layout-shift', buffered: true })
</script>`
const moves = () =>
  page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return (window as unknown as { moves: number[] }).moves
  })

for (const width of [1366, 1024, 390])
  test(`moves the page at most once, as it opens, at ${width} px`, async () => {
    await page.setViewportSize({ width, height: 768 })
    const body = optionsPage().replace('</head>', watchShifts + '</head>')
    await serve(page, detail, body)
    await expect.poll(async () => (await table()).join()).toContain('3.44 GPA across 3 other courses')
    // A slow computer paints the page before all of it has been read, which the extension waits for. All
    // of its pieces then come together, and neither the grades nor anything else moves the page again.
    expect((await moves()).length).toBeLessThanOrEqual(1)

    // Signed out, myUNT loads the grid after its page and shows it with the change of a style, right
    // after other changes. By then the extension is ready and has its place from the first paint on.
    await serve(
      page,
      detail,
      body.replace(
        '</body>',
        `<script>
          const box = document.querySelector('.ps_detail-group')
          const grid = document.getElementById('win4divSSR_CLS_DTLS_VW$0')
          grid.remove()
          addEventListener('load', async () => {
            const wait = (time) => new Promise((resolve) => setTimeout(resolve, time))
            await wait(500)
            window.moves = []
            grid.style.display = 'none'
            box.append(grid)
            await wait(40)
            grid.style.display = ''
          })
        </script></body>`,
      ),
    )
    await expect.poll(async () => (await table()).join()).toContain('3.44 GPA across 3 other courses')
    expect(await moves()).toEqual([])
  })
