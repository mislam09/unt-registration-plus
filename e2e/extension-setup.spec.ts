import AxeBuilder from '@axe-core/playwright'
import { chromium, expect, test } from '@playwright/test'
import { appendFile, cp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { notice, noticeKey, noticeVersion } from '../shared/consent'
import type { Capture } from '../shared/public'
import { extensionArgs } from './launch'

// Needs `npm run build` first. No test here calls the planner service.
const extension = resolve('dist/extension')
let context: BrowserContext
let requests: string[]

async function launch(...args: string[]) {
  await context?.close()
  requests = []
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args,
  })
  context.setDefaultTimeout(8000)
  context.on('request', (request) => {
    if (/^http/.test(request.url())) requests.push(request.url())
  })
}
test.beforeEach(() => launch(...extensionArgs(extension)))
test.afterEach(async () => {
  await context?.close()
})

const isWelcome = (page: Page) => new URL(page.url()).pathname === '/welcome.html'
const welcomes = () => context.pages().filter(isWelcome)

/** The page that the installation opened. */
async function welcome() {
  await expect.poll(() => welcomes().length).toBe(1)
  return welcomes()[0]
}

async function popup() {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const page = await context.newPage()
  // Chrome gives the popup's window the width of its body and at most this height.
  await page.setViewportSize({ width: 350, height: 600 })
  await page.goto(new URL('popup.html', worker.url()).href)
  return page
}

const stored = (page: Page) => page.evaluate(() => chrome.storage.local.get(null))
const agree = (page: Page) => page.getByRole('button', { name: notice.agree })
const steps = (page: Page) => page.getByRole('list', { name: 'Find a course' }).getByRole('listitem')
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

async function expectNotice(page: Page) {
  await expect(page.getByRole('heading', { name: notice.title })).toBeVisible()
  await expect(page.getByText(notice.intro)).toBeVisible()
  for (const { heading, text } of notice.points) {
    await expect(page.getByRole('heading', { name: heading })).toBeVisible()
    await expect(page.getByText(text)).toBeVisible()
  }
  await expect(page.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', /\/privacy$/)
  await expect(agree(page)).toBeVisible()
  await expect(page.getByRole('button', { name: notice.decline })).toBeVisible()
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(', '))).toEqual([])
}

// A synthetic listing with one asynchronous section.
const listing: Capture = {
  term: '2027 Spring',
  collected: '2026-12-21T12:00:00.000Z',
  course: {
    code: 'SAMP 1000',
    title: 'Sample course',
    description: '',
    prerequisites: '',
    corequisites: '',
    credits: 3,
    sections: [
      {
        classNumber: '90001',
        number: '001',
        component: 'Section',
        mode: 'Online',
        status: 'Open',
        seats: 5,
        capacity: 30,
        timing: 'async',
        meetings: [],
        instructors: [],
      },
    ],
    options: [['90001']],
    matches: [],
  },
}
const keyOf = (code: string) => 'listing:public-2027-Spring:' + code
const store = (page: Page, entries: object) =>
  page.evaluate((values) => chrome.storage.local.set(values), entries)
const seed = (page: Page, code = listing.course.code) =>
  store(page, { [keyOf(code)]: { ...listing, course: { ...listing.course, code } } })

/** Whether the element can be seen at its top, middle and bottom, with nothing in front of it. */
const uncovered = (element: Locator) =>
  element.evaluate((node) => {
    const { left, top, bottom } = node.getBoundingClientRect()
    return [top + 2, (top + bottom) / 2, bottom - 2].every(
      (y) => document.elementFromPoint(left + 5, y) === node,
    )
  })

test('a fresh install opens the notice, then the steps once the student agrees', async () => {
  const page = await welcome()
  await expect(page).toHaveTitle('Welcome to UNT Registration Plus')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('UNT Registration Plus')
  await expectNotice(page)
  await expect(steps(page)).toHaveCount(0)
  expect(await stored(page)).toEqual({})

  await agree(page).click()
  await expect(steps(page)).toHaveCount(4)
  await expect(steps(page).first()).toContainText('Search for Classes')
  await expect(agree(page)).toHaveCount(0)
  // The button that held the focus is gone, so the next part's heading takes it.
  await expect(page.getByRole('heading', { name: 'Find a course' })).toBeFocused()
  await expect(page.getByText('Reload any open myUNT tab')).toBeVisible()
  // Chrome keeps the icon of a new extension out of sight.
  await expect(page.getByText('pin UNT Registration Plus')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open class search', exact: true })).toHaveAttribute(
    'href',
    /^https:\/\/my\.unt\.edu\/psc\/ps\/EMPLOYEE\/SA\/c\/NUI_FRAMEWORK\.PT_LANDINGPAGE\.GBL$/,
  )
  expect(await stored(page)).toEqual({ [noticeKey]: { version: noticeVersion } })
  await page.reload()
  await expect(steps(page)).toHaveCount(4)
  expect(requests).toEqual([])
})

