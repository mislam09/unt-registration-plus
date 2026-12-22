import { expect, test } from '@playwright/test'
import type { BrowserContext, Page, Route } from '@playwright/test'
import {
  optionsPage,
  resultsPage,
  sampleCourses,
  sampleRecords,
  sampleSummaries,
} from './extension-pages'
import { detail, injected, launch, search, serve, stored, workerOf } from './extension-tools'

// The search results of myUNT with fifty courses, and invented instructors and grades.
let context: BrowserContext
let page: Page
let ui: ReturnType<typeof injected>
/** The addresses that the extension asked the service for, after the API's own. */
let requests: URL[]
let summary: (route: Route) => Promise<void> | void

test.beforeEach(async () => {
  ;({ context, page } = await launch())
  ui = injected(page)
  requests = []
  summary = (route) => {
    const codes = new URL(route.request().url()).searchParams.getAll('code')
    return route.fulfill({
      json: { courses: sampleSummaries.filter((course) => codes.includes(course.code)) },
    })
  }
  await context.route('**/api/v1/grades**', (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    return url.pathname.endsWith('/summary')
      ? summary(route)
      : route.fulfill({ json: { records: sampleRecords, coverage: [] } })
  })
})
test.afterEach(async () => {
  await context?.close()
})

const open = (courses = sampleCourses) => serve(page, search, resultsPage(courses))
const texts = async (selector: string) =>
  (await ui.read(selector)).map(({ text }) => text.replace(/\s+/g, ' ').trim())
const opened = () => page.evaluate(() => (window as unknown as { opened: string[] }).opened)
const listed = (from = requests) => from.flatMap((url) => url.searchParams.getAll('code'))

test('shows the grades and latest instructors of every listed course without a click', async () => {
  await open()
  await expect.poll(async () => (await texts('.figures')).filter(Boolean).length).toBe(50)
  // One request covers the whole list and names nothing but its courses.
  expect(requests).toHaveLength(1)
  expect(listed()).toEqual(sampleCourses.map(([code]) => code))
  expect([...new Set(requests[0].searchParams.keys())]).toEqual(['code'])
  const figures = await texts('.figures')
  expect(figures.slice(0, 6)).toEqual([
    '2.81 average GPA · 124 students',
    '2.87 average GPA · 142 students',
    '2.91 average GPA · 160 students',
    '4 students',
    '2.97 average GPA · 196 students',
    '98% passed (P) · 444 students',
  ])
  expect(figures.filter((text) => text === 'No grades yet')).toHaveLength(7)
  expect((await texts('.lately'))[2]).toBe(
    'Taught recently: Merrowby 3.11 Willowmere 3.08 Featherstonehaugh-Winterbourne 3.06 2 more',
  )
  // "Taught recently" names nobody whose own last class is years ago, and only counts them.
  expect((await texts('.lately')).slice(0, 2)).toEqual(['', 'Taught recently: Foxgrove 3.00 2 more'])
  // A course that was last taught years ago says when, and names who did.
  expect((await texts('.lately'))[4]).toBe(
    'Last taught Fall 2018 Featherstonehaugh-Winterbourne 3.27 Dunhollow 2.82 3 more',
  )
  expect((await ui.roles('image'))[0].name).toBe('A 32.3%, B 28.2%, C 17.7%, D 4.8%, F 7.3%, W 9.7%')
  // A course without grades has nothing to open.
  expect(await ui.count(/^Grades for /)).toBe(43)
  expect(await ui.count('Grades for ' + sampleCourses[6][0])).toBe(0)

  // Nothing is asked for twice when myUNT draws the list again, and only new courses when it grows.
  const again = (courses: typeof sampleCourses) =>
    page.evaluate((html) => {
      const list = new DOMParser().parseFromString(html, 'text/html').querySelector('ul')!
      document.querySelector('ul')!.replaceWith(document.adoptNode(list))
    }, resultsPage(courses))
  await again(sampleCourses)
  await expect.poll(async () => (await texts('.figures')).filter(Boolean).length).toBe(50)
  await again([...sampleCourses.slice(0, 3), ['SAMP 1000', 'Sample course']])
  await expect.poll(async () => (await texts('.figures')).at(-1)).toBe('No grades yet')
  expect(listed(requests.slice(1))).toEqual(['SAMP 1000'])
  expect(await texts('.figures')).toHaveLength(4)
})

