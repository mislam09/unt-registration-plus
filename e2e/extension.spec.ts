import { chromium, expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { BrowserContext, CDPSession, Page } from '@playwright/test'
import packageJson from '../package.json' with { type: 'json' }
import type { Capture } from '../shared/public'
import { noticeKey, noticeVersion } from '../shared/consent'

const extension = resolve('dist/extension')
const directory = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/'
const detail = directory + 'SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
const search = directory + 'SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL'
// The grade details end with this note.
const underFive =
  "Sections under five students are not shown or counted. UNT's releases omit them (in 2017–18, those under four)."
let context: BrowserContext
let page: Page

/** Records the agreement to the data notice as the extension's own pages do. */
async function agree() {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await worker.evaluate((entry) => chrome.storage.local.set(entry), {
    [noticeKey]: { version: noticeVersion },
  })
}

/** Starts a fresh profile with the extension, by default after the student agreed to its notice. */
async function launch(options: { locale?: string; timezoneId?: string } = {}, agreed = true) {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    ...options,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  if (agreed) await agree()
  page = await context.newPage()
  page.setDefaultTimeout(8000)
}
test.beforeEach(() => launch())
test.afterEach(async () => {
  await context?.close()
})

async function fixture(url: string, file: string, edit = (body: string) => body, target = page) {
  const body = edit(await readFile('extension/fixtures/' + file + '.html', 'utf8'))
  await target.unroute(url)
  await target.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="en"><body><main>' + body + '</main></body></html>',
    }),
  )
  await target.goto(url)
}

async function popup() {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const view = await context.newPage()
  await view.goto(new URL('popup.html', worker.url()).href)
  return view
}

/** The saved listings, without the student's answer to the data notice. */
const stored = (view: Page) =>
  view.evaluate(async (key) => {
    const { [key]: _, ...listings } = await chrome.storage.local.get(null)
    return listings
  }, noticeKey) as Promise<Record<string, Capture>>

/** Today's date as the panel writes a snapshot date. */
const today = (target: Page) =>
  target.evaluate(() =>
    new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }),
  )

type DomNode = {
  nodeName: string
  backendNodeId: number
  shadowRootType?: string
  children?: DomNode[]
  shadowRoots?: DomNode[]
}
type Control = { name: string; description: string; focused: boolean; expanded?: boolean; node: number }
const words = (value: unknown) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The injected panels sit in closed shadow roots, whose hosts are named `unt-planner-` and a random
 * suffix that changes with every host. Locators cannot enter them. The DevTools protocol can: roles,
 * names, descriptions and states come from the browser's accessibility tree, and clicks are real
 * input events. Names match whole, so a spoken glyph would not match.
 */
