import { chromium, expect, test as base } from '@playwright/test'
import type { APIRequestContext, APIResponse, Page, Request, Response } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { connect } from 'node:tls'
import packageJson from '../package.json' with { type: 'json' }
import { notice, noticeKey } from '../shared/consent'
import { periodLabel } from '../shared/grades'
import type {
  Course,
  CourseGrades,
  History,
  InstructorGrades,
  Meeting,
  Plan,
  Preferences,
  Term,
} from '../shared/model'

// The builds define this constant, which the checks of API answers read as they load.
Object.assign(globalThis, { __VERSION__: packageJson.version })
const shapes = await import('../shared/shapes')
const { olderThan, version } = await import('../shared/version')

const site = new URL(process.env.PRODUCTION_URL!)
// Where the extension finds the API and the website's pages. The website may have a domain besides.
const service = new URL(process.env.PRODUCTION_API_URL || site)
const secure = site.protocol === 'https:'
const extension = resolve(process.env.PRODUCTION_EXTENSION || 'dist/extension')
const api = '/api/v1'
const extensionOrigin = 'chrome-extension://' + 'abcdefghijklmnop'.repeat(2)
// A course that the grade import covers and the myUNT fixtures show.
const course = 'CSCE 1030'
/** A term as the planner shows it: with what its catalog covers and the schedule that it opens with. */
type PlannerTerm = Term & { scope: string; example: { codes: string[]; pinned: string[] } }

/**
 * Collects what a visitor's browser would report: script errors, blocked content, failed requests
 * and requests to other hosts.
 */
function watch(page: Page, problems: string[] = [], own = site.origin) {
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text())
  })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (/^https?:$/.test(url.protocol) && url.origin !== own) problems.push('request to ' + url.origin)
  })
  page.on('requestfailed', (request) => {
    // The planner cancels requests that newer ones replace.
    const reason = request.failure()?.errorText
    if (reason !== 'net::ERR_ABORTED') problems.push(request.url() + ' ' + reason)
  })
  return problems
}

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = watch(page)
    await use(page)
    expect(problems).toEqual([])
  },
})

const headers: Record<string, RegExp> = {
  'content-security-policy': /default-src '(self|none)'.*frame-ancestors 'none'/,
  'cross-origin-opener-policy': /^same-origin$/,
  'cross-origin-resource-policy': /^same-origin$/,
  'permissions-policy': /camera=\(\).*geolocation=\(\)/,
  'referrer-policy': /^no-referrer$/,
  'x-content-type-options': /^nosniff$/,
  // One year or two.
  ...(secure && { 'strict-transport-security': /^max-age=(31536000|63072000)\b/ }),
}

/** What a response must not show about the server: its software, code, queries or accounts. */
const internals =
  /Exception|stackTrace|"trace"|\bat [a-z]+(\.\w+)+\(|org\.(apache|springframework|postgresql)|dev\.untplanner|Tomcat|Whitelabel|jdbc:|planner_(app|owner|ingest)|\bselect\b.+\bfrom\b.+\bwhere\b/i

/** Checks the headers that every response carries, whether the proxy or the planner wrote it. */
async function guarded(response: APIResponse | Response) {
  const path = new URL(response.url()).pathname
  const sent = await response.headersArray()
  const values = (name: string) => sent.filter((h) => h.name.toLowerCase() === name).map((h) => h.value)
  for (const [name, value] of Object.entries(headers))
    expect.soft(values(name), path + ' ' + name).toEqual([expect.stringMatching(value)])
  for (const name of ['set-cookie', 'x-powered-by'])
    expect.soft(values(name), path + ' ' + name).toEqual([])
  expect.soft(values('server').join(), path + ' server').not.toMatch(/\d/)
}

/** How far the page scrolls sideways, in pixels. */
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** Whether two meetings are held at the same time on a shared day and date. */
function overlap(a: Meeting, b: Meeting) {
  const apart = (from?: string | null, to?: string | null) => !!from && !!to && from > to
  return (
    a.day === b.day &&
    a.start < b.end &&
    b.start < a.end &&
    !apart(a.starts, b.ends) &&
    !apart(b.starts, a.ends)
  )
}

/**
 * The panel on myUNT. It sits in a closed shadow root, which locators cannot enter, so this reads the
 * accessibility tree of the whole page and clicks where a control is drawn.
 */
function panel(page: Page) {
  const session = page.context().newCDPSession(page)
  async function nodes(role: string) {
    const { nodes } = await (await session).send('Accessibility.getFullAXTree')
    return nodes
      .filter((n) => !n.ignored && n.role?.value === role)
      .map((n) => ({
        name: String(n.name?.value ?? ''),
        node: n.backendDOMNodeId!,
        url: n.properties?.find((p) => p.name === 'url')?.value.value,
      }))
  }
  const buttons = async (name: RegExp) => (await nodes('button')).filter((b) => name.test(b.name))
  return {
    buttons,
    text: async () => (await nodes('StaticText')).map((t) => t.name).join(' '),
    /** Where each link with this name leads. */
    links: async (name: string) =>
      (await nodes('link')).filter((l) => l.name === name).map((l) => l.url),
    async click(name: RegExp) {
      await expect.poll(async () => (await buttons(name)).length, String(name)).toBe(1)
      const [{ node: backendNodeId }] = await buttons(name)
      const devtools = await session
      await devtools.send('DOM.scrollIntoViewIfNeeded', { backendNodeId })
      const { quads } = await devtools.send('DOM.getContentQuads', { backendNodeId })
      const [x1, y1, , , x3, y3] = quads[0]
      await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2)
    },
  }
}

