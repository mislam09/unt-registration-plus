// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from './api'
import { notice } from './consent'
import { initial } from '../frontend/src/state'
import type { Filters, Term } from './model'
import { classSearch, contact, issues, pages, repository } from './site'

afterEach(() => vi.unstubAllGlobals())

const read = (path: string) => readFileSync(path, 'utf8')
const files = readdirSync('site/pages')
const download = repository + '/releases/latest/download/unt-registration-plus.zip'
const guide = repository + '/blob/main/docs/user-guide.md#update-or-remove-the-extension'
const html = (name: string) => read('site/pages/' + name + '.html')
const parse = (name: string) => new DOMParser().parseFromString(html(name), 'text/html')
const plain = (element: Element | null) => element!.textContent!.replace(/\s+/g, ' ').trim()

it('says everything in the privacy policy that the data notice says', () => {
  const policy = plain(parse('privacy').querySelector('main'))
  for (const point of notice.points)
    for (const sentence of point.text.split(/(?<=\.) /))
      // Deleting has its own section, which names the same two ways.
      if (!sentence.startsWith('Remove a saved course')) expect(policy).toContain(sentence)
  expect(policy).toContain('select Remove beside it in the extension’s popup')
  expect(policy).toContain('remove the extension from Chrome')
})

/** The text of the paragraph after the heading with these words. */
const answer = (page: string, heading: string) =>
  plain([...parse(page).querySelectorAll('h2')].find((h2) => plain(h2) === heading)!.nextElementSibling)

it('says in the privacy policy what the planner on this website sends', async () => {
  const chosen = 'the courses, classes and instructors you choose'
  const settings = 'your schedule preferences'
  const filters: Record<keyof Filters, string> = {
    q: 'calculus',
    subject: 'MATH',
    credits: '4',
    status: 'open',
    mode: 'In person',
    campus: 'Denton',
    day: '1',
    from: '540',
    to: '900',
    instructor: 'Sample',
  }
  // The words that stand for each field. A new field fails here until the policy describes it.
  const words: Record<string, string> = {
    ...Object.fromEntries(Object.keys(filters).map((key) => [key, 'your searches and filters'])),
    codes: chosen,
    courses: chosen,
    pinned: chosen,
    excluded: chosen,
    preferredInstructors: chosen,
    optional: 'which courses you marked optional',
    preferences: settings,
    earliest: settings,
    latest: settings,
    travelMinutes: settings,
    openOnly: settings,
    minimizeGaps: settings,
    fewerDays: settings,
    fewerTransfers: settings,
    shorterDays: settings,
    blocked: settings,
    code: 'course codes and instructor names',
    name: 'course codes and instructor names',
    // The open term, and the part of a list, which are the same for every student.
    term: '',
    limit: '',
    offset: '',
  }
  const sent = new Set<string>()
  vi.stubGlobal('fetch', async (url: string, init: { body?: string }) => {
    for (const key of new URL(url, 'https://planner.example').searchParams.keys()) sent.add(key)
    const body = JSON.parse(init.body ?? '{}')
    for (const key of [...Object.keys(body), ...Object.keys(body.preferences ?? {})]) sent.add(key)
    return Response.json({})
  })
  const { signal } = new AbortController()
  const { prefs } = initial({ kind: 'official' } as Term)
  // Only the requests matter here. No answer has the fields that a page would read.
  await Promise.allSettled([
    api.search('spring', filters, 0, signal),
    api.batch('spring', ['MATH 1710'], signal),
    api.solve('spring', ['MATH 1710'], [], prefs, signal),
    api.summaries(['MATH 1710']),
    api.grades('MATH 1710'),
    api.instructors(['Avery Sample']),
  ])
  expect([...sent].sort()).toEqual(Object.keys(words).sort())
  const policy = [...parse('privacy').querySelectorAll('p')]
    .map(plain)
    .find((text) => text.startsWith('The planner on this website sends'))
  for (const [field, phrase] of Object.entries(words)) expect(policy, field).toContain(phrase)
  // Copies of this release stay in use until their owners replace them.
  expect(policy).toContain(
    'Version 1.0.0 of the extension can also plan with the classes of this website',
  )
})