function injected(target: Page) {
  let session: Promise<CDPSession> | undefined
  const cdp = () => (session ??= target.context().newCDPSession(target))
  async function scan() {
    const { root } = await (await cdp()).send('DOM.getDocument', { depth: -1, pierce: true })
    const panels: { root: DomNode; nodes: Set<number> }[] = []
    const below = (node: DomNode) => [...(node.children ?? []), ...(node.shadowRoots ?? [])]
    const collect = (node: DomNode, nodes: Set<number>) => {
      nodes.add(node.backendNodeId)
      for (const child of below(node)) collect(child, nodes)
    }
    const walk = (node: DomNode) => {
      if (node.nodeName.startsWith('UNT-PLANNER-'))
        for (const shadow of node.shadowRoots ?? []) {
          const nodes = new Set<number>()
          collect(shadow, nodes)
          panels.push({ root: shadow, nodes })
        }
      for (const child of below(node)) walk(child)
    }
    walk(root)
    return { document: root.backendNodeId, panels }
  }
  // An accessibility query from a shadow root finds nothing, so query the document for panel nodes.
  async function roles(role: string): Promise<Control[]> {
    const { document, panels } = await scan()
    const inside = (id?: number) => id !== undefined && panels.some((p) => p.nodes.has(id))
    const query = { backendNodeId: document, role }
    const { nodes } = await (await cdp()).send('Accessibility.queryAXTree', query)
    return nodes
      .filter((n) => !n.ignored && inside(n.backendDOMNodeId))
      .map((n) => {
        const state = (name: string) => n.properties?.find((p) => p.name === name)?.value.value
        return {
          name: words(n.name?.value),
          description: words(n.description?.value),
          focused: state('focused') === true,
          expanded: state('expanded'),
          node: n.backendDOMNodeId!,
        }
      })
  }
  const buttons = async (name: string | RegExp) =>
    (await roles('button')).filter((b) =>
      typeof name === 'string' ? b.name === name : name.test(b.name),
    )
  // Runs in the page's main world on each panel root, as a page script holding the root could.
  async function each<T>(declaration: string, argument?: string) {
    const results: T[] = []
    for (const { root } of (await scan()).panels) {
      const { object } = await (
        await cdp()
      ).send('DOM.resolveNode', { backendNodeId: root.backendNodeId })
      const { result } = await (
        await cdp()
      ).send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: declaration,
        arguments: [{ value: argument }],
        returnByValue: true,
      })
      results.push(...(result.value as T[]))
    }
    return results
  }
  /** Text the accessibility tree exposes in each panel, CSS generated content included. */
  async function spoken() {
    const texts: string[] = []
    for (const { root } of (await scan()).panels)
      for (const child of root.children ?? [])
        if (child.nodeName === 'DIV') {
          const query = { backendNodeId: child.backendNodeId, role: 'StaticText' }
          const { nodes } = await (await cdp()).send('Accessibility.queryAXTree', query)
          texts.push(...nodes.filter((n) => !n.ignored).map((n) => words(n.name?.value)))
        }
    return texts
  }
  const read = (selector: string) =>
    each<{ text: string; visible: boolean }>(
      'function (s) { return [...this.querySelectorAll(s)].map((e) => ({ text: e.innerText, visible: e.checkVisibility() })) }',
      selector,
    )
  return {
    roles,
    buttons,
    count: async (name: string | RegExp) => (await buttons(name)).length,
    /** The only button with this name, or undefined while there is not exactly one. */
    state: async (name: string | RegExp) => {
      const found = await buttons(name)
      return found.length === 1 ? found[0] : undefined
    },
    async click(name: string | RegExp, options?: { timeout?: number }) {
      await expect.poll(async () => (await buttons(name)).length, options).toBe(1)
      const [{ node }] = await buttons(name)
      const devtools = await cdp()
      await devtools.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node })
      const { quads } = await devtools.send('DOM.getContentQuads', { backendNodeId: node })
      const [x1, y1, , , x3, y3] = quads[0]
      await target.mouse.click((x1 + x3) / 2, (y1 + y3) / 2)
    },
    /** Text and visibility of each element that matches the selector in any panel. */
    read,
    spoken,
    /** Each link in any panel with the attributes that decide where and how it opens. */
    links: () =>
      each<{ text: string; href: string | null; rel: string; target: string }>(
        'function () { return [...this.querySelectorAll("a")].map((a) => ({ text: a.innerText, href: a.getAttribute("href"), rel: a.rel, target: a.target })) }',
      ),
    status: async () => (await read('[role=status]')).map((s) => s.text).join('\n'),
    details: async () => (await read('.details'))[0],
    modes: async () => (await scan()).panels.map((p) => p.root.shadowRootType),
    /** Calls click() on every panel button, which the browser marks as a synthetic click. */
    scriptClicks: () =>
      each('function () { for (const b of this.querySelectorAll("button")) b.click(); return [] }'),
  }
}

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
  await fixture(search, 'search')
  const other = await context.newPage()
  await fixture(detail, 'class-options', undefined, other)
  // Long enough for a panel to appear, as the same page shows below.
  await page.waitForTimeout(1000)
  expect([await hosts(page), await hosts(other)]).toEqual([[], []])
  expect(sent).toEqual([])

  await agree()
  for (const target of [page, other])
    await target.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => injected(page).count('Grade history for CSCE 1030')).toBe(1)
  await expect.poll(() => injected(other).count('Save 3 options')).toBe(1)
})

test('injects once through PeopleSoft re-renders without changing the native listing', async () => {
  await fixture(search, 'search')
  const ui = injected(page)
  const history = 'Grade history for CSCE 1030'
  await expect.poll(() => ui.count(history)).toBe(1)
  // The bar names the installed extension as independent, so its controls and grade summary do not
  // read as part of myUNT.
  expect(await ui.spoken()).toEqual([
    'UNT Registration Plus (independent extension)',
    'Grade history',
    'Open planner',
  ])
  // The live region is exposed before its first message so the result is announced.
  await expect.poll(async () => (await ui.roles('status')).length).toBe(1)
  expect(await ui.status()).toBe('')
  expect((await ui.state(history))?.expanded).toBe(false)
  await ui.click(history)
  await expect.poll(ui.status).toMatch(/outcomes|No verified grade/)
  await expect.poll(async () => (await ui.state(history))?.focused).toBe(true)
  await expect.poll(async () => (await ui.state(history))?.expanded).toBe(true)
  await expect.poll(ui.details).toEqual({
    text: expect.stringMatching(/Past grades do not predict a future section|No verified grade/),
    visible: true,
  })
  await ui.click(history)
  await expect.poll(async () => (await ui.details())?.visible).toBe(false)
  await page.evaluate(() => {
    const li = document.querySelector('li')!
    const next = li.cloneNode(true) as HTMLElement
    for (const e of next.querySelectorAll('*')) if (e.localName.startsWith('unt-planner-')) e.remove()
    li.replaceWith(next)
  })
  await expect.poll(() => ui.count(history)).toBe(1)
  await expect(page.locator('a[id^=PTS_LIST_TITLE]')).toHaveText('CSCE 1030')
  await page.locator('li').evaluate((row) => row.remove())
  await expect.poll(() => ui.count(history)).toBe(0)
})

test('reports unavailable grade history without disturbing myUNT', async () => {
  await context.route('**/api/v1/grades*', (route) => route.abort())
  await fixture(search, 'search')
  const ui = injected(page)
  const history = 'Grade history for CSCE 1030'
  await ui.click(history)
  await expect.poll(ui.status).toBe('Grade history unavailable. You can still use myUNT.')
  await expect.poll(async () => (await ui.state(history))?.focused).toBe(true)
  await expect.poll(async () => (await ui.state(history))?.expanded).toBe(false)
  await expect(page.locator('a[id^=PTS_LIST_TITLE]')).toHaveText('CSCE 1030')
  await expect(page.getByText('2 Class Options Available')).toBeVisible()
})