test('opens the grades by instructor under a course without opening the course', async () => {
  await open()
  const grades = 'Grades for CSCE 1025'
  await ui.click(grades)
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  expect(listed(requests.slice(1))).toEqual(['CSCE 1025'])
  // They taught it before, which says nothing about the term that the student looks at.
  expect(await ui.spoken()).toContain('Open the course to see who teaches it this term.')
  // Everyone who taught the course alone is listed, without the names being asked for.
  const rows = await texts('tbody tr')
  expect(rows).toHaveLength(7)
  expect(rows[0]).toBe('Petra Anneliese Willowmere 3.50 29 Summer 2025 · 3.50 Reviews')
  expect(rows.at(-1)).toBe('Whole course 2.64 857 Fall 2025 · 2.61')
  await ui.click('Linnea Foxgrove')
  await expect
    .poll(async () => (await texts('tbody tr')).slice(2, 4))
    .toEqual(['Fall 2025 2.97 75', 'Spring 2024 2.85 78'])
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await texts('tbody tr')).length).toBe(7)
  await ui.click(grades)
  await expect.poll(async () => (await texts('tbody tr')).length).toBe(0)
  // myUNT opens a course when its row is clicked. None of this did, and the row still does.
  expect(await opened()).toEqual([])
  await page.getByText('Computing Tools and Techniques Laboratory').first().click()
  expect(await opened()).toEqual(['CSCE 1025'])
})

test('explains the bars where they stand', async () => {
  await open()
  await expect.poll(async () => (await texts('.figures')).filter(Boolean).length).toBe(50)
  expect(await texts('.key')).toEqual(['UNT Registration Plus Past grades A B C D F W Other'])
  // The bar takes the pointer, so that the browser shows its title, and passes a click on to the row.
  const [bar] = await ui.each<number[]>(
    `function () {
      return [...this.querySelectorAll('.bar.full')].map((bar) => {
        const { left, top, width, height } = bar.getBoundingClientRect()
        const [x, y] = [left + width / 2, top + height / 2]
        return [x, y, this.elementFromPoint(x, y)?.closest('.bar')?.title.startsWith('A 32.3%') ? 1 : 0]
      })
    }`,
  )
  expect(bar[2]).toBe(1)
  await page.mouse.click(bar[0], bar[1])
  expect(await opened()).toEqual(['CSCE 1010'])

  // Their colors tell the grades apart, so they stay when a high contrast theme replaces all others.
  const colors = () =>
    ui.each<string>(
      `function () {
        return [...this.querySelectorAll('.bar, .bar > i, .key i')]
          .map((e) => getComputedStyle(e))
          .map((style) => style.backgroundColor + style.backgroundImage)
      }`,
    )
  const usual = await colors()
  await page.emulateMedia({ forcedColors: 'active' })
  expect(await colors()).toEqual(usual)
})

test('says in words what a share of P is', async () => {
  await context.route('**/api/v1/grades?**', (route) => {
    const records = sampleRecords.map((record) => ({ ...record, counts: { P: 9, NP: 1 }, sample: 10 }))
    return route.fulfill({ json: { records, coverage: [] } })
  })
  await open()
  await ui.click('Grades for CSCE 1085')
  await expect.poll(async () => (await texts('.whole .gpa'))[0]).toBe('90% P')
  const titles = await ui.each<string>(
    'function () { return [...this.querySelectorAll("td.gpa")].map((e) => e.title) }',
  )
  expect(new Set(titles)).toEqual(new Set(['90% passed (P)']))
})