it('says on the home page when the extension sends anything and where to read what', () => {
  const data = answer('index', 'Your data')
  // The website's planner sends from the start, so the promise to wait names the extension.
  expect(data).toContain(
    'The extension reads and sends nothing until you agree to its data notice, and it saves your ' +
      'courses and plans in your browser.',
  )
  expect(data).toContain(
    'The privacy policy says what the extension and the planner on this website send to look up ' +
      'grades and build schedules.',
  )
})

it('offers the extension first, then the planner', () => {
  const page = parse('index')
  const [extension, planner] = page.querySelectorAll('.actions a')
  expect(plain(extension)).toBe('Get the extension')
  expect(extension.getAttribute('href')).toMatch(
    /^(#install|https:\/\/chromewebstore\.google\.com\/detail\/.+)$/,
  )
  expect(page.getElementById('install')!.querySelector('a')!.href).toBe(download)
  expect(planner.getAttribute('href')).toBe('/planner')
})

it('installs in the steps that the user guide and the README list', () => {
  const steps = [...parse('index').querySelectorAll('#install li b, #install li code')].map(plain)
  expect(steps).toEqual([
    'unt-registration-plus.zip',
    'chrome://extensions',
    'Developer mode',
    'Load unpacked',
    'Agree and turn on',
  ])
  for (const file of ['docs/user-guide.md', 'README.md']) {
    const written = read(file).replace(/\s+/g, ' ')
    expect(written).toContain('](' + download + ')')
    let place = 0
    for (const step of steps) {
      place = written.indexOf(step, place)
      expect(place, step + ' in its place in ' + file).toBeGreaterThan(0)
    }
  }
  expect(steps.at(-1)).toBe(notice.agree)
})

it('dates the privacy policy', () => {
  const time = parse('privacy').querySelector('.lead time')
  const date = new Date(time?.getAttribute('datetime') + 'T12:00:00Z')
  expect(
    date.getTime(),
    'set the day the policy takes effect in site/pages/privacy.html',
  ).toBeGreaterThan(0)
  const shown = date.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })
  expect(plain(time)).toBe(shown)
})

it('names the operator, the host and the store rules in the privacy policy', () => {
  const page = parse('privacy')
  const policy = plain(page.querySelector('main'))
  expect(policy).toContain('Mohammad Islam makes and operates them')
  expect(policy).toContain(contact)
  expect(policy).toContain('Amazon Web Services hosts the server')
  expect(policy).toContain('until newer addresses replace it or the server restarts')
  expect(policy).toContain('Chrome Web Store User Data Policy, including the Limited Use requirements')
  expect(policy).toContain('never sold')
  expect(policy).toContain('not directed to children')
})

it('credits the grade records and the building data where the grade credit links', () => {
  const page = parse('legal')
  const [path, id] = pages.gradeData.split('#')
  expect(path).toBe('/legal')
  const credits = page.getElementById(id)!.nextElementSibling!.nextElementSibling!
  expect(plain(credits).match(/University of North Texas/g)).toHaveLength(2)
  expect([...credits.querySelectorAll('a')].map((a) => a.href)).toEqual([
    'https://foia.grades.llc/schools/unt/requests/2e79c251',
    'https://github.com/jeffw16/unt-grade-distributions',
  ])
  expect(plain(credits)).toContain('Grades LLC')
  const classes = page.getElementById('classes')!.nextElementSibling!
  expect(classes.querySelector('a')!.href).toBe(classSearch)
  expect(plain(page.querySelector('main'))).toContain(
    'Data from the University of North Texas was used in the preparation of this product.',
  )
  const [copyright] = /(?<=Copyright \(c\) ).*/.exec(read('LICENSE'))!
  expect(plain(page.querySelector('main'))).toContain('copyright © ' + copyright)
})

it('gives the same semesters on the support page as in the credits', () => {
  const history = answer('support', 'A course has no grade history')
  const covered = [...parse('legal').querySelectorAll('dt')].flatMap((dt) => plain(dt).split(/, | and /))
  expect(covered).toEqual(['Spring 2023 to Fall 2025', 'Fall 2017', 'Spring 2018', 'Fall 2018'])
  expect(history.match(/(Spring|Fall) \d{4}( to (Spring|Fall) \d{4})?/g)!.sort()).toEqual(covered.sort())
  expect(history).toContain('fewer than five students')
})