test('an update keeps the agreement and opens nothing', async ({}, info) => {
  const copy = info.outputPath('extension')
  await cp(extension, copy, { recursive: true })
  const manifest = JSON.parse(await readFile(join(copy, 'manifest.json'), 'utf8'))
  // Records which event Chrome sent, after the extension's own listener has handled it.
  await appendFile(
    join(copy, manifest.background.service_worker),
    'chrome.runtime.onInstalled.addListener(({ reason }) => chrome.storage.local.set({ reason }))',
  )
  await launch('--enable-unsafe-extension-debugging')
  const browser = await context.browser()!.newBrowserCDPSession()
  const load = () => browser.send('Extensions.loadUnpacked', { path: copy })
  const { id } = await load()
  const page = await welcome()
  await agree(page).click()
  await expect
    .poll(() => stored(page))
    .toEqual({ reason: 'install', [noticeKey]: { version: noticeVersion } })
  await page.close()

  // Chrome updates an extension that is loaded again from the same folder.
  await writeFile(join(copy, 'manifest.json'), JSON.stringify({ ...manifest, version: '99.0.0' }))
  await load()
  const view = await context.newPage()
  await view.goto('chrome-extension://' + id + '/popup.html')
  await expect
    .poll(() => stored(view))
    .toEqual({ reason: 'update', [noticeKey]: { version: noticeVersion } })
  expect(await view.evaluate(() => chrome.runtime.getManifest().version)).toBe('99.0.0')
  await expect(steps(view)).toHaveCount(4)
  expect(welcomes()).toEqual([])
})

test('Not now leaves the extension off and the notice within reach', async () => {
  const page = await welcome()
  await page.getByRole('button', { name: notice.decline }).click()
  const off = page.getByRole('heading', { name: 'UNT Registration Plus is off' })
  await expect(off).toBeFocused()
  await expect(page.getByText('It reads nothing and sends nothing until you agree')).toBeVisible()
  await expect(steps(page)).toHaveCount(0)
  expect(await stored(page)).toEqual({})
  await page.getByRole('button', { name: 'Show the notice' }).click()
  await expectNotice(page)
  await expect(page.getByRole('heading', { name: notice.title })).toBeFocused()

  const view = await popup()
  const closed = view.waitForEvent('close')
  // The popup can close before the click is reported as done.
  const decline = view.getByRole('button', { name: notice.decline })
  await decline.click().catch((error) => {
    if (!view.isClosed()) throw error
  })
  await closed
  expect(await stored(page)).toEqual({})
  expect(requests).toEqual([])
})

test('the popup goes from the notice to the steps to saved courses', async () => {
  const page = await welcome()
  const view = await popup()
  await expectNotice(view)
  // Nothing else is offered until the student agrees.
  await expect(view.getByRole('button')).toHaveText([notice.agree, notice.decline])
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  await expect(view.getByText('Reload any open myUNT tab')).toBeVisible()
  // An agreement in one page reaches the others.
  await expect(steps(page)).toHaveCount(4)

  await seed(view)
  await seed(view, 'SAMP 2000')
  await view.reload()
  const course = (code: string) => view.getByRole('button', { name: code + ' · Spring 2027' })
  await expect(course('SAMP 1000')).toBeVisible()
  await expect(course('SAMP 2000')).toBeVisible()
  await expect(view.getByRole('button', { name: 'Open planner', exact: true })).toBeVisible()
  await expect(steps(view)).toHaveCount(0)
  // Each removed row takes its button along, so the heading of what is left gets the focus.
  await view.getByRole('button', { name: 'Remove SAMP 1000' }).click()
  await view.getByRole('button', { name: 'Confirm removing SAMP 1000' }).click()
  await expect(course('SAMP 1000')).toHaveCount(0)
  await expect(course('SAMP 2000')).toBeVisible()
  await expect(view.getByRole('heading', { name: 'Saved from myUNT' })).toBeFocused()
  await view.getByRole('button', { name: 'Remove SAMP 2000' }).click()
  await view.getByRole('button', { name: 'Confirm removing SAMP 2000' }).click()
  await expect(steps(view)).toHaveCount(4)
  await expect(view.getByRole('heading', { name: 'Find a course' })).toBeFocused()
  expect(await stored(view)).toEqual({ [noticeKey]: { version: noticeVersion } })
  expect(requests).toEqual([])
})