test('summarizes the newest grade series and links its source only at a safe address', async () => {
  // Synthetic records from two sources. The newest period belongs to release A.
  let url = ''
  const record = (source: string, link: string, period: string, counts: Record<string, number>) => ({
    period,
    instructor: 'Synthetic Instructor',
    source,
    url: link,
    convention: 'Synthetic codes',
    counts,
    sample: Object.values(counts).reduce((a, b) => a + b, 0),
  })
  await context.route('**/api/v1/grades*', (route) =>
    route.fulfill({
      json: {
        records: [
          record('Synthetic release A', url, '2025 Fall', { A: 6, B: 4 }),
          record('Synthetic release A', url, '2025 Fall', { A: 2, C: 3 }),
          record('Synthetic release A', url, '2024 Spring', { A: 5 }),
          record('Synthetic release B', 'https://grades.example/synthetic-b', '2017 Fall', {
            A: 9,
            B: 1,
          }),
        ],
        coverage: [],
      },
    }),
  )
  const ui = injected(page)
  const history = 'Grade history for CSCE 1030'
  for (const [link, safe] of [
    ['https://grades.example/synthetic-a', true],
    ['http://grades.example/synthetic-a', false],
    ['https://reader@grades.example/synthetic-a', false],
  ] as const) {
    url = link
    await fixture(search, 'search')
    await ui.click(history)
    await expect.poll(ui.status).toBe('Fall 2025 · A grades 53.3% of 15 outcomes · Synthetic release A')
    expect((await ui.read('.details li')).map((g) => g.text)).toEqual(['A53.3%', 'B26.7%', 'C20.0%'])
    expect((await ui.roles('list')).map((l) => l.name)).toEqual(['Recorded grades, Fall 2025'])
    expect((await ui.read('.details p')).map((p) => p.text)).toEqual([
      '15 outcomes in Fall 2025 from Synthetic release A. This series starts in Spring 2024. ' +
        'Past grades do not predict a future section.',
      'No count of left-out sections was recorded for Fall 2025.',
      underFive,
    ])
    expect(await ui.links()).toEqual(
      safe ? [{ text: 'Synthetic release A', href: link, rel: 'noreferrer', target: '_blank' }] : [],
    )
  }
})

test('notes other codes and the sections the grade summary leaves out', async () => {
  // Synthetic grades and coverage for the newest period of one release.
  const series = { source: 'Synthetic release', url: '', convention: 'Synthetic codes' }
  await context.route('**/api/v1/grades*', (route) =>
    route.fulfill({
      json: {
        records: [
          {
            ...series,
            period: '2025 Fall',
            instructor: 'Synthetic Instructor',
            counts: { A: 40, B: 30, W: 10, WA: 15, WB: 5 },
            sample: 100,
          },
        ],
        coverage: [
          {
            ...series,
            period: '2025 Fall',
            shown: 10,
            excluded: [
              { reason: 'no_grades', sections: 2, students: null },
              { reason: 'enrollment_mismatch', sections: 4, students: 1088 },
            ],
          },
        ],
      },
    }),
  )
  await fixture(search, 'search')
  const ui = injected(page)
  await ui.click('Grade history for CSCE 1030')
  await expect
    .poll(ui.status)
    .toBe('Fall 2025 · A grades 40.0% of 100 outcomes · 4 of 14 sections not shown · Synthetic release')
  expect((await ui.read('.details li')).map((g) => g.text)).toEqual([
    'A40.0%',
    'B30.0%',
    'W10.0%',
    'Other20.0%',
  ])
  expect((await ui.read('.details p')).map((p) => p.text)).toEqual([
    "Other codes: WA 15 (administrative withdrawal), WB 5 (not defined in UNT's catalog).",
    '100 outcomes in Fall 2025 from Synthetic release. Past grades do not predict a future section.',
    '4 of 14 sections (1,088 students) not shown: grade totals that do not match enrollment. ' +
      '2 more sections list no grades.',
    underFive,
  ])
  expect((await ui.read('.details p')).every((p) => p.visible)).toBe(true)
  await expect(page.locator('a[id^=PTS_LIST_TITLE]')).toHaveText('CSCE 1030')
})

test('says that sections under five are not counted when no grade history is verified', async () => {
  await context.route('**/api/v1/grades*', (route) =>
    route.fulfill({ json: { records: [], coverage: [] } }),
  )
  await fixture(search, 'search')
  const ui = injected(page)
  await ui.click('Grade history for CSCE 1030')
  await expect.poll(ui.status).toBe('No verified grade history.')
  expect((await ui.read('.details p')).map((p) => [p.text, p.visible])).toEqual([
    ['No verified grade history for CSCE 1030.', true],
    [underFive, true],
  ])
})