it('says how each copy is updated, first one from GitHub', () => {
  // The extension's messages about an update link here.
  const [path, id] = pages.update.split('#')
  expect(path).toBe('/support')
  const steps = parse('support').getElementById(id)!.nextElementSibling!
  expect([...steps.querySelectorAll('a')].map((a) => a.href)).toEqual([download, guide])
  // Chrome tells unpacked extensions apart by the path of their folder.
  expect(plain(steps)).toContain('A copy from GitHub does not update by itself.')
  expect(plain(steps)).toContain('replace the contents of the extension’s folder with the new files')
  expect(plain(steps)).toContain('Keep the folder’s name and place')
  expect(plain(steps)).toContain('select the reload arrow on its card at chrome://extensions')
  const store = plain(steps.nextElementSibling)
  expect(store).toContain('Chrome updates a copy from there by itself.')
  expect(store).toContain('open chrome://extensions, turn on Developer mode and select Update')
  // GitHub makes the fragment from the heading.
  expect(read('docs/user-guide.md')).toContain('\n## Update or remove the extension\n')
})

it.each(files)('%s has the shared frame and loads nothing but this website’s files', (file) => {
  const name = file.replace('.html', '')
  const page = parse(name)
  expect(page.querySelectorAll('h1')).toHaveLength(1)
  expect(page.documentElement.lang).toBe('en')
  // The policy sent with every page blocks scripts and styles written into it.
  expect(page.querySelectorAll('script, style, [style], iframe, form')).toHaveLength(0)
  const loaded = [...page.querySelectorAll('[src], link:not([rel=canonical])')]
  for (const element of loaded)
    expect(element.getAttribute('src') ?? element.getAttribute('href')).toMatch(/^\/[^/]/)
  const home = parse('index')
  for (const selector of ['body > header', 'body > footer']) {
    page.querySelector(selector)!.querySelector('[aria-current]')?.removeAttribute('aria-current')
    expect(plain(page.querySelector(selector))).toBe(plain(home.querySelector(selector)))
    expect(page.querySelector(selector)!.isEqualNode(home.querySelector(selector))).toBe(true)
  }
  const [, brand] = /--brand: (#[0-9a-f]{6});/.exec(read('shared/colors.css'))!
  expect(page.querySelector('meta[name=theme-color]')!.getAttribute('content')).toBe(brand)
  // Error pages have no address of their own to name.
  const address = page.querySelector('link[rel=canonical]')?.getAttribute('href')
  const meta = (key: string) =>
    page.querySelector(`meta[name="${key}"], meta[property="${key}"]`)?.getAttribute('content')
  if (/^\d/.test(name)) {
    expect(address).toBeUndefined()
    expect(meta('robots')).toBe('noindex')
  } else {
    expect(address).toBe('{{site}}/' + (name === 'index' ? '' : name))
    // What a shared link shows.
    expect(meta('og:url')).toBe(address)
    expect(page.title).toContain(meta('og:title'))
    expect(meta('og:description')).toBe(meta('description'))
    expect(meta('og:image')).toBe('{{site}}/images/planner-week.png')
    expect(meta('twitter:card')).toBe('summary_large_image')
  }
  for (const { href } of page.querySelectorAll<HTMLAnchorElement>(
    'a[href*="mislam09"], a[href^="mailto:"]',
  ))
    expect([
      repository,
      issues,
      repository + '/blob/main/LICENSE',
      download,
      guide,
      'mailto:' + contact,
    ]).toContain(href)
})

it('gives each image its real shape, so the page does not move while it loads', () => {
  const images = [...parse('index').querySelectorAll('figure img')]
  expect(images).toHaveLength(2)
  for (const image of images) {
    const png = readFileSync('docs' + image.getAttribute('src'))
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)]
    const shown = ['width', 'height'].map((side) => Number(image.getAttribute(side)))
    expect(shown[0] / shown[1]).toBe(width / height)
    // A file can have more pixels than the page gives it, for sharp screens, and never fewer.
    expect(width).toBeGreaterThanOrEqual(shown[0])
    expect(image.getAttribute('alt')).not.toBe('')
  }
})