test('the popup names saved options that it cannot read and can remove them', async () => {
  const view = await popup()
  const message = view.getByText('This version cannot read the saved options for')
  // Options in the form of a later release, which a rollback leaves behind.
  await store(view, { [keyOf('SAMP 3000')]: { ...listing, version: 99 } })
  await view.reload()
  await expectNotice(view)
  await expect(message).toHaveCount(0)

  await agree(view).click()
  await expect(message).toHaveText(
    'This version cannot read the saved options for SAMP 3000 (Spring 2027). Save them again from myUNT.',
  )
  await expect(steps(view)).toHaveCount(4)
  expect(await overflow(view)).toBe(0)
  await expectAccessible(view)

  await seed(view)
  await view.reload()
  await expect(message).toBeVisible()
  await expect(view.getByRole('button', { name: 'SAMP 1000 · Spring 2027' })).toBeVisible()
  await view.getByRole('button', { name: 'Remove SAMP 3000 (Spring 2027)' }).click()
  await view.getByRole('button', { name: 'Confirm removing SAMP 3000 (Spring 2027)' }).click()
  await expect(message).toHaveCount(0)
  await expect(view.getByRole('heading', { name: 'Saved from myUNT' })).toBeFocused()
  expect(Object.keys(await stored(view)).sort()).toEqual(['data-notice', keyOf('SAMP 1000')])
})

/** The sample listing under another code and class number, with an instructor of its own. */
function saved(code: string, classNumber: string, term = listing.term): Record<string, Capture> {
  const instructors = [{ id: classNumber + '-0', name: 'Sample Instructor' }]
  const sections = listing.course.sections.map((s) => ({ ...s, classNumber, instructors }))
  const course = { ...listing.course, code, sections, options: [[classNumber]] }
  return { ['listing:public-' + term.replace(' ', '-') + ':' + code]: { ...listing, term, course } }
}
const planKey = 'planner:v1:public-2027-Spring'
/** A plan of these courses that prefers the instructor of each class number and has it pinned. */
const planOf = (codes: string[], pinned: string[]) => ({
  codes,
  optional: codes,
  option: 0,
  example: false,
  prefs: {
    pinned,
    excluded: [],
    blocked: [],
    preferredInstructors: pinned.map((n) => n + '-0'),
    latest: 900,
  },
})

test('Remove in the popup also takes the course out of the plan of its term', async () => {
  const view = await popup()
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  const other = { 'planner:v1:public-2027-Summer': planOf(['SAMP 1000'], ['90009']) }
  const unread = { [keyOf('SAMP 3000')]: { ...listing, version: 99 } }
  await store(view, {
    ...saved('SAMP 1000', '90001'),
    ...saved('SAMP 2000', '90002'),
    ...saved('SAMP 1000', '90009', '2027 Summer'),
    ...unread,
    ...other,
    [planKey]: planOf(['SAMP 1000', 'SAMP 2000', 'SAMP 3000'], ['90001', '90002', '90003']),
  })
  await view.reload()
  const remove = async (code: string, row = code + ' · Spring 2027') => {
    const course = view.locator('.course').filter({ hasText: row })
    await course.getByRole('button', { name: 'Remove' }).click()
    await course.getByRole('button', { name: 'Confirm' }).click()
    await expect(view.locator('.course').filter({ hasText: row })).toHaveCount(0)
    return stored(view)
  }
  // What the plan has from the listing that cannot be read stays, as do the hours.
  let kept: Record<string, unknown> = await remove('SAMP 1000')
  expect(kept).not.toHaveProperty([keyOf('SAMP 1000')])
  expect(kept[planKey]).toMatchObject(planOf(['SAMP 2000', 'SAMP 3000'], ['90002', '90003']))
  kept = await remove('SAMP 2000')
  expect(kept[planKey]).toMatchObject(planOf(['SAMP 3000'], ['90003']))
  // The plan goes with the last listing, even one that cannot be read. Another term keeps its own.
  await remove('SAMP 3000', 'SAMP 3000 (Spring 2027)')
  expect(await stored(view)).toEqual({
    [noticeKey]: { version: noticeVersion },
    ...saved('SAMP 1000', '90009', '2027 Summer'),
    ...other,
  })
  expect(requests).toEqual([])
})