test('notes a newer semester that shows no grades beside an older distribution', async () => {
  // Synthetic grades for Fall 2024, and coverage for a Fall 2025 whose only section was left out.
  const series = { source: 'Synthetic release', url: '', convention: 'Synthetic codes' }
  await context.route('**/api/v1/grades*', (route) =>
    route.fulfill({
      json: {
        records: [
          {
            ...series,
            period: '2024 Fall',
            instructor: 'Synthetic Instructor',
            counts: { A: 10, B: 1 },
            sample: 11,
          },
        ],
        coverage: [
          {
            ...series,
            period: '2025 Fall',
            shown: 0,
            excluded: [{ reason: 'missing_instructor', sections: 1, students: 11 }],
          },
          { ...series, period: '2024 Fall', shown: 1, excluded: [] },
        ],
      },
    }),
  )
  await fixture(search, 'search')
  const ui = injected(page)
  await ui.click('Grade history for CSCE 1030')
  await expect
    .poll(ui.status)
    .toBe(
      'Fall 2024 · A grades 90.9% of 11 outcomes · no grades shown for Fall 2025 · Synthetic release',
    )
  expect((await ui.read('.details p')).map((p) => p.text)).toEqual([
    '11 outcomes in Fall 2024 from Synthetic release. Past grades do not predict a future section.',
    'The one section with grades is shown.',
    'For Fall 2025, 1 of 1 section (11 students) not shown: no instructor named.',
    underFive,
  ])
  expect((await ui.read('.details p')).every((p) => p.visible)).toBe(true)
})

test('keeps the closed panel usable by keyboard and its text away from page scripts', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await expect.poll(() => ui.count('Save 3 options')).toBe(1)
  expect(await ui.modes()).toEqual(['closed'])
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
  // Sequential focus enters the closed root, and Enter and Space activate its buttons.
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await ui.state('Save 3 options'))?.focused).toBe(true)
  await page.keyboard.press('Enter')
  await expect.poll(ui.status).toBe('Saved on this device.')
  await expect.poll(async () => (await ui.state('Saved'))?.focused).toBe(true)
  const history = 'Grade history for CSCE 1030'
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await ui.state(history))?.focused).toBe(true)
  await page.keyboard.press('Space')
  await expect.poll(async () => (await ui.state(history))?.expanded).toBe(true)
  const sentence = 'Saved on this device · snapshot dated ' + (await today(page)) + '.'
  await expect.poll(ui.spoken).toContain(sentence)
  await page.keyboard.press('Tab')
  await expect.poll(async () => (await ui.state('Open planner'))?.focused).toBe(true)
  // A pointer click on the disabled Saved button acts on nothing.
  await ui.click('Saved')
  await expect.poll(async () => (await ui.state('Saved'))?.focused).toBe(true)

  const seen = await page.evaluate((sentence) => {
    const host = [...document.querySelectorAll('*')].find((e) =>
      e.localName.startsWith('unt-planner-'),
    ) as HTMLElement
    const focus = document.activeElement === host ? 'host' : document.activeElement?.localName
    const find = (text: string) =>
      (window as unknown as { find(...args: unknown[]): boolean }).find(text, false, false, true)
    const selection = getSelection()!
    selection.removeAllRanges()
    // Generated content is not searched, so neither the saved state nor its date can be tested.
    const found = [sentence, 'Saved on this device', 'snapshot dated'].map(find)
    const selected = selection.toString()
    const label = find('Open planner')
    selection.removeAllRanges()
    find('COMPUTER SCIENCE I')
    selection.modify('extend', 'forward', 'documentboundary')
    const across = selection.toString()
    return {
      root: host.shadowRoot,
      focus,
      found,
      selected,
      label,
      across,
      text: [host.innerText, host.textContent, document.body.innerText, document.body.textContent],
      events: [...new Set((window as unknown as { events: string[] }).events)],
    }
  }, sentence)
  // A page script sees the host element and focus, and with capture-phase listeners the input that
  // reaches it, and can test whether a label is displayed. It cannot reach the root, read or select
  // the panel's text, or test the saved state.
  expect(seen).toMatchObject({
    root: null,
    focus: 'host',
    found: [false, false, false],
    selected: '',
    label: true,
  })
  const reached = 'focusin keydown keyup click pointerdown pointerup mousedown mouseup'.split(' ')
  expect(seen.events).toEqual(expect.arrayContaining(reached.map((type) => type + ' host')))
  // Of these, only focus changes bubble out of the panel.
  expect(seen.events.filter((e) => e.startsWith('bubble') && e.endsWith(' host'))).toEqual([
    'bubble focusin host',
  ])
  const panel = /Registration Plus|Saved|Grade history|snapshot|Open planner|outcomes/
  expect(seen.text.slice(0, 2)).toEqual(['', ''])
  for (const text of seen.text.slice(2)) {
    expect(text).toContain('COMPUTER SCIENCE I')
    expect(text).not.toMatch(panel)
  }
  expect(seen.across).toContain('Section 400 - Class Nbr 90001')
  expect(seen.across).not.toMatch(panel)
})

