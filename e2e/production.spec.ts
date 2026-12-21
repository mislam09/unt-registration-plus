import { expect, test as base } from '@playwright/test'
import type { APIResponse, Page, Response } from '@playwright/test'
import { connect } from 'node:tls'
import packageJson from '../package.json' with { type: 'json' }
import { sourceLink } from '../shared/grades'
import type { Course, History, Meeting, Plan, Preferences, Term } from '../shared/model'

// The builds define this constant, which the checks of API answers read as they load.
Object.assign(globalThis, { __VERSION__: packageJson.version })
const shapes = await import('../shared/shapes')
const { olderThan, version } = await import('../shared/version')

const site = new URL(process.env.PRODUCTION_URL!)
const secure = site.protocol === 'https:'
const api = '/api/v1'
const extensionOrigin = 'chrome-extension://' + 'abcdefghijklmnop'.repeat(2)
// A course that the grade import covers.
const course = 'CSCE 1030'

/**
 * Collects what a visitor's browser would report: script errors, blocked content, failed requests
 * and requests to other hosts.
 */
function watch(page: Page) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text())
  })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (/^https?:$/.test(url.protocol) && url.origin !== site.origin)
      problems.push('request to ' + url.origin)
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
  const pages: Record<string, { links?: string[]; text?: RegExp[] }> = {
    '/': { links: ['/demo', '/privacy', '/legal', '/support'] },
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
    test('serves ' + path, async ({ page }, info) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const response = (await page.goto(path))!
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toMatch(/^text\/html\b/)
      expect(response.headers()['cache-control']).toMatch(/\bno-cache\b/)
      await guarded(response)
      await expect(page).toHaveTitle(/UNT Registration Plus/)
      await expect(page.locator('h1')).toBeVisible()
      for (const words of text) await expect(page.locator('body')).toContainText(words)
      for (const link of links)
        await expect(page.locator(`a[href="${link}"]`).first(), link).toBeVisible()
      if (path === '/legal') await expect(page.locator('#grade-data')).toBeVisible()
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
    // A crawler has to read the demo to see that it asks not to be listed.
    expect(await robots.text()).not.toMatch(/^Disallow: *\/(demo.*)?$/im)
    await guarded(robots)
    const icon = await request.get('/favicon.ico')
    expect(icon.status()).toBe(200)
    expect(icon.headers()['content-type']).toMatch(/^image\//)
    await guarded(icon)
  })

  test('lets browsers keep versioned files and check pages again', async ({ request }) => {
    const page = await request.get('/demo')
    expect(page.status()).toBe(200)
    expect(page.headers()['cache-control']).toMatch(/\bno-cache\b/)
    expect(page.headers()['x-robots-tag']).toMatch(/\bnoindex\b/)
    await guarded(page)
    const html = await page.text()
    const again = await request.get('/demo', { headers: { 'If-None-Match': page.headers().etag } })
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
      expect(record.sample).toBeGreaterThanOrEqual(4)
      expect(sourceLink(record.url)).toBeTruthy()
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

  test('schedules courses of the demo term', async ({ request }) => {
    const terms = await read(await request.get(api + '/terms'), 200, 300)
    expect(shapes.list(shapes.term)(terms)).toBe(true)
    const demos = (terms as Term[]).filter((t) => t.kind === 'synthetic')
    expect(demos.map((t) => t.label)).toEqual(['Demo term (fictional classes)'])
    const [{ id: term, starts }] = demos
    // Neither its id nor its dates can be taken for a real semester.
    expect(term).not.toMatch(/20\d\d|spring|summer|fall/i)
    expect(+starts.slice(0, 4)).toBeGreaterThan(2099)

    const found = await read(await request.get(api + '/courses', { params: { term, limit: '3' } }))
    expect(shapes.page(found)).toBe(true)
    const items: Course[] = found.items
    const codes = items.map((c) => c.code)
    expect(codes).toHaveLength(3)
    // Browsers name the page's own origin in this request, which cross-origin rules must admit.
    const answer = await read(
      await request.post(api + '/schedules/generate', {
        headers: { Origin: site.origin },
        data: { term, courses: codes, optional: codes.slice(1), preferences, limit: 3 },
      }),
    )
    expect(shapes.results(answer)).toBe(true)
    expect(answer.plans.length).toBeGreaterThan(0)
    for (const plan of answer.plans as Plan[]) {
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
  })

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
      [400, () => request.get(`${api}/courses?term=demo&credits=${typed}`)],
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

test.describe('demo', () => {
  for (const [size, width] of Object.entries({ wide: 1366, narrow: 375 }))
    test('shows a week of fictional classes in a ' + size + ' window', async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/demo')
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
        },
      }
      for (const [view, show] of Object.entries(views)) {
        await show()
        const banner = page.getByRole('complementary', { name: 'Demo' })
        await expect(banner).toContainText('fictional classes')
        // Neither the banner nor a control of the header is cut off.
        for (const part of [banner, ...(await page.locator('header button').all())])
          await expect(part).toBeInViewport({ ratio: 1 })
        expect(await sideways(page)).toBe(0)
        await page.screenshot({ path: info.outputPath(`demo-${size}-${view}.png`) })
      }
    })
})