test('the popup says when Chrome does not open or remove what is saved', async () => {
  const view = await popup()
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  await store(view, saved('SAMP 1000', '90001'))
  await view.reload()
  await view.evaluate(() => {
    chrome.storage.local.remove = () => Promise.reject(new Error('Synthetic failure'))
  })
  await view.getByRole('button', { name: 'Remove SAMP 1000' }).click()
  await view.getByRole('button', { name: 'Confirm removing SAMP 1000' }).click()
  await expect(view.getByRole('alert')).toHaveText('Could not remove this course.')
  await expect(view.locator('.course')).toHaveCount(1)
  // The answer to the data notice is read by its name, and saved courses with everything else.
  await view.addInitScript(() => {
    const { local } = chrome.storage
    const get = local.get.bind(local) as (keys: unknown) => Promise<object>
    const fail = (keys: unknown) =>
      keys === null ? Promise.reject(new Error('Synthetic failure')) : get(keys)
    Object.assign(local, { get: fail })
  })
  await view.reload()
  await expect(view.getByRole('alert')).toHaveText('Could not open your saved courses.')
})

test('the popup removes a course only with a second click', async () => {
  const view = await popup()
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  await store(view, { ...saved('SAMP 1000', '90001'), ...saved('SAMP 2000', '90002') })
  await view.reload()
  const button = (name: string) => view.getByRole('button', { name, exact: true })
  const before = await stored(view)
  // The second click of a double click does not count.
  await button('Remove SAMP 1000').dblclick()
  await expect(button('Confirm removing SAMP 1000')).toHaveText('Confirm')
  await expect(button('Remove SAMP 2000')).toHaveText('Remove')
  await expectAccessible(view)
  // Going on to something else takes the question back.
  await button('Remove SAMP 2000').click()
  await expect(button('Remove SAMP 1000')).toHaveText('Remove')
  await view.getByRole('heading', { name: 'Saved from myUNT' }).click()
  await expect(button('Remove SAMP 2000')).toHaveText('Remove')
  await view.waitForTimeout(300)
  expect(await stored(view)).toEqual(before)
  await button('Remove SAMP 1000').press('Enter')
  await button('Confirm removing SAMP 1000').press('Enter')
  await expect(view.locator('.course')).toHaveCount(1)
  expect(Object.keys(await stored(view)).sort()).toEqual(['data-notice', keyOf('SAMP 2000')])
})

test('the popup names each saved course and its options on one line', async () => {
  const view = await popup()
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  await store(view, saved('CSCE 1030', '90001', '2027 Summer'))
  await view.reload()
  const row = view.locator('.course')
  await expect(row.locator('small')).toHaveText('1 option')
  // As much as a course can have.
  await row.locator('small').evaluate((count) => (count.textContent = '120 options'))
  const lines = await row.locator('> *').evaluateAll((parts) =>
    parts.map((part) => {
      const text = document.createRange()
      text.selectNodeContents(part)
      return new Set([...text.getClientRects()].map((line) => line.top)).size
    }),
  )
  expect(lines).toEqual([1, 1, 1])
})

test('courses removed in quick succession all leave the plan', async () => {
  const view = await popup()
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  const codes = ['SAMP 1000', 'SAMP 2000', 'SAMP 3000', 'SAMP 4000']
  const numbers = codes.map((_, i) => '9000' + (i + 1))
  await store(view, Object.assign({}, ...codes.map((code, i) => saved(code, numbers[i]))))
  await store(view, { [planKey]: planOf(codes, numbers) })
  await view.reload()
  await expect(view.locator('.course')).toHaveCount(4)
  await view.evaluate(async () => {
    const labeled = (name: string) => document.querySelectorAll<HTMLElement>(`[aria-label^=${name}]`)
    for (const button of [...labeled('Remove')].slice(1)) button.click()
    while (labeled('Confirm').length < 3) await new Promise((resolve) => setTimeout(resolve))
    for (const button of labeled('Confirm')) button.click()
  })
  await expect(view.locator('.course')).toHaveCount(1)
  const kept: Record<string, unknown> = await stored(view)
  const [last] = Object.keys(kept).filter((key) => key.startsWith('listing:'))
  const code = last.replace(/^.*:/, '')
  expect(kept[planKey]).toMatchObject(planOf([code], [numbers[codes.indexOf(code)]]))
})