test('keeps the closed root from a page that defines the host element first', async () => {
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
  await fixture(detail, 'class-options', (body) => probe + body)
  const ui = injected(page)
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toBe('Saved on this device.')
  const history = 'Grade history for CSCE 1030'
  const open = async () => {
    await ui.click(history)
    await expect.poll(async () => (await ui.state(history))?.expanded).toBe(true)
  }
  // Each change rebuilds the panel in a new host after the page has defined the earlier hosts' names.
  const rebuild = async (change: () => Promise<unknown>) => {
    const before = (await ui.state(history))!.node
    await change()
    await expect.poll(async () => (await ui.state(history))?.node ?? before).not.toBe(before)
    await open()
  }
  // Reads through the internals of every host the page constructed or upgraded, as the page could.
  const unreadable = async (hosts: number) => {
    const roots = await page.evaluate(() =>
      (window as unknown as { internals: ElementInternals[] }).internals.map((i) =>
        i.shadowRoot
          ? [
              i.shadowRoot.textContent,
              ...[...i.shadowRoot.querySelectorAll('[data-text]')].map((e) =>
                e.getAttribute('data-text'),
              ),
            ].join(' ')
          : null,
      ),
    )
    expect(roots.length).toBeGreaterThanOrEqual(hosts)
    expect(roots).toEqual(roots.map(() => null))
  }
  await open()
  await rebuild(() =>
    page.locator('[aria-expanded]').evaluate((e) => e.setAttribute('aria-expanded', 'true')),
  )
  await rebuild(() =>
    page.evaluate(() => {
      for (const seats of document.querySelectorAll('span[id^="SSR_CLSRCH_F_WK_SSR_DESCR50_"]'))
        if (seats.textContent === 'Open Seats 4 of 20') seats.textContent = 'Open Seats 5 of 20'
    }),
  )
  await expect
    .poll(ui.spoken)
    .toContain('Saved on this device · snapshot dated ' + (await today(page)) + '.')
  // The page upgraded each host after its root was attached, so no internals expose a root.
  await unreadable(3)

  await fixture(search, 'search', (body) => probe + body)
  await open()
  await rebuild(() =>
    page.evaluate(() => {
      const li = document.querySelector('li')!
      const next = li.cloneNode(true) as HTMLElement
      for (const e of next.querySelectorAll('*')) if (e.localName.startsWith('unt-planner-')) e.remove()
      li.replaceWith(next)
    }),
  )
  await expect.poll(ui.status).toMatch(/outcomes|No verified grade/)
  await unreadable(2)
})

test('keeps the panel the same size whether or not the course is saved', async () => {
  // At 320 px the saved-state sentence wraps, and the page can measure the host.
  await page.setViewportSize({ width: 320, height: 800 })
  let ui = injected(page)
  const history = 'Grade history for CSCE 1030'
  const height = async (state: string) => {
    await fixture(detail, 'class-options')
    await ui.click(history)
    await expect.poll(ui.spoken).toContainEqual(expect.stringContaining(state))
    return page.evaluate(
      () =>
        [...document.querySelectorAll('*')]
          .find((e) => e.localName.startsWith('unt-planner-'))!
          .getBoundingClientRect().height,
    )
  }
  const unsaved = await height('Not saved on this device yet.')
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toBe('Saved on this device.')
  expect(await height('Saved on this device · snapshot dated')).toBe(unsaved)

  // The default date format of the Persian calendar, which fa-IR uses, gives some days one digit,
  // so it could reserve less space than a snapshot dated 2025-12-31, 1404/10/10, takes at 344 px.
  await context.close()
  await launch({ locale: 'fa-IR', timezoneId: 'UTC' })
  await page.setViewportSize({ width: 344, height: 800 })
  ui = injected(page)
  const persian = await height('Not saved on this device yet.')
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toBe('Saved on this device.')
  const view = await popup()
  const key = 'listing:public-2027-Spring:CSCE 1030'
  const older = { ...(await stored(view))[key], collected: '2025-12-31T12:00:00.000Z' }
  await view.evaluate(([k, v]) => chrome.storage.local.set({ [k]: v }), [key, older] as const)
  await view.close()
  expect(await height('snapshot dated ۱۴۰۴/۱۰/۱۰.')).toBe(persian)
})

test('preserves public options offline and opens the right term with a real solver', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await expect.poll(() => ui.count('Save 3 options')).toBe(1)
  await context.setOffline(true)
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  // The check mark is decorative, so the button is announced as "Saved".
  await expect.poll(async () => (await ui.state('Saved'))?.focused).toBe(true)
  await context.setOffline(false)
  await expect(page.locator('tr')).toHaveCount(3)
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  // The online lecture listed as "None" is asynchronous, so all three options can be scheduled.
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 3')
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
  await expect(view.getByRole('button', { name: 'CSCE 1030 · Spring 2027' })).toBeVisible()
  // Arrows mark new tabs visually and are left out of the announced names.
  await expect(view.getByRole('link', { name: 'Public class search', exact: true })).toBeVisible()
  const reopened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'Open planner', exact: true }).click()
  const fresh = await reopened
  await expect(fresh.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  await expect(fresh.getByRole('heading', { name: 'Build your week' })).toBeVisible()
  const manage = await popup()
  await manage.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await expect(manage.getByText(/Open a course/)).toBeVisible()
})

test('a saved instructor preference stays with the same section and name on refresh', async () => {
  const ui = injected(page)
  async function save(name: string) {
    await fixture(detail, 'class-options', (body) => body.replaceAll('Sample,Instructor', name))
    await ui.click('Save 3 options')
    await expect.poll(ui.status).toBe('Saved on this device.')
  }
  await save('Sample,Instructor')
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  const preferences = planner.getByRole('button', { name: 'Preferences' })
  const check = (name: string) => planner.getByRole('checkbox', { name, exact: true })
  const chosen = check('Instructor Sample · CSCE 1030 301 (#90002)')
  const preview = () => planner.waitForRequest('**/schedules/preview')
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 3')
  await preferences.click()
  await planner.getByText('Preferred instructors (0)').click()
  await chosen.check()
  await expect(check('Instructor Sample · CSCE 1030 302 (#90003)')).not.toBeChecked()
  const first = preview()
  await planner.getByRole('button', { name: 'Apply preferences' }).click()
  const request = await first
  expect(request.postData()).not.toMatch(/Instructor Sample|90002|CSCE/)
  expect(
    request.postDataJSON().groups[0].slots.filter((s: { preferred: boolean }) => s.preferred),
  ).toEqual([expect.objectContaining({ id: 2 })])

  await save('Sample,Instructor')
  await planner.reload()
  await preferences.click()
  await planner.getByText('Preferred instructors (1)').click()
  await expect(chosen).toBeChecked()
  await planner.keyboard.press('Escape')

  await save('Sample,Replacement')
  const next = preview()
  await planner.reload()
  expect((await next).postDataJSON().groups[0].slots).toEqual(
    Array(5).fill(expect.objectContaining({ preferred: false })),
  )
  await preferences.click()
  await planner.getByText('Preferred instructors (0)').click()
  await expect(check('Replacement Sample · CSCE 1030 301 (#90002)')).not.toBeChecked()
})