test.describe('HTTPS', () => {
  test.skip(!secure, 'The address has no TLS')

  test('redirects plain HTTP to the same address over HTTPS', async ({ request }) => {
    const plain = process.env.PRODUCTION_HTTP_URL || 'http://' + site.hostname
    for (const path of ['/', '/privacy?from=http']) {
      const response = await request.get(plain + path, { maxRedirects: 0 })
      expect([301, 308]).toContain(response.status())
      expect(response.headers().location).toBe('https://' + site.hostname + path)
    }
  })

  test('has a trusted certificate that is not about to expire', async () => {
    const certificate = await new Promise<{ valid_to: string }>((found, failed) => {
      // Connecting fails unless the certificate is valid for this host and its issuer is trusted.
      const socket = connect(
        { host: site.hostname, port: +site.port || 443, servername: site.hostname },
        () => {
          found(socket.getPeerCertificate())
          socket.end()
        },
      )
      socket.setTimeout(10000, () => socket.destroy(new Error('No TLS answer within 10 s')))
      socket.on('error', failed)
    })
    // A rehearsal's certificates last for hours. Public ones are renewed weeks ahead.
    const days = process.env.PRODUCTION_CA ? 0 : 14
    expect(new Date(certificate.valid_to).getTime()).toBeGreaterThan(Date.now() + days * 86400000)
  })
})

