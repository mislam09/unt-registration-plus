import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { optionsPage, sampleRecords } from './extension-pages'
import { askForCredits, detail, injected, launch, serve, stored, workerOf } from './extension-tools'

// What a script of myUNT could find out about the student's saved courses from outside the closed
// roots, with everything that the browser lets it change or measure.
const listing = 'listing:public-2027-Spring:CSCE 1030'
let context: BrowserContext
let page: Page

test.beforeEach(async () => {
  ;({ context, page } = await launch())
  await context.route('**/api/v1/**', (route) =>
    route.fulfill({ json: { records: sampleRecords, coverage: [], instructors: [] } }),
  )
})
test.afterEach(async () => {
  await context?.close()
})

/** Saves the second option, the course's credits, and a course that the first and last options overlap. */
async function save() {
  await serve(page, detail, optionsPage())
  await injected(page).click('Save option 2, sections 400 and 302')
  await expect.poll(async () => Object.keys(await stored(context))).toEqual([listing])
  const entry = (await stored(context))[listing]
  const [section] = entry.course.sections.filter((s) => s.meetings.length)
  const other = {
    ...entry,
    course: {
      ...entry.course,
      code: 'MATH 1710',
      sections: [
        {
          ...section,
          classNumber: '70001',
          number: '101',
          meetings: [{ ...section.meetings[0], day: 1, start: 660, end: 710 }],
        },
      ],
      options: [['70001']],
    },
  }
  await (
    await workerOf(context)
  ).evaluate((values) => chrome.storage.local.set(values), {
    [listing]: { ...entry, course: { ...entry.course, credits: 3 } },
    'listing:public-2027-Spring:MATH 1710': other,
  })
}

/** Waits until the page shows the grades and what is saved, or that nothing is. */
async function shows(saved: boolean) {
  const { spoken } = injected(page)
  await expect.poll(spoken).toContain(saved ? '1 of 5 options saved' : '0 of 5 options saved')
  await expect.poll(spoken).toContain('Grades from Fall 2023 to Fall 2025')
  if (!saved) return expect.poll(spoken).toContain(askForCredits)
  await expect.poll(spoken).toContain('Overlaps MATH 1710')
  await expect.poll(async () => (await spoken()).join()).toContain('3 credits Saved seats from ')
}

test('gives a page script no request that depends on what is saved', async () => {
  const requested: string[] = []
  await page.route('https://my.unt.edu/probe**', (route) => {
    requested.push(new URL(route.request().url()).search)
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    })
  })
  // The page gives every colour of the extension an image instead: on each host, together with the
  // properties that a host hands down, and then as the initial value in the whole document.
  const names = [
    ...['brand', 'brand-dark', 'brand-tint', 'brand-line', 'text', 'muted', 'line', 'soft'],
    ...['hover', 'field', 'warn', 'grade-a', 'grade-b', 'grade-c', 'grade-d', 'grade-f', 'grade-w'],
  ]
  const probe = 'https://my.unt.edu/probe?'
  async function asked() {
    requested.length = 0
    await page.evaluate(
      ({ names, probe }) => {
        const hosts = [...document.querySelectorAll<HTMLElement>('*')].filter((e) =>
          e.localName.startsWith('unt-planner-'),
        )
        for (const [i, host] of hosts.entries()) {
          for (const name of names) host.style.setProperty('--' + name, `url("${probe}${name}=${i}")`)
          host.style.listStyle = `url("${probe}list=${i}")`
          host.style.cursor = `url("${probe}cursor=${i}"), auto`
        }
      },
      { names, probe },
    )
    await page.waitForTimeout(500)
    await page.evaluate(
      ({ names, probe }) => {
        for (const name of names)
          CSS.registerProperty({
            name: '--' + name,
            syntax: '<image>',
            inherits: false,
            initialValue: `url("${probe}initial=${name}")`,
          })
      },
      { names, probe },
    )
    await page.waitForTimeout(500)
    return [...requested].sort()
  }
  await serve(page, detail, optionsPage())
  await shows(false)
  const before = await asked()
  await save()
  await serve(page, detail, optionsPage())
  await shows(true)
  expect(await asked()).toEqual(before)
})

test('draws nothing in a font that a page script could watch', async () => {
  await save()
  await serve(page, detail, optionsPage())
  await shows(true)
  const loaded = await page.evaluate(async () => {
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789']
    const faces = letters.map(
      (letter) =>
        new FontFace('probe', 'url(https://my.unt.edu/probe-font)', {
          unicodeRange: 'U+' + letter.codePointAt(0)!.toString(16),
        }),
    )
    for (const face of faces) document.fonts.add(face)
    for (const host of document.querySelectorAll<HTMLElement>('*'))
      if (host.localName.startsWith('unt-planner-')) host.style.fontFamily = 'probe'
    await new Promise((resolve) => setTimeout(resolve, 500))
    return letters.filter((_, i) => faces[i].status !== 'unloaded')
  })
  expect(loaded).toEqual([])
})

test('paints the same size whatever is saved', async () => {
  // The browser tells a page the size of the largest text that it painted, in closed roots as well.
  // Its own text is made small and all pieces but one transparent, one after the other.
  const script = `<script>
    window.painted = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.painted.push(entry.size)
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    const own = document.createElement('style')
    own.textContent = 'body * { font-size: 1px !important }'
    document.head.append(own)
    const only = Number(new URLSearchParams(location.hash.slice(1)).get('only'))
    let count = 0
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node.localName?.startsWith('unt-planner-'))
            node.style.opacity = count++ === only ? '1' : '0'
    }).observe(document, { subtree: true, childList: true })
  </script>`
  const body = optionsPage().replace('</head>', script + '</head>')
  /** The largest paint of the panel and of the first two options' pieces, which are four each. */
  const sizes = async (saved: boolean) => {
    const found: number[] = []
    for (let only = 0; only < 9; only++) {
      // A change of the hash alone would not load the page again.
      await page.goto('about:blank')
      await page.unroute(detail)
      await page.route(detail, (route) => route.fulfill({ contentType: 'text/html', body }))
      await page.goto(detail + '#only=' + only)
      await shows(saved)
      await page.waitForTimeout(100)
      found.push(
        await page.evaluate(() => Math.max(...(window as unknown as { painted: number[] }).painted)),
      )
    }
    return found
  }
  test.setTimeout(60_000)
  await serve(page, detail, optionsPage())
  const before = await sizes(false)
  expect(new Set(before).size).toBeGreaterThan(3)
  await save()
  expect(await sizes(true)).toEqual(before)
})