test('reuses the planner tab and drops pins for a removed listing', async () => {
  await fixture(detail, 'class-options')
  const ui = injected(page)
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await planner.getByRole('button', { name: /^CSCE 1030 COMPUTER SCIENCE I / }).click()
  await planner.getByRole('dialog').getByRole('button', { name: 'Pin section 002' }).click()
  await planner.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(planner.locator('.event')).toHaveCount(3)
  const tabs = context.pages().length

  await fixture(detail, 'class-options', (body) =>
    body.replaceAll('CSCE 1030', 'CSCE 1040').replaceAll('Class Nbr 9000', 'Class Nbr 9100'),
  )
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  await ui.click('Open planner')
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1030' })).toBeVisible()
  await expect(planner.locator('.event')).toHaveCount(4)
  expect(context.pages()).toHaveLength(tabs)

  const view = await popup()
  await view.getByRole('button', { name: 'Remove CSCE 1030' }).click()
  await expect(view.getByRole('button', { name: 'CSCE 1040 · Spring 2027' })).toBeVisible()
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
  await expect.poll(() => ui.count('Save 5 options')).toBe(1)
  await link.evaluate((a) => (a.textContent = 'Lecture 005 - Class Nbr 91005'))
  await expect
    .poll(async () => (await ui.state('Save 4 of 5 options'))?.description)
    .toBe('1 shown option could not be read and will not be saved. Review it in myUNT.')
  await page
    .getByText('Lecture 005 - Class Nbr 91005')
    .evaluate((a) => (a.textContent = 'Section 005 - Class Nbr 91005'))
  await expect.poll(() => ui.count('Save 5 options')).toBe(1)
  // Page scripts cannot reach the closed root. Synthetic clicks on its buttons, as from a script
  // that obtained them another way, are ignored.
  const tabs = context.pages().length
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('*')].flatMap((e) =>
        e.localName.startsWith('unt-planner-') ? [e.shadowRoot] : [],
      ),
    ),
  ).toEqual([null])
  await ui.scriptClicks()
  const history = 'Grade history for CSCE 1030'
  await ui.click(history)
  await expect.poll(async () => (await ui.state(history))?.expanded).toBe(true)
  await expect.poll(ui.spoken).toContain('Not saved on this device yet.')
  expect(await ui.count('Save 5 options')).toBe(1)
  expect(context.pages()).toHaveLength(tabs)
  await ui.click('Save 5 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  await expect
    .poll(ui.spoken)
    .toContain('Saved on this device · snapshot dated ' + (await today(page)) + '.')

  const view = await popup()
  const sections = Object.fromEntries(
    (await stored(view))['listing:public-2027-Spring:CSCE 1030'].course.sections.map((s) => [
      s.classNumber,
      s,
    ]),
  )
  expect(sections['91001'].instructors.map((i) => i.name)).toEqual([
    'Instructor Sample',
    'Teacher Example',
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
  await expect(view.getByRole('button', { name: 'CSCE 1030 · Spring 2027' })).toBeVisible()
  await expect(view.getByRole('alert')).toHaveCount(0)
  const opened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'CSCE 1030 · Spring 2027' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('public-2027-Spring')
  // Only the open section with confirmed times can be scheduled while open seats are required.
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 1')
  await expect(planner.locator('.event')).toHaveCount(3)
})

test('keeps eight-week dates from the listing in the planner and its calendar export', async () => {
  await fixture(detail, 'class-sessions')
  const ui = injected(page)
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  const view = await popup()
  const { sections } = (await stored(view))['listing:public-2027-Spring:CSCE 1030'].course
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
  const course = planner.getByRole('button', { name: /^CSCE 1030 COMPUTER SCIENCE I / })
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
  await planner.getByRole('dialog').getByRole('button', { name: 'Calendar' }).click()
  const calendar = await readFile((await (await download).path())!, 'utf8')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270112T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TU')
  expect(calendar).toContain('DTSTART;TZID=America/Chicago:20270114T100000')
  expect(calendar).toContain('RRULE:FREQ=WEEKLY;COUNT=8;BYDAY=TH')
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
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  await fixture(detail, 'class-sessions')
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  const dialog = planner.getByRole('dialog')
  const undated = dialog.getByText(
    'Some meetings in this schedule have no dates, so it has no calendar export.',
  )
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1030' })).toBeVisible()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toHaveCount(0)
  await planner.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByRole('button', { name: 'Calendar' })).toBeVisible()
  await expect(dialog.getByText(/^Calendar exports repeat timed meetings weekly/)).toBeVisible()
  await expect(undated).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Open myUNT' })).toHaveAttribute(
    'href',
    'https://my.unt.edu/',
  )
  await dialog.getByRole('button', { name: 'Done' }).click()

  await planner.getByRole('button', { name: /^CSCE 1040 COMPUTER SCIENCE I / }).click()
  await dialog.getByRole('button', { name: 'Save course' }).click()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  await expect(planner.locator('.event', { hasText: 'CSCE 1040' }).first()).toBeVisible()
  await planner.getByRole('button', { name: 'Registration list' }).click()
  await expect(dialog.getByText(/^#910/)).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: 'Course list' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Calendar' })).toHaveCount(0)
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
  // The name begins with the university's, so the popup says that the extension is not UNT's.
  await expect(view.getByText('Independent of UNT.')).toBeVisible()
  // Chrome's window for the popup is as wide as its body.
  await view.setViewportSize({ width: 315, height: 600 })
  expect(await view.evaluate(() => document.documentElement.scrollWidth)).toBe(315)
})

test('opens the demo catalog term when nothing is saved and loads it from the API', async () => {
  const sent: string[] = []
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/v1/')) sent.push(request.method() + ' ' + url.pathname)
  })
  const view = await popup()
  await expect(view.getByText(/Open a course/)).toBeVisible()
  const opened = context.waitForEvent('page')
  await view.getByRole('button', { name: 'Open planner' }).click()
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue('demo-2027')
  await expect(planner.locator('.course-row')).toHaveCount(12)
  await expect(planner.locator('.event').first()).toBeVisible()
  expect(sent).toEqual(
    expect.arrayContaining([
      'GET /api/v1/terms',
      'GET /api/v1/courses',
      'GET /api/v1/courses/batch',
      'POST /api/v1/schedules/generate',
    ]),
  )
  expect(sent).not.toContain('POST /api/v1/schedules/preview')
})