test.describe('public website', () => {
  test('forwards visitors of its other names', async ({ request }) => {
    test.skip(service.origin === site.origin, 'The website has one name')
    for (const origin of [service.origin, 'https://www.' + site.host])
      for (const path of ['/', '/planner', '/privacy?from=old']) {
        const response = await request.get(origin + path, { maxRedirects: 0 })
        expect(response.status(), origin + path).toBe(301)
        expect(response.headers().location).toBe(site.origin + path)
      }
  })

  const pages: Record<string, { links?: string[]; text?: RegExp[] }> = {
    '/': { links: ['/planner', '/privacy', '/legal', '/support'] },
    '/privacy': {
      text: [/Limited Use/],
      links: ['mailto:mohammadislam5@my.unt.edu'],
    },
    '/legal': {
      text: [
        /University of North Texas/,
        /Grades LLC/,
        /UNT Grade Distributions/,
        /Data from the University of North Texas was used in the preparation of this product\./,
      ],
      links: ['https://foia.grades.llc/schools/unt/requests/2e79c251'],
    },
    '/support': {
      links: [
        'https://github.com/mislam09/unt-registration-plus/issues',
        'mailto:mohammadislam5@my.unt.edu',
      ],
    },
  }
  for (const [path, { links = [], text = [] }] of Object.entries(pages))
    test('serves ' + path, async ({ page, request }, info) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const response = (await page.goto(path))!
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toMatch(/^text\/html\b/)
      expect(response.headers()['cache-control']).toMatch(/\bno-cache\b/)
      await guarded(response)
      // Search engines may list the page. Either a header or a tag could forbid it.
      const tags = page.locator('meta[name="robots" i], meta[name="googlebot" i]')
      const rules = await tags.evaluateAll((all) => all.map((tag) => tag.getAttribute('content')))
      for (const rule of [response.headers()['x-robots-tag'] ?? '', ...rules])
        expect(rule).not.toMatch(/\b(noindex|none)\b/i)
      await expect(page).toHaveTitle(/UNT Registration Plus/)
      await expect(page.locator('h1')).toBeVisible()
      for (const words of text) await expect(page.locator('body')).toContainText(words)
      for (const link of links)
        await expect(page.locator(`a[href="${link}"]`).first(), link).toBeVisible()
      if (path === '/legal') await expect(page.locator('#grade-data')).toBeVisible()
      // The server is told its public address, which search engines and link previews get from here.
      if (secure) {
        const canonical = page.locator('link[rel="canonical"]')
        await expect(canonical).toHaveAttribute('href', site.origin + path)
        const preview = page.locator('meta[property="og:image"]')
        if (path === '/') {
          const image = await request.get((await preview.getAttribute('content'))!)
          expect(new URL(image.url()).origin).toBe(site.origin)
          expect(image.status()).toBe(200)
          expect(image.headers()['content-type']).toMatch(/^image\//)
        }
      }
      for (const width of [375, 1366]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await sideways(page)).toBe(0)
        const name = path === '/' ? 'home' : path.slice(1)
        await page.screenshot({ path: info.outputPath(`${name}-${width}.png`), fullPage: true })
      }
    })

  test('answers an unknown address with a page', async ({ request }) => {
    const response = await request.get('/no-such-page', { headers: { Accept: 'text/html' } })
    expect(response.status()).toBe(404)
    expect(response.headers()['content-type']).toMatch(/^text\/html\b/)
    const body = await response.text()
    expect(body).toContain('UNT Registration Plus')
    expect(body).not.toMatch(internals)
    await guarded(response)
  })

  test('serves the files that browsers and crawlers ask for', async ({ request }) => {
    const robots = await request.get('/robots.txt')
    expect(robots.status()).toBe(200)
    expect(robots.headers()['content-type']).toMatch(/^text\/plain\b/)
    // Every page may be listed, the planner too. The API asks not to be, in a header that a crawler
    // reads only where it may fetch the address.
    expect(await robots.text()).not.toMatch(/^Disallow: *\//im)
    await guarded(robots)
    const icon = await request.get('/favicon.ico')
    expect(icon.status()).toBe(200)
    expect(icon.headers()['content-type']).toMatch(/^image\//)
    await guarded(icon)
  })

  test('leads the earlier address of the planner to it', async ({ request }) => {
    for (const [path, target] of [
      ['/demo', '/planner'],
      ['/demo/?from=a%20b&x', '/planner?from=a%20b&x'],
    ]) {
      const response = await request.get(path, { maxRedirects: 0 })
      expect(response.status(), path).toBe(308)
      expect(response.headers().location, path).toBe(target)
      await guarded(response)
    }
  })

  test('lets browsers keep files and check pages again', async ({ request }) => {
    const page = await request.get('/planner')
    expect(page.status()).toBe(200)
    expect(page.headers()['cache-control']).toMatch(/\bno-cache\b/)
    expect(page.headers()['x-robots-tag']).toBeUndefined()
    await guarded(page)
    const html = await page.text()
    const again = await request.get('/planner', {
      headers: { 'If-None-Match': page.headers().etag },
    })
    expect(again.status()).toBe(304)
    for (const type of ['js', 'css']) {
      const [, file] = html.match(new RegExp(`(?:src|href)="([^"]*/assets/[^"]+\\.${type})"`)) ?? []
      expect(file, `a versioned ${type} file`).toBeTruthy()
      const asset = await request.get(new URL(file, page.url()).href)
      expect(asset.status()).toBe(200)
      const cache = asset.headers()['cache-control']?.split(/, */).sort()
      expect(cache).toEqual(['immutable', 'max-age=31536000', 'public'])
      if (secure) expect(asset.headers()['content-encoding']).toMatch(/^(br|gzip|zstd)$/)
      await guarded(asset)
    }
    for (const path of ['/fonts/inter-latin-wght-normal.woff2', '/images/planner-week.png']) {
      const file = await request.get(path)
      expect(file.status(), path).toBe(200)
      const cache = file.headers()['cache-control']?.split(/, */).sort()
      expect(cache, path).toEqual(['max-age=86400', 'public'])
      await guarded(file)
    }
  })
})

test.describe('API', () => {
  const preferences: Preferences = {
    travelMinutes: 20,
    earliest: 420,
    latest: 1320,
    openOnly: false,
    minimizeGaps: true,
    fewerDays: false,
    fewerTransfers: true,
    shorterDays: true,
    preferredInstructors: [],
    pinned: [],
    excluded: [],
    blocked: [],
  }

  /** Answers that change with a release or an import may be kept for the given time, no others. */
  async function read(response: APIResponse, status = 200, seconds = 0) {
    expect(response.status(), await response.text()).toBe(status)
    expect(response.headers()['content-type']).toMatch(
      status < 400 ? /^application\/json\b/ : /^application\/problem\+json\b/,
    )
    const cache = response.headers()['cache-control']
    if (seconds) expect(cache?.split(/, */).sort()).toEqual(['max-age=' + seconds, 'public'])
    else expect(cache).toBe('no-store')
    await guarded(response)
    return response.json()
  }

  test('is healthy and supports this release', async ({ request }) => {
    expect(await read(await request.get(api + '/health'))).toEqual({ status: 'up' })
    const meta = await read(await request.get(api + '/meta'))
    expect(shapes.meta(meta), JSON.stringify(meta)).toBe(true)
    expect(olderThan(version, meta.minExtensionVersion)).toBe(false)
    if (meta.notice) test.info().annotations.push({ type: 'notice', description: meta.notice })
  })

  test('has grade records for a known course', async ({ request }) => {
    const url = api + '/grades?code=' + encodeURIComponent(course)
    const answer = await read(await request.get(url), 200, 3600)
    expect(shapes.grades(answer)).toBe(true)
    const records: History[] = answer.records
    const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)
    for (const record of records) {
      expect(record.period).toMatch(/^20\d\d (Spring|Summer|Fall|Winter)$/)
      expect(record.sample).toBe(sum(record.counts))
      // Smaller sections are never published (docs/data.md).
      expect(record.sample).toBeGreaterThanOrEqual(5)
      expect(new URL(record.url)).toMatchObject({ protocol: 'https:', username: '', password: '' })
    }
    // Both releases were imported, and the shares are those of a class rather than of a mistake.
    expect(new Set(records.map((r) => new URL(r.url).host))).toEqual(
      new Set(['foia.grades.llc', 'github.com']),
    )
    expect(records.some((r) => r.period === '2025 Fall')).toBe(true)
    const students = records.reduce((total, r) => total + r.sample, 0)
    const share = records.reduce((total, r) => total + (r.counts.A ?? 0), 0) / students
    expect(students).toBeGreaterThan(1000)
    expect(share).toBeGreaterThan(0.1)
    expect(share).toBeLessThan(0.9)
  })

  test('adds up the same grades for a course and its instructors', async ({ request }) => {
    const url = api + '/grades?code=' + encodeURIComponent(course)
    const { records }: { records: History[] } = await read(await request.get(url), 200, 3600)
    // The extension asks for all courses of a list at once. One without grades is left out.
    const codes = new URLSearchParams([course, 'ZZZZ 0000'].map((code) => ['code', code]))
    const answer = await read(await request.get(api + '/grades/summary?' + codes), 200, 3600)
    expect(shapes.summaries(answer)).toBe(true)
    const [found, ...others]: CourseGrades[] = answer.courses
    expect(found.code).toBe(course)
    expect(others).toEqual([])
    const newest = records.filter((r) => r.url === found.url)
    const students = (some: History[]) => some.reduce((total, r) => total + r.sample, 0)
    expect(found.sample).toBe(students(newest))
    const [{ name, sample }] = found.instructors
    expect(sample).toBe(students(newest.filter((r) => r.instructor === name)))
    const names = new URLSearchParams({ name })
    const known = await read(await request.get(api + '/instructors?' + names), 200, 3600)
    expect(shapes.instructors(known)).toBe(true)
    const [{ courses }]: InstructorGrades[] = known.instructors
    expect(courses.find(({ code }) => code === course)?.sample).toBe(sample)
  })

  /** The planner's terms. The one with fictional classes, for development, is not among them. */
  async function plannerTerms(request: APIRequestContext) {
    const terms = await read(await request.get(api + '/terms'), 200, 300)
    expect(shapes.list(shapes.term)(terms)).toBe(true)
    expect(terms.length).toBeGreaterThan(0)
    for (const term of terms as PlannerTerm[]) {
      expect(term.kind).not.toBe('synthetic')
      expect(term.label).toMatch(/^(Spring|Summer|Fall|Winter) 20\d\d$/)
      expect(term.scope).toMatch(/\w/)
      expect(term.example?.codes.length).toBeGreaterThan(0)
    }
    return terms as PlannerTerm[]
  }

  test('finds the classes of every term', async ({ request }) => {
    for (const { id: term, example } of await plannerTerms(request)) {
      const list = await read(await request.get(api + '/courses', { params: { term, limit: '1' } }))
      expect(shapes.page(list)).toBe(true)
      expect(list.hasMore).toBe(true)
      const [q] = example.codes
      const found = await read(await request.get(api + '/courses', { params: { term, q } }))
      expect(shapes.page(found)).toBe(true)
      expect((found.items as Course[]).map((c) => c.code)).toContain(q)
    }
  })

  test('has grades for the courses and instructors of the example schedules', async ({ request }) => {
    for (const { id: term, example } of await plannerTerms(request)) {
      const codes = new URLSearchParams(example.codes.map((code) => ['code', code]))
      const summary = await read(await request.get(api + '/grades/summary?' + codes), 200, 3600)
      expect((summary.courses as CourseGrades[]).length).toBeGreaterThan(0)
      const params = new URLSearchParams([['term', term], ...example.codes.map((c) => ['codes', c])])
      const courses: Course[] = await read(await request.get(api + '/courses/batch?' + params))
      const taught = courses.flatMap((c) => c.sections.flatMap((s) => s.instructors))
      const names = [...new Set(taught.map(({ name }) => name))].slice(0, 20)
      const known = await read(
        await request.get(api + '/instructors?' + new URLSearchParams(names.map((n) => ['name', n]))),
        200,
        3600,
      )
      expect((known.instructors as InstructorGrades[]).some((i) => i.courses.length > 0)).toBe(true)
    }
  })

  test('builds the example schedule of every term', async ({ request }) => {
    for (const { id: term, example } of await plannerTerms(request))
      await schedules(request, term, example)
  })

  async function schedules(
    request: APIRequestContext,
    term: string,
    { codes, pinned }: PlannerTerm['example'],
  ) {
    const params = new URLSearchParams([['term', term], ...codes.map((code) => ['codes', code])])
    const items: Course[] = await read(await request.get(api + '/courses/batch?' + params))
    expect(items.map((c) => c.code).sort()).toEqual([...codes].sort())
    // Browsers name the page's own origin in this request, which cross-origin rules must admit.
    const answer = await read(
      await request.post(api + '/schedules/generate', {
        headers: { Origin: site.origin },
        data: { term, courses: codes, preferences: { ...preferences, pinned }, limit: 3 },
      }),
    )
    expect(shapes.results(answer)).toBe(true)
    expect(answer.plans.length).toBeGreaterThan(0)
    for (const plan of answer.plans as Plan[]) {
      expect(Object.values(plan.classes).flat()).toEqual(expect.arrayContaining(pinned))
      const chosen = items.filter((c) => c.code in plan.classes)
      expect([...Object.keys(plan.classes), ...(plan.omitted ?? [])].sort()).toEqual([...codes].sort())
      for (const c of chosen)
        expect(c.options.map((o) => [...o].sort())).toContainEqual([...plan.classes[c.code]].sort())
      const meetings = chosen.flatMap((c) =>
        c.sections
          .filter((s) => plan.classes[c.code].includes(s.classNumber))
          .flatMap((s) => s.meetings),
      )
      expect(meetings.filter((m, i) => meetings.slice(i + 1).some((n) => overlap(m, n)))).toEqual([])
    }
  }

  test('answers the extension across origins and no other site', async ({ request }) => {
    const grades = api + '/grades?code=' + encodeURIComponent(course)
    const allowed = (response: APIResponse) => response.headers()['access-control-allow-origin']
    const from = (Origin: string) => request.get(grades, { headers: { Origin } })
    // The browser asks first whether a page may send JSON.
    const ask = (Origin: string) =>
      request.fetch(api + '/schedules/preview', {
        method: 'OPTIONS',
        headers: {
          Origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      })
    const answer = await from(extensionOrigin)
    expect(answer.status()).toBe(200)
    expect(answer.headers()['access-control-expose-headers']).toContain('Retry-After')
    const asked = await ask(extensionOrigin)
    expect(asked.ok()).toBe(true)
    expect(asked.headers()['access-control-allow-methods']).toContain('POST')
    expect(asked.headers()['access-control-allow-headers']?.toLowerCase()).toContain('content-type')
    // Refusals are readable too, so the extension can say what is wrong.
    const refused = await request.get(api + '/grades', { headers: { Origin: extensionOrigin } })
    expect(refused.status()).toBe(400)
    for (const response of [answer, asked, refused]) {
      expect(['*', extensionOrigin]).toContain(allowed(response))
      expect(response.headers()['access-control-allow-credentials']).toBeUndefined()
      if (allowed(response) !== '*') expect(response.headers().vary).toMatch(/\bOrigin\b/i)
    }
    // The extension plans only the courses saved from myUNT.
    const terms = await request.get(api + '/terms', { headers: { Origin: extensionOrigin } })
    expect(await read(terms)).toEqual([])
    for (const origin of ['https://example.com', 'https://' + extensionOrigin.slice(19), 'null']) {
      expect(allowed(await from(origin)), origin).toBeUndefined()
      expect(allowed(await ask(origin)), origin).toBeUndefined()
    }
  })

  test('explains errors in JSON without server details', async ({ request }) => {
    // Sent in each request to check that no error repeats what a student typed.
    const typed = 'zz-typed-zz'
    const json = { 'Content-Type': 'application/json' }
    const generate = api + '/schedules/generate'
    const errors: [number, () => Promise<APIResponse>][] = [
      [404, () => request.get(`${api}/missing?q=${typed}`, { headers: { Accept: 'text/html' } })],
      [400, () => request.get(`${api}/grades?course=${typed}`)],
      [400, () => request.get(`${api}/courses?term=any&credits=${typed}`)],
      [405, () => request.get(`${generate}?q=${typed}`)],
      [400, () => request.post(generate, { headers: json, data: `{"${typed}` })],
      [400, () => request.post(generate, { headers: json, data: `{"${typed}":1}` })],
      [415, () => request.post(generate, { headers: { 'Content-Type': 'text/plain' }, data: typed })],
    ]
    for (const [status, send] of errors) {
      const problem = await read(await send(), status)
      expect(problem).toMatchObject({
        status,
        title: expect.stringMatching(/\w/),
        detail: expect.stringMatching(/\w/),
      })
      expect(JSON.stringify(problem)).not.toMatch(internals)
      expect(JSON.stringify(problem)).not.toContain(typed)
    }
  })

  test('keeps management addresses and files private', async ({ request }) => {
    for (const path of ['/actuator/env', '/.git/config', api + '/courses%2Fx']) {
      const response = await request.get(path)
      expect(response.status(), path).toBeGreaterThanOrEqual(400)
      expect(await response.text(), path).not.toMatch(internals)
      await guarded(response)
    }
  })
})

test.describe('planner', () => {
  for (const [size, width] of Object.entries({ wide: 1366, narrow: 375 }))
    test('shows the example schedule in a ' + size + ' window', async ({ page, request }, info) => {
      const terms: PlannerTerm[] = await (await request.get(api + '/terms')).json()
      const [newest] = terms.sort((a, b) => b.starts.localeCompare(a.starts))
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/planner')
      const shown = page.locator('.app-header .term-select')
      // A single term is plain text.
      if (terms.length === 1) await expect(shown).toHaveText(newest.label)
      else await expect(shown.getByLabel('Term')).toHaveValue(newest.id)
      const views: Record<string, () => Promise<unknown>> = {
        week: async () => {
          await page.getByRole('button', { name: 'Week', exact: true }).click()
          await expect(page.locator('.event').first()).toBeVisible()
        },
        list: async () => {
          await page.getByRole('button', { name: 'List', exact: true }).click()
          await expect(page.locator('.agenda-row').first()).toBeVisible()
        },
        courses: async () => {
          const tab = page.getByRole('button', { name: /^Courses \(\d+\)$/ })
          if (await tab.isVisible()) await tab.click()
          await expect(page.getByLabel('Find courses')).toBeVisible()
          await page.getByRole('button', { name: /^In schedule/ }).click()
          for (const code of newest.example.codes)
            await expect(page.locator('.course-link', { hasText: code })).toBeVisible()
        },
      }
      for (const [view, show] of Object.entries(views)) {
        await show()
        await expect(page.locator('body')).not.toContainText(/\b(demo|fictional)\b/i)
        // No control of the header is cut off.
        for (const button of await page.locator('header button').all())
          await expect(button).toBeInViewport({ ratio: 1 })
        expect(await sideways(page)).toBe(0)
        await page.screenshot({ path: info.outputPath(`planner-${size}-${view}.png`) })
      }
    })
})

test.describe('extension', () => {
  test('is a supported release built for the address of the API', async ({ request }) => {
    const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'))
    const { minExtensionVersion } = await (await request.get(service.origin + api + '/meta')).json()
    const age = `package ${manifest.version}, oldest supported ${minExtensionVersion}`
    expect(olderThan(manifest.version, minExtensionVersion), age).toBe(false)
    // The script sets this for the package made from the checkout. Another one may be older.
    if (process.env.PRODUCTION_VERSION) expect(manifest.version).toBe(process.env.PRODUCTION_VERSION)
    expect(manifest.permissions).toEqual(['storage'])
    for (const { matches } of manifest.content_scripts)
      for (const match of matches) expect(match).toMatch(/^https:\/\/my\.unt\.edu\/psc\//)
    // The API admits the extension across origins, so installing it asks for no other address.
    if (secure) expect(manifest.host_permissions ?? []).toEqual([])
    const files = (await readdir(extension, { recursive: true })).filter((f) =>
      /\.(js|json|html)$/.test(f),
    )
    const bases = new Set<string>()
    for (const file of files)
      for (const [address] of (await readFile(join(extension, file), 'utf8')).matchAll(
        /https?:\/\/[\w.:-]+\/api\/v1|https?:\/\/127\.0\.0\.1/g,
      ))
        bases.add(address)
    expect([...bases].filter((b) => !(b + '/').startsWith(service.origin + '/'))).toEqual([])
    expect([...bases]).toContain(service.origin + api)
  })

  test('shows grades, saves options and builds a schedule once the student agrees', async ({}, info) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1366, height: 844 },
      args: [
        '--disable-extensions-except=' + extension,
        '--load-extension=' + extension,
        // Nothing but the planner's own address is reached.
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ' + service.hostname,
        ...(process.env.PRODUCTION_CA ? ['--ignore-certificate-errors'] : []),
      ],
    })
    try {
      const directory = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/SSR_STUDENT_FL.'
      const search = directory + 'SSR_CLSRCH_ES_FL.GBL'
      const detail = directory + 'SSR_MD_SP_FL.GBL'
      const fixture = async (name: string) =>
        '<!doctype html><html lang="en"><body><main>' +
        (await readFile('extension/fixtures/' + name + '.html', 'utf8')) +
        '</main></body></html>'
      // These stand in for myUNT.
      const fixtures: Record<string, string> = {
        [search]: await fixture('search'),
        [detail]: await fixture('class-options'),
      }
      const requests: Request[] = []
      const others: string[] = []
      context.on('request', (request) => {
        const { href, origin } = new URL(request.url())
        if (origin === service.origin) requests.push(request)
        else if (/^https?:/.test(href) && !(href in fixtures)) others.push(href)
      })
      // The popup and the planner, from the moment each opens.
      const problems: string[] = []
      const answered = async (route: string) => {
        const match = () => requests.find((r) => new URL(r.url()).pathname === api + route)
        await expect.poll(() => !!match(), 'a request to ' + route).toBe(true)
        const response = await match()!.response()
        // The browser's messages say why there is none, such as a cross-origin refusal.
        expect(response?.status(), problems.join('\n')).toBe(200)
        return response!
      }

      const page = await context.newPage()
      // Only this page is intercepted. Playwright itself answers the preflight requests of intercepted
      // pages, which would hide an API that refuses the extension.
      await page.route(/^https?:/, (route) => {
        const body = fixtures[route.request().url()]
        return body ? route.fulfill({ contentType: 'text/html', body }) : route.abort()
      })
      const ui = panel(page)
      context.on('page', (opened) => void watch(opened, problems, service.origin))

      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
      const open = async (name: string) => {
        const opened = await context.newPage()
        await opened.goto(new URL(name, worker.url()).href)
        return opened
      }
      // Until the student agrees, the extension's pages show the notice and send nothing, and myUNT's
      // pages stay as they were sent.
      const popup = await open('popup.html')
      const early = await open('index.html')
      await expect(early.getByRole('heading', { name: notice.title })).toBeVisible()
      for (const [url, body] of Object.entries(fixtures)) {
        await page.goto(url)
        // The panel would appear within a fraction of a second.
        await page.waitForTimeout(1500)
        const [shown, sent] = await page.evaluate(
          (html) =>
            [document, new DOMParser().parseFromString(html, 'text/html')].map(
              (d) => d.documentElement.outerHTML,
            ),
          body,
        )
        expect(shown).toBe(sent)
      }
      expect(requests.map((r) => r.url())).toEqual([])
      await early.close()

      const stored = () => popup.evaluate(() => chrome.storage.local.get(null))
      await popup.getByRole('button', { name: notice.agree }).click()
      // A published version may have an earlier notice than this checkout.
      await expect.poll(async () => (await stored())[noticeKey]).toEqual({ version: expect.any(Number) })

      await page.goto(search)
      // The listed courses show their grades without a click.
      const { courses } = await (await answered('/grades/summary')).json()
      expect(courses.map((course: { code: string }) => course.code)).toEqual(['CSCE 1030'])
      await expect.poll(ui.text).toMatch(/\b\d\.\d\d\W+average GPA/)
      await ui.click(/grades?( history)?\b.*CSCE 1030/i)
      const { records } = await (await answered('/grades')).json()
      await expect.poll(ui.text).toContain(periodLabel(records[0].period))
      expect(await ui.links('Source: UNT public records')).toEqual([
        service.origin + '/legal#grade-data',
      ])
      await page.screenshot({ path: info.outputPath('extension-grades.png') })

      await page.goto(detail)
      // The instructors of the page are invented, so the service knows none of them.
      await answered('/instructors')
      await expect.poll(ui.text).toContain('No grades in this course yet')
      await page.screenshot({ path: info.outputPath('extension-class-options.png') })
      await ui.click(/^Save all$/)
      await expect.poll(ui.text).toContain('3 of 3 options saved')
      await expect
        .poll(async () => Object.keys(await stored()))
        .toContain('listing:public-2027-Spring:CSCE 1030')
      const opened = context.waitForEvent('page')
      await ui.click(/^Open planner\b/)
      const planner = await opened
      // The terms saved from myUNT are the only ones, and one alone is plain text.
      await expect(planner.locator('.app-header .term-select')).toHaveText(/^Spring 2027/)
      const preview = await answered('/schedules/preview')
      expect((await preview.json()).plans.length).toBeGreaterThan(0)
      await expect(planner.locator('.event').first()).toBeVisible()
      // Schedules are built from times alone.
      expect(preview.request().postData()).not.toMatch(/CSCE|9000\d|Sample|2027/)
      for (const width of [1366, 375]) {
        await planner.setViewportSize({ width, height: 844 })
        expect(await sideways(planner)).toBe(0)
        await planner.screenshot({ path: info.outputPath(`extension-planner-${width}.png`) })
      }
      expect(problems).toEqual([])
      expect(others).toEqual([])
      // The API admits no such header across origins. That the request fails shows that Chrome applied
      // the API's own rules to the planner above.
      const header = planner.evaluate(
        (url) => fetch(url, { headers: { 'X-Unlisted': '1' } }).then(({ status }) => status),
        service.origin + api + '/health',
      )
      await expect(header).rejects.toThrow('Failed to fetch')
    } finally {
      await context.close()
    }
  })
})
