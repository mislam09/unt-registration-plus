import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ClassOptions } from './class-options'
import type { Listing } from './class-options'
import { consented, supported } from './messages'
import type { Notification } from './messages'
import { detailFrames, noFacts, readFacts, readOptions, searchRows, withFacts } from './parser'
import type { Facts } from './parser'
import { arrangePage } from './place'
import { SearchResults } from './search-results'

const changes = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['hidden', 'aria-hidden', 'aria-expanded', 'class', 'style'],
}
const observer = new MutationObserver(changed)
const detailObserver = new MutationObserver(changed)

/** What the script knows of the course on the page. It goes when the course does. */
type View = { term: string; code: string; facts: Facts; listing: Listing }
let view: View | undefined

/** When each class was first read as it is now, by term and class number. */
const firstRead = new Map<string, { text: string; at: string }>()

/**
 * The last moment at which nothing on the page was unread. Whatever is read after a pause may have
 * been there since.
 */
let current = new Date().toISOString()

/** Notes when each class was read, so that a page left open does not make its seats look newer. */
function readTimes({ term, course }: NonNullable<Listing['capture']>) {
  return new Map(
    course.sections.map((section) => {
      const key = term + ' ' + section.classNumber
      const text = JSON.stringify(section)
      const before = firstRead.get(key)
      const entry = before?.text === text ? before : { text, at: current }
      firstRead.set(key, entry)
      return [section.classNumber, entry.at]
    }),
  )
}

/** The class options on the page, or null when it shows none. */
function readListing(): Listing | null {
  detailObserver.disconnect()
  const { code, capture, unread, rows, listed } = readOptions(document)
  const grid =
    document.querySelector<HTMLElement>('[id$="divSSR_CLS_DTLS_VW$0"]') ??
    document.querySelector<HTMLElement>('tr[id^="SSR_CLS_DTLS_VW$"]')?.closest('table') ??
    null
  if (!capture || !grid) {
    if (rows && grid) return { code, capture: null, read: new Map(), unread, rows: [], grid }
    // myUNT can take the grid away for a moment while it redraws a course.
    if (!document.getElementById('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG')) view = undefined
    return view ? { ...view.listing, rows: [], grid: null } : null
  }
  const facts = view?.term === capture.term && view.code === code ? view.facts : noFacts()
  const details = detailFrames(document)
  for (const page of details) detailObserver.observe(page, changes)
  const known = readFacts(document, details, capture, facts)
  const listing = {
    code,
    capture: withFacts(capture, known),
    read: readTimes(capture),
    unread,
    rows: listed,
    grid,
  }
  view = { term: capture.term, code, facts: known, listing }
  return listing
}

const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** One tree draws everything that the extension adds, each piece into a host of its own. */
let tree: Root | undefined
let shown: Listing | null = null

/** Draws before the browser paints, so that the page never shows a state without the pieces. */
function draw(nodes: Parameters<Root['render']>[0]) {
  tree ??= createRoot(document.createElement('div'))
  flushSync(() => tree!.render(nodes))
}

function clear() {
  shown = null
  view = undefined
  detailObserver.disconnect()
  if (!tree) return
  draw(null)
  arrangePage(false)
}

function refresh() {
  if (on === 'starting') on = true
  else current = new Date().toISOString()
  if (!supported(location.href)) return clear()
  const results = searchRows(document)
  shown = readListing()
  if (tree || results.length || shown) {
    arrangePage(results.length > 0 || shown !== null)
    draw(
      <>
        {results.length > 0 && <SearchResults results={results} />}
        {shown && (
          <ClassOptions
            key={shown.code + ' ' + (shown.capture?.term ?? '')}
            listing={shown}
            latest={latest}
            subscribe={subscribe}
          />
        )}
      </>,
    )
  }
  // What was just added is no change of the page.
  observer.takeRecords()
}

function latest() {
  refresh()
  return shown
}

// Until the student agrees to the data notice, nothing here observes, reads or changes the page.
let on: boolean | 'starting' = false
let timer = 0
let last = 0

/** The shortest time in milliseconds between two readings of the page. */
const pace = 100

/**
 * Reads the page at its first change, before it is painted, and again after more of them. myUNT often
 * makes many changes in a row.
 */
function changed() {
  if (!on || timer) return
  const run = () => {
    timer = 0
    refresh()
    last = performance.now()
  }
  const wait = last + pace - performance.now()
  if (wait <= 0) run()
  else timer = window.setTimeout(run, wait)
}

function frameLoaded({ target }: Event) {
  if (target instanceof HTMLIFrameElement && target.name.startsWith('ptModFrame')) changed()
}

function start() {
  on = 'starting'
  observer.observe(document.body, changes)
  document.addEventListener('load', frameLoaded, true)
  changed()
}

function pause() {
  on = false
  observer.disconnect()
  detailObserver.disconnect()
  document.removeEventListener('load', frameLoaded, true)
  clearTimeout(timer)
  timer = 0
}

/** Asks the worker, because this script cannot read the student's answer from storage itself. */
async function check() {
  const agreed = await consented()
  if (agreed && !on) start()
  if (agreed !== false) return
  pause()
  clear()
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void check()
})
// The page stays visible under the extension's popup, where the student can agree, and gets the
// focus back when it closes.
window.addEventListener('focus', () => {
  if (!on) void check()
})
window.addEventListener('pageshow', check)
window.addEventListener('popstate', changed)
window.addEventListener('pagehide', pause)
chrome.runtime.onMessage.addListener((message: Notification) => {
  if (on && message?.type === 'changed') for (const listener of listeners) listener()
})
void check()