test('schedules first- and second-half sections at the same time through preview', async () => {
  const ui = injected(page)
  const previews: string[] = []
  context.on('request', (request) => {
    if (request.url().endsWith('/schedules/preview')) previews.push(request.postData()!)
  })
  // Sections 081 (Jan 11 – Mar 5) and 082 (Mar 8 – May 7) both meet Tue / Thu 10:00–11:50 AM.
  await fixture(detail, 'class-sessions')
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  const opened = context.waitForEvent('page')
  await ui.click('Open planner')
  const planner = await opened
  await fixture(detail, 'class-sessions', (body) =>
    body.replaceAll('CSCE 1030', 'CSCE 1040').replaceAll('Class Nbr 920', 'Class Nbr 930'),
  )
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toContain('Saved on this device')
  await ui.click('Open planner')
  await expect(planner.getByRole('button', { name: 'Remove CSCE 1040' })).toBeVisible()
  const dialog = planner.getByRole('dialog')
  const pin = async (code: string, number: string) => {
    await planner.getByRole('button', { name: new RegExp('^' + code + ' COMPUTER SCIENCE I ') }).click()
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
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 1')
  await expect(planner.locator('.option-bar .summary')).toContainText('(averaged over the term’s weeks)')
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
  await expect(planner.getByRole('heading', { name: 'No compatible schedule' })).toBeVisible()
  await expect(
    planner.getByText('CSCE 1030 and CSCE 1040 overlap in every combination of eligible options.'),
  ).toBeVisible()

  // Marked optional, the conflicting course is left out instead.
  await planner.getByRole('button', { name: 'Saved 2' }).click()
  await planner.getByRole('checkbox', { name: 'Optional CSCE 1040' }).check()
  await expect(planner.locator('.omitted')).toHaveText('Optional course not scheduled: CSCE 1040')
  await expect(planner.locator('.option-bar b')).toHaveText('Option 1 of 1')
  await expect(planner.locator('.event', { hasText: 'CSCE 1040' })).toHaveCount(0)
  await expect(planner.locator('.event', { hasText: 'CSCE 1030' }).first()).toBeVisible()
  const marked = JSON.parse(previews.at(-1)!)
  expect(marked.groups.map((group: { optional: boolean }) => group.optional)).toEqual([false, true])
  expect(previews.at(-1)).not.toMatch(/CSCE/)
  await planner.reload()
  await planner.getByRole('button', { name: 'Saved 2' }).click()
  await expect(planner.getByRole('checkbox', { name: 'Optional CSCE 1040' })).toBeChecked()
  await expect(planner.locator('.omitted')).toHaveText('Optional course not scheduled: CSCE 1040')
})

test('never injects outside the supported page paths', async () => {
  await fixture(directory + 'UNSUPPORTED.GBL', 'class-options')
  await expect(page.locator('tr')).toHaveCount(3)
  // The same page at a supported path, loaded afterwards in another tab, gets its panel. The
  // extension would have reached the unsupported page, which finished loading first, by then.
  const supported = await context.newPage()
  await fixture(detail, 'class-options', undefined, supported)
  await expect.poll(() => injected(supported).count('Save 3 options')).toBe(1)
  expect(await hosts(supported)).not.toEqual([])
  expect(await hosts(page)).toEqual([])
})

const classInfo = directory + 'SSR_STUDENT_FL.SSR_CRSE_INFO_FL.GBL'
const factFixture = (tab: string) => readFile('extension/fixtures/class-detail-' + tab + '.html', 'utf8')

test('saves expanded course facts and visited section tabs only on request', async () => {
  const enrollment = await factFixture('enrollment')
  await page.route(classInfo, (route) => route.fulfill({ contentType: 'text/html', body: enrollment }))
  await fixture(detail, 'class-options')
  const ui = injected(page)
  const hint = async () => (await ui.read('.hint'))[0]?.text
  await expect.poll(hint).toContain('Expand Course Information')
  await page.locator('[aria-expanded]').evaluate((e) => e.setAttribute('aria-expanded', 'true'))
  await expect.poll(hint).toContain('3 credits')
  await page.evaluate((url) => {
    const frame = document.createElement('iframe')
    frame.name = 'ptModFrame_0'
    frame.src = url
    document.body.append(frame)
  }, classInfo)
  await expect.poll(hint).toContain('Requirements for 1 section')
  const save = 'Save 3 options'
  const before = (await ui.state(save))!.node
  const frame = page.frameLocator('iframe')
  await frame.locator('body').evaluate(
    (node, html) => {
      node.innerHTML = html
    },
    await factFixture('details'),
  )
  await expect.poll(async () => (await ui.state(save))?.node ?? before).not.toBe(before)
  await page.locator('iframe').evaluate((e) => e.remove())
  await page.locator('table').evaluate((e) => e.replaceWith(e.cloneNode(true)))
  await page.locator('[aria-expanded]').evaluate((e) => e.setAttribute('aria-expanded', 'false'))
  const view = await popup()
  expect(await stored(view)).toEqual({})
  const earliest = Date.now()
  await ui.click(save)
  await expect.poll(ui.status).toBe('Saved on this device.')
  const entry = (await stored(view))['listing:public-2027-Spring:CSCE 1030']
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
  await expect.poll(hint).toContain('Expand Course Information')
  await ui.click('Save 3 options')
  await expect.poll(ui.status).toBe('Saved on this device.')
  const { course } = (await stored(await popup()))['listing:public-2027-Summer:CSCE 1030']
  expect(course).toMatchObject({ credits: null, description: '' })
  expect(course.sections.some((s) => s.requirements)).toBe(false)
})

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
  const history = 'Grade history for CSCE 1030'
  await expect.poll(() => ui.count(history), wait).toBe(1)
  await ui.click(history, wait)
  await expect
    .poll(
      async () =>
        (await ui.read('[role=status]')).filter((s) => /outcomes|No verified grade/.test(s.text)),
      wait,
    )
    .toHaveLength(1)
  await title.click()
  await page.locator('tr[id^="SSR_CLS_DTLS_VW"]').first().waitFor()
  const save = /^Save (\d+) (?:of (\d+) )?options?$/
  await expect.poll(() => ui.count(save), wait).toBe(1)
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
  // Every visible row of the requirements grid, joined as the adapter joins them.
  const requirementRows = modal.locator(
    '[id$="divDERIVED_SSR_FL_SSR_GRP_EI"] span[id^="SSR_CLASSDT2_FL_SSR_CLASSDTL_DATA$"]:visible',
  )
  await requirementRows.first().waitFor()
  const requirementLines = (await requirementRows.allInnerTexts()).map(words).filter(Boolean)
  const requirementText = requirementLines.join(' ')
  await expect.poll(hint, wait).toContain('Requirements for 1 section')
  await modal.locator('a[id="#ICCancel"]').click()
  await expect(page.locator('iframe[name^=ptModFrame]:visible')).toHaveCount(0, wait)
  await expect.poll(() => ui.count(save), wait).toBe(1)
  await expect.poll(hint, wait).toContain('Requirements for 1 section')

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
      components: rows.flatMap((row) =>
        [...row.querySelectorAll('a[id^="SSR_CLSRCH_F_WK_SSR_CMPNT_DESCR_"]')]
          .filter(visible)
          .map((a) => lines(a).join(' ')),
      ),
      ranges: ranges.flat(),
      everyRow: ranges.every((r) => r.length > 0),
    }
  })
  const [, count, of] = save.exec((await ui.state(save))!.name)!
  await ui.click(save, wait)
  await expect.poll(ui.status, wait).toContain('Saved on this device')
  const view = await popup()
  const { term, course } = (await stored(view))[
    'listing:public-' + shown.term.replace(' ', '-') + ':CSCE 1030'
  ]
  await view.close()
  expect(term).toBe(shown.term)
  expect(course.options).toHaveLength(+count)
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
  if (!of) expect(course.sections.map((s) => s.classNumber).sort()).toEqual([...listed.keys()].sort())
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
      course.options.length + ' options',
      dated.length + ' of ' + timed.length + ' meetings dated',
      requirementLines.length + ' requirement rows',
      'grid ranges ' + ([...new Set(shown.ranges)].join(', ') || 'none'),
    ].join(' · '),
  })

  const opened = context.waitForEvent('page')
  await ui.click('Open planner', wait)
  const planner = await opened
  await expect(planner.getByLabel('Academic term')).toHaveValue(/^public-/)
  await expect(planner.getByRole('button', { name: /^CSCE 1030 Computer Science I /i })).toBeVisible()
  await expect(planner.locator('.event').first()).toBeVisible()
  await planner.getByRole('button', { name: /^CSCE 1030 Computer Science I /i }).click()
  const drawer = planner.getByRole('dialog')
  await expect(drawer.locator('.requirement')).toContainText(requirementText)
  await expect(drawer.locator('.course-facts')).toContainText(description)
})