test('leaves the figures out with a service that does not know them', async () => {
  summary = (route) => route.fulfill({ status: 404, json: {} })
  await open()
  await expect.poll(() => requests.length).toBe(1)
  await ui.click('Grades for CSCE 1025')
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  expect((await ui.spoken()).filter((text) => /No grades|did not load|average GPA/.test(text))).toEqual(
    [],
  )
  await page.reload()
  await expect.poll(() => ui.count(/^Grades for /)).toBe(50)
  await page.waitForTimeout(500)
  // The answer that the service lacks the route holds for the next page as well.
  expect(requests).toHaveLength(2)
})

test('does not repeat a failed request by itself, and does so when a student opens grades', async () => {
  summary = (route) => route.fulfill({ status: 500, json: {} })
  await open()
  const failed = async () => (await texts('.figures')).filter((text) => text === 'Grades did not load')
  await expect.poll(async () => (await failed()).length).toBe(50)
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => document.querySelector('ul')!.classList.toggle('drawn-again'))
    await page.waitForTimeout(150)
  }
  expect(requests).toHaveLength(1)
  await ui.click('Grades for CSCE 1025')
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  await expect.poll(async () => (await failed()).length).toBe(50)
  expect(requests).toHaveLength(3)
  // Closing them asks for nothing.
  await ui.click('Grades for CSCE 1025')
  await expect.poll(async () => (await ui.state('Grades for CSCE 1025'))?.expanded).toBe(false)
  await page.waitForTimeout(300)
  expect(requests).toHaveLength(3)
  expect(await failed()).toHaveLength(50)
})

for (const width of [1366, 390])
  test(`brings all grades back with one button and moves no row at ${width} px`, async () => {
    await page.setViewportSize({ width, height: 900 })
    const known = summary
    summary = (route) => route.fulfill({ status: 500, json: {} })
    const places = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('li')].map((li) => JSON.stringify(li.getBoundingClientRect())),
      )
    const failed = async () => (await texts('.figures')).filter((text) => text === 'Grades did not load')
    await open()
    await expect.poll(async () => (await failed()).length).toBe(50)
    expect((await texts('.key')).filter(Boolean)).toEqual([
      'UNT Registration Plus Grades did not load. Try again',
    ])
    expect(await ui.count('Try again')).toBe(1)
    // The button stands on the line of the words before it.
    const bottoms = await ui.each<number>(
      `function () {
        return [...this.querySelectorAll('.legend [role=alert], .legend button')].map((e) => {
          const range = document.createRange()
          range.selectNodeContents(e)
          return range.getBoundingClientRect().bottom
        })
      }`,
    )
    expect(bottoms).toHaveLength(2)
    expect(Math.abs(bottoms[0] - bottoms[1])).toBeLessThan(2)
    const before = await places()
    // The service still fails, and the line above the list says so again.
    await ui.click('Try again')
    await expect.poll(() => requests.length).toBe(2)
    await expect.poll(async () => (await failed()).length).toBe(50)
    summary = known
    await ui.click('Try again')
    await expect.poll(async () => (await texts('.figures')).filter(Boolean).length).toBe(50)
    expect(await failed()).toEqual([])
    expect(requests).toHaveLength(3)
    expect(listed(requests.slice(2))).toEqual(sampleCourses.map(([code]) => code))
    expect(await texts('.key')).toEqual(['UNT Registration Plus Past grades A B C D F W Other'])
    expect(await ui.count('Try again')).toBe(0)
    expect(await places()).toEqual(before)
  })

test('brings the rows back when a student tries again inside an opened course', async () => {
  const known = summary
  let broken = true
  summary = (route) => (broken ? route.fulfill({ status: 500, json: {} }) : known(route))
  await context.route('**/api/v1/grades?**', (route) =>
    broken ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
  )
  await open()
  await expect.poll(() => ui.count('Try again')).toBe(1)
  await ui.click('Grades for CSCE 1025')
  await expect.poll(ui.status).toMatch(/^Grades are /)
  broken = false
  // The list has a button of its own above it, so this one is found by its place.
  const [[x, y]] = await ui.each<number[]>(
    `function () {
      return [...this.querySelectorAll('.caption button')].map((button) => {
        const { left, top, width, height } = button.getBoundingClientRect()
        return [left + width / 2, top + height / 2]
      })
    }`,
  )
  await page.mouse.click(x, y)
  await expect.poll(ui.status).toBe('Grades from Fall 2023 to Fall 2025')
  await expect.poll(async () => (await texts('.figures'))[1]).toBe('2.87 average GPA · 142 students')
  expect((await texts('.figures')).filter((text) => text === 'Grades did not load')).toEqual([])
})

