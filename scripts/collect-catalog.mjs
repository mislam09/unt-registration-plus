// Reads the classes of a term from myUNT's public class search, without signing in, and writes the
// snapshot that the importer loads (docs/data.md):
//
//   node scripts/collect-catalog.mjs spring-2027 CACHE
//
// The first argument names a term in collect-catalog-terms.json, and the courses are those of
// collect-catalog-courses.txt. CACHE is a folder outside the repository that keeps each class page as
// the site showed it. The script asks for one page at a time, waits three to five seconds before each
// request and stops at the first page that does not come as expected. Run it again to go on with the
// courses that are not in the cache, or with a new folder to read all of them again.
//
// The pages are then read from the cache by the extension's own parser, so a corrected parser can read
// them again without asking the site.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'
import { snapshot, unsettledModes, words } from './collect-catalog-snapshot.mjs'
import terms from './collect-catalog-terms.json' with { type: 'json' }

const landing = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL'
const results = 'li[id^="PTS_RSLTS_LIST$"]'
const chip = 'a[id^="PTS_BREADCRUMB_PTS_IMG"]'
const rows = 'tr[id^="SSR_CLS_DTLS_VW$"]'
const grid = 'SSR_CLSRCH_F_WK_'

const [id, cache] = process.argv.slice(2)
const term = Object.hasOwn(terms, id ?? '') && terms[id]
if (!term || !cache) throw new Error('usage: node scripts/collect-catalog.mjs TERM CACHE')
const root = resolve(import.meta.dirname, '..')
if ((resolve(cache) + '/').startsWith(root + '/'))
  throw new Error('Keep the cache outside the repository')
await mkdir(cache, { recursive: true })
const list = await readFile(join(import.meta.dirname, 'collect-catalog-courses.txt'), 'utf8')
const codes = list.split('\n').filter(Boolean)

const file = (code, kind) => resolve(cache, code.replace(' ', '-') + kind)
const log = (...words) => console.error(new Date().toTimeString().slice(0, 8), ...words)

