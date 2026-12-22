// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { notice } from './consent'
import { contact, issues, pages, repository } from './site'

const read = (path: string) => readFileSync(path, 'utf8')
const files = readdirSync('site/pages')
const release = repository + '/releases/latest'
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

it('says on the home page what the extension and the demo send', () => {
  const heading = [...parse('index').querySelectorAll('h2')].find((h2) => plain(h2) === 'Your data')
  const data = plain(heading!.nextElementSibling)
  // The demo sends from the start, so the promise to wait for an agreement names the extension.
  expect(data).toContain('The extension reads and sends nothing until you agree to its data notice.')
  expect(data).toContain(
    'Looking up grades sends the codes of the courses you search, open or save, and the names of instructors without recent grades in a course.',
  )
  expect(data).toContain('Building a schedule sends meeting times and your preferences to the server.')
  expect(data).toContain(
    'The demo on this website sends the searches, courses and preferences you choose',
  )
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
  expect(plain(page.querySelector('main'))).toContain(
    'Data from the University of North Texas was used in the preparation of this product.',
  )
  const [copyright] = /(?<=Copyright \(c\) ).*/.exec(read('LICENSE'))!
  expect(plain(page.querySelector('main'))).toContain('copyright © ' + copyright)
})

it('gives the same semesters on the support page as in the credits', () => {
  const answer = plain(
    [...parse('support').querySelectorAll('h2')].find(
      (h2) => plain(h2) === 'A course has no grade history',
    )!.nextElementSibling,
  )
  const covered = [...parse('legal').querySelectorAll('dt')].flatMap((dt) => plain(dt).split(/, | and /))
  expect(covered).toEqual(['Spring 2023 to Fall 2025', 'Fall 2017', 'Spring 2018', 'Fall 2018'])
  expect(answer.match(/(Spring|Fall) \d{4}( to (Spring|Fall) \d{4})?/g)!.sort()).toEqual(covered.sort())
  expect(answer).toContain('five or more students')
})

it('says how each copy is updated, first one from the store', () => {
  // The extension's messages about an update link here.
  const [path, id] = pages.update.split('#')
  expect(path).toBe('/support')
  const store = parse('support').getElementById(id)!.nextElementSibling!
  expect(plain(store)).toContain('Chrome updates a copy from the Chrome Web Store by itself.')
  expect(plain(store)).toContain('open chrome://extensions, turn on Developer mode and select Update')
  const steps = store.nextElementSibling!
  expect([...steps.querySelectorAll('a')].map((a) => a.href)).toEqual([release, guide])
  expect(plain(steps)).toContain('replace the contents of the extension’s folder')
  expect(plain(steps)).toContain('select the reload arrow on its card at chrome://extensions')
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
      release,
      guide,
      'mailto:' + contact,
    ]).toContain(href)
})

it('gives each image its real size, so the page does not move while it loads', () => {
  const images = [...parse('index').querySelectorAll('figure img')]
  expect(images).toHaveLength(2)
  for (const image of images) {
    const png = readFileSync('docs' + image.getAttribute('src'))
    expect(image.getAttribute('width')).toBe(String(png.readUInt32BE(16)))
    expect(image.getAttribute('height')).toBe(String(png.readUInt32BE(20)))
    expect(image.getAttribute('alt')).not.toBe('')
  }
})