for (const width of [1366, 1024, 390])
  test(`keeps every row where it is while grades load at ${width} px`, async () => {
    await page.setViewportSize({ width, height: 900 })
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const known = summary
    summary = async (route) => {
      await held
      await known(route)
    }
    const places = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('li, li a')].map((e) => {
          const { x, y, width, height } = e.getBoundingClientRect()
          return [x, y, width, height].join(' ')
        }),
      )
    await open()
    await expect.poll(() => ui.count(/^Grades for /)).toBe(50)
    const before = await places()
    release()
    await expect.poll(async () => (await texts('.figures')).filter(Boolean).length).toBe(50)
    expect(await places()).toEqual(before)
    // Beside or below the title, the figures cover none of myUNT's text and stay inside their row.
    const covered = await page.evaluate(
      () =>
        [...document.querySelectorAll('li')].filter((li) => {
          const host = [...li.children].find((e) => e.localName.startsWith('unt-planner-'))!
          const own = host.getBoundingClientRect()
          const row = li.getBoundingClientRect()
          const range = document.createRange()
          const text = [...li.querySelectorAll('.pts_srchrsltlink, .pts_srchrsltsummary')].flatMap(
            (e) => {
              range.selectNodeContents(e)
              return [...range.getClientRects()]
            },
          )
          const inside = own.top >= row.top && own.bottom <= row.bottom && own.right <= row.right - 9
          return (
            !inside ||
            text.some(
              (t) =>
                t.width > 0 &&
                t.left < own.right &&
                t.right > own.left &&
                t.top < own.bottom - 1 &&
                t.bottom - 1 > own.top,
            )
          )
        }).length,
    )
    expect(covered).toBe(0)
    const wide = await ui.each<number>(
      'function () { return [...this.querySelectorAll(".line, .lately")].map((e) => e.scrollWidth - e.clientWidth) }',
    )
    expect(Math.max(...wide)).toBe(0)
  })

test('saves a course with the full title that its search results show', async () => {
  const key = 'listing:public-2027-Spring:CSCE 1030'
  const title = async () => (await stored(context))[key]?.course.title
  const sent: string[] = []
  context.on('request', (request) => sent.push(request.url() + (request.postData() ?? '')))
  // The class page alone has only a short title in capitals.
  await serve(page, detail, optionsPage())
  await ui.click('Save option 2, sections 400 and 302')
  await expect.poll(title).toBe('Computer Science I')

  // The next visit from the results gives the saved course its full title, without a click.
  const full = 'Computer Science I: Problems and Programs'
  await open([['CSCE 1030', full]])
  await expect.poll(async () => (await texts('.figures')).filter(Boolean).length).toBe(1)
  await serve(page, detail, optionsPage())
  await expect.poll(title).toBe(full)

  // It stays with the course after Chrome was closed, which forgets the titles of the results.
  const worker = await workerOf(context)
  expect(await worker.evaluate(() => chrome.storage.session.get(null))).toEqual({
    'title:CSCE 1030': full,
  })
  await worker.evaluate(() => chrome.storage.session.clear())
  await serve(page, detail, optionsPage())
  await ui.click('Save option 1, sections 400 and 301')
  await expect.poll(async () => (await stored(context))[key].course.options.length).toBe(2)
  expect(await title()).toBe(full)
  await page.goto(new URL('index.html', worker.url()).href)
  await expect(page.getByRole('button', { name: `CSCE 1030 ${full}` })).toBeVisible()
  expect(sent.filter((request) => /Problems/.test(decodeURIComponent(request)))).toEqual([])
})