/** The extension's parser as a script that a page can run. */
async function parserScript() {
  const { outputFiles } = await build({
    entryPoints: [join(root, 'extension/src/parser.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'classPages',
    target: 'chrome120',
    define: { __VERSION__: '""', 'import.meta.env.VITE_API_BASE': '"https://my.unt.edu/api/v1"' },
  })
  return outputFiles[0].text + ';globalThis.classPages = classPages'
}

/** Waits until myUNT has finished the request it is working on, during which it ignores clicks. */
async function settled(page) {
  await page.waitForTimeout(300)
  await page.waitForFunction(() => !window.loader?.GetInProcess())
}

/** Waits a few seconds, then does what sends the next request and waits for what it brings. */
async function request(page, act, arrived) {
  await sleep(3000 + Math.random() * 2000)
  await act()
  await arrived()
  await settled(page)
}

const shown = (page, selector) => () => page.locator(selector).first().waitFor()

/** Opens the class search for the term, and returns the address of the results for a keyword. */
async function openSearch(page) {
  await page.goto(landing)
  const start = page.getByText('Search for Classes', { exact: true }).first()
  const termLink = 'a[id^="SSR_CSTRMCUR_VW_DESCR"]'
  await request(page, () => start.click(), shown(page, termLink))
  const choice = page.locator(termLink).filter({ hasText: term.myunt }).first()
  await request(page, () => choice.click(), shown(page, '#PTS_KEYWORDS3'))
  await page.locator('#PTS_KEYWORDS3').fill(codes[0])
  await request(page, () => page.locator('#PTS_SRCH_BTN').click(), shown(page, results))
  const address = page.url()
  return (code) => address.replace(/(?<=[?&]SEARCH_TEXT=)[^&]*/, encodeURIComponent(code))
}

/** The values of one group of filters beside the search results, which cover all of the classes. */
const filterValues = (page, name) =>
  page.evaluate((name) => {
    const groups = '[id^="PTS_FACET_PTS_GROUP_BOX$"]'
    const labels = document.querySelectorAll(groups + ',[id^="PTS_SELECT_LBL$"]')
    const values = []
    let group = ''
    for (const label of labels) {
      const value = label.textContent.trim()
      if (label.matches(groups)) group = value
      else if (group === name) values.push(value)
    }
    return values
  }, name)

const exactly = (value) => new RegExp('^\\s*' + value + '\\s*$')

/**
 * Searches for the course among all classes. The search lists open classes only until its filter is taken
 * off. Returns the course's place in the results, or null when it is not offered.
 */
async function search(page, code, addressOf) {
  const none = page.getByText('No results were returned').first()
  const either = () => page.locator(results).first().or(none).waitFor()
  await request(page, () => page.goto(addressOf(code)), either)
  const open = page.locator(chip).filter({ hasText: 'Open Classes' })
  if (await open.count())
    await request(
      page,
      () => open.click(),
      async () => {
        await open.waitFor({ state: 'detached' })
        await either()
      },
    )
  const title = page.locator('a[id^="PTS_LIST_TITLE$"]', { hasText: exactly(code) })
  const found = page.locator(results).filter({ has: title })
  const count = await found.count()
  if (count > 1) throw new Error(code + ' is in the results more than once')
  return count ? found : null
}

/** Opens the class page of a course in the results, with every option and the course's credits. */
async function openCourse(page, found, parser) {
  const title = found.locator('a[id^="PTS_LIST_TITLE$"]')
  await request(page, () => title.click(), shown(page, rows))
  await page.evaluate(parser)
  const credits = page.locator('#' + grid + 'UNITS_RANGE')
  if (!(await credits.isVisible())) await page.locator('a#' + grid + 'SSR_GROUP_BOX_3').click()
  await credits.waitFor()
  await settled(page)
  // A long list starts with fifty options.
  for (;;) {
    const { rest, rows: before } = await read(page)
    if (!rest) return
    const more = page.locator('#' + grid + 'SSR_CHANGE_BTN')
    const longer = ([rows, before]) => document.querySelectorAll(rows).length > before
    await request(
      page,
      () => more.click(),
      () => page.waitForFunction(longer, [rows, before]),
    )
  }
}

/** What the parser reads on this page, with what earlier class details showed. */
const read = (page, details = {}) =>
  page.evaluate((details) => {
    const { classPages } = globalThis
    const { capture, rows, unread, rest } = classPages.readOptions(document)
    if (!capture) return { capture, rows, unread, rest }
    const facts = classPages.readFacts(document, classPages.detailFrames(document), capture, {
      ...classPages.noFacts(),
      sections: details,
    })
    return { capture: classPages.withFacts(capture, facts), rows, unread, rest, details: facts.sections }
  }, details)

/** The session of each option, which the parser does not read. */
const readSessions = (page) =>
  page.locator(rows).evaluateAll((rows) =>
    rows.map((row) => ({
      classes: [...row.textContent.matchAll(/Class Nbr (\d+)/g)].map(([, number]) => number),
      session: row.querySelector('[id^="SSR_DER_CS_GRP_SESSION_CODE"]')?.textContent.trim(),
    })),
  )

/** Opens the details of the classes that meet on dates of their own, which the list does not show. */
async function readDates(page) {
  let { capture, details } = await read(page)
  const unread = capture?.course.sections.filter((s) => s.detailDates === 'unread') ?? []
  for (const { classNumber } of unread) {
    const link = page.locator(`a[id^="${grid}SSR_CMPNT_DESCR_"]:visible`, {
      hasText: new RegExp('Class Nbr ' + classNumber + '$'),
    })
    const detail = page.frameLocator('iframe[name^=ptModFrame]').last()
    const tab = detail.locator('label:visible').filter({ hasText: /^Meeting Information$/ })
    await request(
      page,
      () => link.first().click(),
      () => tab.first().waitFor(),
    )
    await request(
      page,
      () => tab.first().click(),
      () =>
        page.waitForFunction(
          (code) =>
            classPages.detailFrames(document).some((d) => classPages.classDetail(d, code)?.meetings),
          capture.course.code,
        ),
    )
    ;({ capture, details } = await read(page, details))
    await request(
      page,
      () => detail.locator('a[id="#ICCancel"]').click(),
      () => page.locator('iframe[name^=ptModFrame]:visible').waitFor({ state: 'detached' }),
    )
  }
  return details
}

/** Keeps the class page of a course, and what the results and the class details say about it. */
async function readCourse(page, code, addressOf, parser) {
  const found = await search(page, code, addressOf)
  const about = { code, collected: new Date().toISOString(), offered: !!found }
  if (found) {
    const summary = await found.locator('[id*="divPTS_LIST_SUMMARY$"]').innerText()
    about.title = words(summary.split('\n')[0])
    about.modes = await filterValues(page, 'Instruction Mode')
    await openCourse(page, found, parser)
    about.details = await readDates(page)
    const session = await page.context().newCDPSession(page)
    const { data } = await session.send('Page.captureSnapshot')
    await writeFile(file(code, '.mhtml'), data)
    const { rows, unread } = await read(page, about.details)
    log(code, rows, 'options', unread ? `(${unread} not readable)` : '')
  } else log(code, 'is not offered')
  return about
}

/** The options of the course that the search lists for each of these instruction modes. */
async function readModes(page, { code }, modes, addressOf, parser) {
  const filtered = {}
  for (const mode of modes) {
    const found = await search(page, code, addressOf)
    const filter = page.locator('[id^="PTS_SELECT_LBL$"]', { hasText: exactly(mode) })
    await request(
      page,
      () => filter.click(),
      () => page.locator(chip).filter({ hasText: mode }).waitFor(),
    )
    filtered[mode] = []
    // The filters are those of every course in the results.
    if (!(await found.count())) continue
    await openCourse(page, found, parser)
    filtered[mode] = (await read(page)).capture.course.options
  }
  log(code, 'has', modes.join(' and '), 'classes')
  return filtered
}

const cached = async (code) =>
  existsSync(file(code, '.json')) && JSON.parse(await readFile(file(code, '.json'), 'utf8'))
const unsettled = (about) => (about.filtered || !about.offered ? [] : unsettledModes(about.modes))

/** Asks the site for what the cache does not have. */
async function collect(browser, parser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  // myUNT sometimes takes half a minute to answer.
  page.setDefaultTimeout(90000)
  let addressOf
  let code = 'The class search'
  try {
    for (const next of codes) {
      let about = await cached(next)
      if (about && !unsettled(about).length) continue
      addressOf ??= await openSearch(page)
      code = next
      const save = () => writeFile(file(code, '.json'), JSON.stringify(about, null, 2))
      if (!about) {
        about = await readCourse(page, code, addressOf, parser)
        await save()
      }
      const modes = unsettled(about)
      if (modes.length) {
        about.filtered = await readModes(page, about, modes, addressOf, parser)
        await save()
      }
    }
  } catch (error) {
    const picture = resolve(cache, 'stopped.png')
    await page.screenshot({ path: picture }).catch(() => {})
    throw new Error(`${code} could not be read. The page is in ${picture}`, { cause: error })
  } finally {
    await context.close()
  }
}

/** Reads the kept pages. Nothing here asks the site. */
async function readCache(browser, parser) {
  const context = await browser.newContext({ offline: true })
  const page = await context.newPage()
  const courses = []
  for (const code of codes) {
    const about = await cached(code)
    if (about.offered) {
      await page.goto(pathToFileURL(file(code, '.mhtml')).href)
      await page.evaluate(parser)
      Object.assign(about, await read(page, about.details), { sessions: await readSessions(page) })
    }
    courses.push(about)
  }
  await context.close()
  return courses
}

const parser = await parserScript()
const browser = await chromium.launch()
try {
  await collect(browser, parser)
  const { text, report } = snapshot(id, term, await readCache(browser, parser))
  const out = join(root, 'ingestion/catalogs', id + '.json')
  await mkdir(join(root, 'ingestion/catalogs'), { recursive: true })
  await writeFile(out, text)
  console.log(report)
} finally {
  await browser.close()
}
