import { chromium, expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { access, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { BrowserContext, Worker } from '@playwright/test'
import packageJson from '../package.json' with { type: 'json' }
import { noticeKey, noticeVersion } from '../shared/consent'
import type { Capture } from '../shared/public'

// The release command refuses loopback addresses, so the package under test is built for a public
// name that this browser resolves to a server in this file. Nothing is intercepted, because
// Playwright answers preflight requests itself once a route is set. The name lies under the
// maintainer's own at GitHub, so nobody else can take it.
const host = 'planner.mislam09.github.io'
const archive = `unt-registration-plus-${packageJson.version}.zip`
const run = promisify(execFile)

type Request = { method: string; url: string; origin?: string; cookie?: string }
const requests: Request[] = []
let crossOrigin = true
let directory: string
let server: ReturnType<typeof createServer>
let context: BrowserContext
let worker: Worker

/** Runs the release command with one API address and returns the directory it wrote to. */
async function release(name: string, base?: string) {
  const out = join(directory, name)
  await run(process.execPath, ['extension/release.mjs', out], {
    env: { ...process.env, VITE_API_BASE: base },
  })
  return out
}

// A synthetic listing with one class, and the plan the service would return for it.
const capture: Capture = {
  term: '2027 Spring',
  collected: '2026-12-19T18:00:00.000Z',
  course: {
    code: 'CSCE 1030',
    title: 'Sample course',
    credits: 3,
    description: '',
    prerequisites: '',
    corequisites: '',
    sections: [
      {
        classNumber: '90001',
        number: '001',
        component: 'Lecture',
        mode: 'In person',
        status: 'Open',
        seats: 4,
        capacity: 20,
        timing: 'scheduled',
        instructors: [],
        meetings: [
          { day: 1, start: 600, end: 650, campus: 'Denton', room: null, starts: null, ends: null },
        ],
      },
    ],
    options: [['90001']],
    matches: ['90001'],
  },
}
const plan = {
  classes: { C0: ['1'] },
  penalty: 0,
  breakdown: { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 },
  days: 1,
  gapMinutes: 0,
  transfers: 0,
  longestDay: 50,
  outsideMinutes: 0,
}
const record = {
  period: '2025 Fall',
  instructor: 'Synthetic Instructor',
  source: 'Synthetic release',
  url: 'https://records.example/',
  convention: 'Synthetic codes',
  counts: { A: 20, B: 10 },
  sample: 30,
}
const answers: Record<string, unknown> = {
  '/api/v1/meta': { apiVersion: 1, minExtensionVersion: '1.0.0', notice: null },
  '/api/v1/grades': { records: [record], coverage: [] },
  '/api/v1/schedules/preview': { plans: [plan], reasons: [], truncated: false },
}

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'release-build-'))
  const [key, cert] = [join(directory, 'key.pem'), join(directory, 'cert.pem')]
  const request = `req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=${host}`
  await run('openssl', [...request.split(' '), '-keyout', key, '-out', cert])
  server = createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (request, response) => {
      const { method = '', url = '', headers } = request
      requests.push({ method, url, origin: headers.origin, cookie: headers.cookie })
      if (crossOrigin && headers.origin?.startsWith('chrome-extension://')) {
        response.setHeader('Access-Control-Allow-Origin', headers.origin)
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST')
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type')
      }
      const answer = headers.host === host ? answers[url.split('?')[0]] : undefined
      response.setHeader('Content-Type', 'application/json')
      response.statusCode = answer ? 200 : 404
      response.end(method === 'OPTIONS' ? '' : JSON.stringify(answer ?? {}))
    },
  )
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))

  const out = await release('store', `https://${host}/api/v1`)
  const extension = join(directory, 'installed')
  await run('unzip', ['-q', join(out, archive), '-d', extension])
  const target = '127.0.0.1:' + (server.address() as AddressInfo).port
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      `--host-resolver-rules=MAP ${host} ${target}, MAP * ~NOTFOUND`,
      '--ignore-certificate-errors',
    ],
  })
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  // The student has agreed to the data notice and saved one course.
  await worker.evaluate((values) => chrome.storage.local.set(values), {
    [noticeKey]: { version: noticeVersion },
    'listing:public-2027-Spring:CSCE 1030': capture,
  })
})
test.beforeEach(() => {
  requests.length = 0
  crossOrigin = true
})
test.afterAll(async () => {
  await context?.close()
  server?.close()
  await rm(directory, { recursive: true, force: true })
})

test('the release command writes nothing without a public HTTPS address', async () => {
  for (const base of [
    undefined,
    '',
    'http://127.0.0.1:8080/api/v1',
    'https://localhost/api/v1',
    'https://planner.example.com/api/v1',
  ])
    await expect(release('refused', base), base).rejects.toThrow(
      'Set VITE_API_BASE to the public HTTPS address',
    )
  await expect(access(join(directory, 'refused'))).rejects.toThrow('ENOENT')
})