test('an open planner follows a removal in the popup and does not bring the course back', async () => {
  // The planner opens its saved courses without the service, which no test here calls.
  await context.route('**/api/v1/**', (route) => route.abort())
  const view = await popup()
  await agree(view).click()
  await expect(steps(view)).toHaveCount(4)
  await store(view, { ...saved('SAMP 1000', '90001'), ...saved('SAMP 2000', '90002') })
  await view.reload()
  const planner = await context.newPage()
  await planner.goto(new URL('index.html', view.url()).href)
  const plan = async () => ((await stored(view)) as Record<string, unknown>)[planKey]
  await planner.getByRole('button', { name: 'Add 2 saved courses' }).click()
  await expect.poll(plan).toMatchObject({ codes: ['SAMP 1000', 'SAMP 2000'] })

  await view.getByRole('button', { name: 'Remove SAMP 1000' }).click()
  await view.getByRole('button', { name: 'Confirm removing SAMP 1000' }).click()
  await expect(planner.getByRole('button', { name: 'In schedule 1' })).toBeVisible()
  await expect(planner.locator('.course-row')).toHaveCount(1)
  expect(await plan()).toMatchObject({ codes: ['SAMP 2000'] })
  await view.getByRole('button', { name: 'Remove SAMP 2000' }).click()
  await view.getByRole('button', { name: 'Confirm removing SAMP 2000' }).click()
  await expect(planner.getByRole('heading', { name: 'Save your first course' })).toBeVisible()
  await expect(steps(view)).toHaveCount(4)
  expect(await stored(view)).toEqual({ [noticeKey]: { version: noticeVersion } })

  // Saved again while the same tab is open, the course starts a new plan.
  await store(view, saved('SAMP 2000', '90002'))
  await expect(planner.getByRole('heading', { name: 'Build your week' })).toBeVisible()
  await expect(planner.getByRole('button', { name: 'Add SAMP 2000' }).first()).toBeVisible()
  await expect.poll(plan).toMatchObject({ codes: [] })
})

test('the answer buttons never cover the link that has the focus', async () => {
  const page = await context.newPage()
  const url = (await welcome()).url()
  const policy = page.getByRole('link', { name: 'Privacy policy' })
  // A new load each time, because a reload restores the scroll position.
  const load = async (height: number) => {
    await page.setViewportSize({ width: 1440, height })
    await page.goto('about:blank')
    await page.goto(url)
    await expect(agree(page)).toBeVisible()
  }
  for (const height of [600, 720, 800, 830, 860, 900, 920, 940, 1080]) {
    await load(height)
    await page.keyboard.press('Tab')
    await expect(policy).toBeFocused()
    expect(await uncovered(policy), 'at a height of ' + height).toBe(true)

    // A refused agreement adds a message, which makes the bar higher.
    await load(height)
    await page.evaluate(() => {
      chrome.storage.local.set = () => Promise.reject(new Error('Quota exceeded'))
    })
    await agree(page).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.evaluate(() => scrollTo(0, 0))
    await page.keyboard.press('Shift+Tab')
    await expect(policy).toBeFocused()
    expect(await uncovered(policy), 'at a height of ' + height + ' with a message').toBe(true)
  }
})

test('an agreement that storage refuses is reported and changes nothing', async () => {
  const page = await welcome()
  await page.evaluate(() => {
    chrome.storage.local.set = () => Promise.reject(new Error('Quota exceeded'))
  })
  await agree(page).click()
  await expect(page.getByRole('alert')).toHaveText('Could not save your answer. Try again.')
  await expect(agree(page)).toBeFocused()
  await expect(steps(page)).toHaveCount(0)
})

test('every screen fits its window and passes the accessibility checks', async () => {
  const page = await welcome()
  const view = await popup()
  const inspect = async (name: string) => {
    for (const width of [320, 768, 1366]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await overflow(page), 'welcome, ' + name + ' at ' + width).toBe(0)
    }
    expect(await overflow(view), 'popup, ' + name).toBe(0)
    await expectAccessible(page)
    await expectAccessible(view)
  }
  await expect(agree(page)).toBeVisible()
  // The popup is shorter than its notice, whose buttons stay in view.
  await expect(agree(view)).toBeInViewport({ ratio: 1 })
  await inspect('notice')
  // Tabbing to the link below the text scrolls it clear of the buttons.
  await view.keyboard.press('Tab')
  const policy = view.getByRole('link', { name: 'Privacy policy' })
  await expect(policy).toBeFocused()
  expect(await uncovered(policy)).toBe(true)
  await agree(view).click()
  await expect(steps(page)).toHaveCount(4)
  await expect(steps(view)).toHaveCount(4)
  await inspect('steps')
  await seed(view)
  await view.reload()
  await expect(view.getByText('SAMP 1000 · Spring 2027')).toBeVisible()
  await inspect('saved courses')
})

test('the manifest says what the product does within the store limit', async () => {
  const page = await welcome()
  const manifest = await page.evaluate(() => chrome.runtime.getManifest())
  expect(manifest.description!.length).toBeLessThanOrEqual(132)
  expect(manifest.permissions).toEqual(['storage'])
  await expect(page.getByText(manifest.description!)).toBeVisible()
})