test('the package holds the license terms and asks only for storage and class search', async () => {
  const extension = join(directory, 'installed')
  expect(await readdir(extension)).toContain('manifest.json')
  for (const [name, source] of [
    ['LICENSE.txt', 'LICENSE'],
    ['THIRD-PARTY-NOTICES.txt', 'frontend/public/THIRD-PARTY-NOTICES.txt'],
  ])
    expect(await readFile(join(extension, name), 'utf8'), name).toBe(await readFile(source, 'utf8'))
  // The website's address, which the service fills in, has no place in the extension's page.
  const page = await readFile(join(extension, 'index.html'), 'utf8')
  expect(page).toContain('<title>Schedule Planner · UNT Registration Plus</title>')
  expect(page).not.toMatch(/\{\{|canonical|og:|twitter:|apple-touch-icon/)
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'))
  expect(manifest).toMatchObject({ version: packageJson.version, permissions: ['storage'] })
  expect(Object.keys(manifest).filter((key) => /permissions/.test(key))).toEqual(['permissions'])
  // A new name in each version, or an unpacked copy can keep the worker of the version before.
  expect(manifest.background).toEqual({ service_worker: 'background-' + packageJson.version + '.js' })
  expect(
    await worker.evaluate(
      (origin) => chrome.permissions.contains({ origins: [origin] }),
      `https://${host}/*`,
    ),
  ).toBe(false)
  // Chrome's own wording for the install prompt.
  expect(
    await worker.evaluate(
      (text) => chrome.management.getPermissionWarningsByManifest(text),
      JSON.stringify(manifest),
    ),
  ).toEqual(['Read and change your data on my.unt.edu'])
})

test('building the same source again gives the same bytes, whatever else lies beside it', async () => {
  // Finder, editors and copies leave files with such names, and Git may ignore them.
  const paths = [
    'icons/.release-test',
    'icons/release-test.png~',
    '.#release-test.html',
    'release test.html',
    '._release-test.css',
  ].map((name) => join('extension', name))
  let again: string
  try {
    for (const path of paths) await writeFile(path, 'stray')
    again = await release('again', `https://${host}/api/v1`)
  } finally {
    for (const path of paths) await rm(path, { force: true })
  }
  const listed = async (out: string) =>
    (await run('unzip', ['-Z1', join(out, archive)])).stdout.trim().split('\n')
  expect(await listed(again)).toEqual(await listed(join(directory, 'store')))
  expect(await readFile(join(again, archive))).toEqual(await readFile(join(directory, 'store', archive)))
})

test('the worker reaches the service through its CORS answer alone', async () => {
  const popup = await context.newPage()
  await popup.goto(new URL('popup.html', worker.url()).href)
  const records = (code: string) =>
    popup.evaluate((code) => chrome.runtime.sendMessage({ type: 'records', code }), code)
  const grades = { course: { latest: '2025 Fall', students: 30 } }
  expect(await records('CSCE 1030')).toMatchObject({ ok: true, records: grades })
  const origin = await worker.evaluate(() => location.origin)
  const asked = () => requests.filter((r) => r.url.startsWith('/api/v1/grades'))
  expect(asked()).toEqual([
    { method: 'GET', url: '/api/v1/grades?code=CSCE+1030', origin, cookie: undefined },
  ])
  // Without the header the browser withholds the answer, so no permission stands in for it.
  crossOrigin = false
  expect(await records('MATH 1710')).toMatchObject({ ok: false })
  // The grades that the worker already has need no other request.
  const before = asked().length
  expect(await records('CSCE 1030')).toMatchObject({ ok: true, records: grades })
  expect(asked()).toHaveLength(before)
  await popup.close()
})

test('the planner page builds a schedule from a saved listing', async () => {
  const page = await context.newPage()
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('requestfailed', (request) => problems.push(request.url()))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(response.status() + ' ' + response.url())
  })
  const address = new URL('index.html', worker.url())
  address.search = String(new URLSearchParams({ term: 'public-2027-Spring', add: 'CSCE 1030' }))
  await page.goto(address.href)
  await expect(page.locator('.event')).toHaveCount(1)
  await expect(page.locator('.event')).toContainText('CSCE 1030')
  const origin = await page.evaluate(() => location.origin)
  // The JSON body makes the browser ask first, and the service has to allow that too.
  expect(requests.filter((r) => r.url === '/api/v1/schedules/preview')).toEqual([
    { method: 'OPTIONS', url: '/api/v1/schedules/preview', origin, cookie: undefined },
    { method: 'POST', url: '/api/v1/schedules/preview', origin, cookie: undefined },
  ])
  expect(problems).toEqual([])
  await page.close()
})

test('a saved listing carries the version of its form', async () => {
  const popup = await context.newPage()
  await popup.goto(new URL('popup.html', worker.url()).href)
  // An option is written again only when the page shows something new about it.
  const [section] = capture.course.sections
  const newer = {
    ...capture,
    collected: '2026-12-20T18:00:00.000Z',
    course: { ...capture.course, sections: [{ ...section, seats: 3 }] },
  }
  expect(
    await popup.evaluate((capture) => chrome.runtime.sendMessage({ type: 'choose', capture }), newer),
  ).toEqual({ ok: true, chosen: { options: [['90001']], collected: newer.collected } })
  const key = 'listing:public-2027-Spring:CSCE 1030'
  const stored = await worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key], key)
  expect(stored).toEqual({ ...newer, version: 1 })
  await popup.close()
})
