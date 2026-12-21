import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { consented, gradeSummary, send, supported } from './messages'
import type { Reply } from './messages'
import { detailFrames, noFacts, readFacts, readOptions, searchRows, withFacts } from './parser'
import type { Facts } from './parser'
import type { Capture } from '../../shared/public'
import colors from '../../shared/colors.css?inline'
import { creditText } from '../../shared/credits'
import { periodLabel } from '../../shared/grades'
import { gradeCredit, issues, pages } from '../../shared/site'

// Unselectable text keeps a page script from reading the panel through a text selection, which
// window.find and Selection.modify can otherwise extend into a closed shadow root. window.find still
// matches displayed text, so the saved state is drawn as generated content, which it does not search.
// The page can measure the host, so that line always reserves the space of a saved date, drawn
// hidden in the same grid cell.
const css = `${colors}
:host {display:block;position:relative;z-index:1}
.panel {font:13px/1.4 system-ui,sans-serif;color:var(--text);padding:4px 0;-webkit-user-select:none;user-select:none}
.options {border:1px solid var(--line);border-radius:6px;background:var(--soft);padding:10px 12px;margin:8px 0}
.row {display:flex;align-items:center;flex-wrap:wrap;gap:6px}
button {display:inline-flex;gap:4px;align-items:center;border-radius:5px;background:white;color:var(--brand);border:1px solid var(--brand-line);font:600 12px/1.3 system-ui,sans-serif;padding:6px 10px;cursor:pointer}
button:hover {background:var(--brand-tint)}
button:focus-visible, a:focus-visible {outline:3px solid #2769ac;outline-offset:2px}
button[aria-disabled=true] {opacity:.6;cursor:default}
button.primary {color:white;background:var(--brand);border-color:var(--brand)}
button.primary:hover {background:var(--brand-dark)}
a {color:var(--brand);text-decoration:underline}
b {margin-right:6px}
p {margin:6px 0 0}
p[role=status]:empty {margin:0}
.warn {color:#7a3e00}
.hint {color:var(--muted);font-size:12px}
ul {display:flex;flex-wrap:wrap;gap:2px 12px;list-style:none;margin:4px 0 0;padding:0;font-variant-numeric:tabular-nums}
li b {margin-right:3px}
.drawn {display:grid;font-variant-numeric:tabular-nums}
.drawn::before,.drawn::after {grid-area:1/1}
.drawn::before {content:attr(data-size);visibility:hidden}
.drawn::after {content:attr(data-text)}
`

type Click = { nativeEvent: Event }

// A fixed digit count and tabular digits give every date the same width in each locale's default
// calendar. The default format does not: the Persian calendar writes some days with one digit.
const dated = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
const savedOn = (date: Date) => 'Last saved ' + date.toLocaleDateString(undefined, dated)
const savedSpace = savedOn(new Date(2000, 11, 28))

function Link({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

/** The class options on the page. Without a capture, none of them could be read. */
type Options = { code: string; capture: Capture | null; unread: number }

/** A Grades button for a search result, or the whole panel above the class options. */
function Panel({ code, options }: { code: string; options?: Options }) {
  const { capture, unread = 0 } = options ?? {}
  const [status, show] = useState('')
  const [saved, save] = useState(false)
  const [saving, setSaving] = useState(false)
  const [collected, setCollected] = useState<string | null>()
  const [loading, setLoading] = useState(false)
  const [reply, setReply] = useState<Reply>()
  const [expanded, expand] = useState(false)
  const count = capture?.course.options.length ?? 0
  const requirements = capture?.course.sections.filter((s) => s.requirements).length ?? 0
  const grades = reply?.ok ? reply.grades : undefined
  useEffect(() => {
    if (capture)
      void send({ type: 'saved', term: capture.term, code }).then((result) => {
        // A save can finish before this answer about the time before it.
        if (result.ok) setCollected((now) => now ?? result.saved)
      })
  }, [])
  // aria-disabled keeps focus on the activated control while it is busy. Only clicks the browser
  // marks as user input act, so a script that obtains a control cannot act through it.
  async function toggle({ nativeEvent }: Click) {
    if (loading || !nativeEvent.isTrusted) return
    if (reply?.ok) return expand(!expanded)
    setLoading(true)
    const result = await send({ type: 'history', code })
    setReply(result)
    expand(result.ok)
    setLoading(false)
  }
  async function store({ nativeEvent }: Click) {
    if (!options || !capture || saving || saved || !nativeEvent.isTrusted) return
    // Changes in the grid can precede the debounced refresh. Save only the options shown.
    const current = supported(location.href) && listing()
    if (!current || !current.capture || signature(current) !== signature(options)) {
      refresh()
      return
    }
    setSaving(true)
    const result = await send({ type: 'save', capture: current.capture })
    save(result.ok)
    show(result.ok ? 'Saved on this device.' : result.error)
    if (result.ok) setCollected(current.capture.collected)
    setSaving(false)
  }
  async function open({ nativeEvent }: Click) {
    if (!nativeEvent.isTrusted) return
    const result = await send({
      type: 'open',
      term: saved ? capture?.term : undefined,
      code: saved ? code : undefined,
    })
    if (!result.ok) show(result.error)
  }
  return (
    <>
      <style>{css}</style>
      <div className={options ? 'panel options' : 'panel'}>
        <div className="row">
          {options && <b>UNT Registration Plus</b>}
          {capture && (
            <button
              className="primary"
              aria-disabled={saving || saved}
              aria-describedby={unread ? 'unread' : undefined}
              onClick={store}
            >
              {saved ? (
                <>
                  Saved <span aria-hidden="true">✓</span>
                </>
              ) : (
                'Save ' +
                (unread ? count + ' of ' + (count + unread) : count) +
                (count + unread === 1 ? ' option' : ' options')
              )}
            </button>
          )}
          {code && (
            <button
              aria-disabled={loading}
              aria-expanded={expanded}
              aria-controls="grades"
              aria-label={'Grades for ' + code}
              title={options ? undefined : 'UNT Registration Plus'}
              onClick={toggle}
            >
              Grades
            </button>
          )}
          {options && (
            <>
              <button onClick={open}>
                Open planner <span aria-hidden="true">↗</span>
              </button>
              <span role="status">{status}</span>
            </>
          )}
        </div>
        {options && (!capture || unread > 0) && (
          <p className="warn">
            <span id="unread">
              {!capture
                ? 'The class options on this page could not be read.'
                : (unread === 1 ? '1 option' : unread + ' options') +
                  ' could not be read and will not be saved.'}
            </span>{' '}
            <Link href={issues}>Report this problem</Link>
          </p>
        )}
        {capture && (
          <>
            <p className="hint">
              {capture.course.credits === null
                ? 'Expand Course Information to include credits and the course description.'
                : creditText(capture.course)}
              {requirements > 0 &&
                ` · Requirements for ${requirements} ${requirements === 1 ? 'section' : 'sections'}`}
            </p>
            <p
              className="hint drawn"
              data-text={
                collected ? savedOn(new Date(collected)) : collected === null ? 'Not saved yet' : ''
              }
              data-size={savedSpace}
            />
          </>
        )}
        <div id="grades">
          <p role="status">
            {loading
              ? 'Loading grades'
              : reply && !reply.ok
                ? reply.error
                : expanded && gradeSummary(code, grades)}
          </p>
          {!loading && reply && !reply.ok && reply.update && (
            <p>
              <Link href={pages.update}>How to update</Link>
            </p>
          )}
          {expanded && (
            <>
              {grades && (
                <ul aria-label={'Grades, ' + periodLabel(grades.period)}>
                  {grades.shares.map(([grade, share]) => (
                    <li key={grade}>
                      <b>{grade}</b>
                      {share.toFixed(1)}%
                    </li>
                  ))}
                </ul>
              )}
              <p className="hint">
                <Link href={pages.gradeData}>{gradeCredit}</Link>
              </p>
            </>
          )}
        </div>
      </div>
    </>
  )
}

type Anchor = HTMLElement | 'options'
type Mount = { signature: string; host: HTMLElement; root: Root }
const mounts = new Map<Anchor, Mount>()
// Presses, releases and clicks end at the panel, so myUNT's row and document handlers neither act on
// them nor observe them without a capture-phase listener.
const contained = (
  'click auxclick dblclick contextmenu keydown keypress keyup ' +
  'pointerdown pointerup mousedown mouseup touchstart touchend'
).split(' ')

let viewed: { term: string; code: string; facts: Facts } | undefined
const detailObserver = new MutationObserver(schedule)
const changes = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['hidden', 'aria-hidden', 'aria-expanded', 'class', 'style'],
}

/** The class options on the page and their grid, or null when it shows none. */
function listing(): (Options & { grid: HTMLElement }) | null {
  detailObserver.disconnect()
  const { code, capture, unread, rows } = readOptions(document)
  const grid =
    document.querySelector<HTMLElement>('[id$="divSSR_CLS_DTLS_VW$0"]') ??
    document.querySelector<HTMLElement>('tr[id^="SSR_CLS_DTLS_VW$"]')?.closest('table')
  if (!capture || !grid) {
    if (!document.getElementById('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG')) viewed = undefined
    return rows && grid ? { grid, code, capture: null, unread } : null
  }
  // PeopleSoft can replace the grid when closing the class dialog.
  if (viewed?.term !== capture.term || viewed.code !== code)
    viewed = { term: capture.term, code, facts: noFacts() }
  const details = detailFrames(document)
  for (const page of details) detailObserver.observe(page, changes)
  viewed.facts = readFacts(document, details, capture, viewed.facts)
  return { grid, code, capture: withFacts(capture, viewed.facts), unread }
}

const signature = ({ code, capture, unread }: Options) =>
  JSON.stringify([code, capture && [capture.term, capture.course], unread])

function refresh() {
  const active = new Set<Anchor>()
  function mount(anchor: HTMLElement, code: string, options?: Options) {
    const id = options ? 'options' : anchor
    active.add(id)
    const key = options ? signature(options) : code
    const existing = mounts.get(id)
    if (existing?.signature === key) {
      if (options && anchor.previousElementSibling !== existing.host) anchor.before(existing.host)
      if (existing.host.isConnected) return
    }
    existing?.root.unmount()
    existing?.host.remove()
    // A custom element the page defined before the host was created would construct it and could
    // reach even a closed root through ElementInternals. The page learns each host's name once it is
    // inserted, so every host gets a new name.
    const host = document.createElement('unt-planner-' + crypto.randomUUID())
    // A closed root keeps the panel's nodes and text out of the DOM that page scripts read.
    const shadow = host.attachShadow({ mode: 'closed' })
    for (const type of contained)
      shadow.addEventListener(type, (e) => e.stopPropagation(), { passive: true })
    const root = createRoot(shadow)
    if (options) anchor.before(host)
    else anchor.append(host)
    root.render(<Panel code={code} options={options} />)
    mounts.set(id, { signature: key, host, root })
  }
  if (supported(location.href)) {
    for (const row of searchRows(document)) mount(row.anchor, row.code)
    const current = listing()
    if (current) mount(current.grid, current.code, current)
  } else {
    viewed = undefined
    detailObserver.disconnect()
  }
  for (const [anchor, { host, root }] of mounts) {
    if (!active.has(anchor)) {
      root.unmount()
      host.remove()
      mounts.delete(anchor)
    }
  }
}

// Until the student agrees to the data notice, nothing here observes, reads or changes the page.
let on = false
let timer = 0
function schedule() {
  if (!on || timer) return
  timer = window.setTimeout(() => {
    timer = 0
    refresh()
  }, 100)
}
const observer = new MutationObserver(schedule)

function frameLoaded({ target }: Event) {
  if (target instanceof HTMLIFrameElement && target.name.startsWith('ptModFrame')) schedule()
}

function start() {
  on = true
  observer.observe(document.body, changes)
  document.addEventListener('load', frameLoaded, true)
  schedule()
}

function pause() {
  on = false
  observer.disconnect()
  detailObserver.disconnect()
  document.removeEventListener('load', frameLoaded, true)
  viewed = undefined
  clearTimeout(timer)
  timer = 0
}

/** Asks the worker, because this script cannot read the student's answer from storage itself. */
async function check() {
  const agreed = await consented()
  if (agreed && !on) start()
  if (agreed !== false) return
  pause()
  for (const { host, root } of mounts.values()) {
    root.unmount()
    host.remove()
  }
  mounts.clear()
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
window.addEventListener('popstate', schedule)
window.addEventListener('pagehide', pause)
void check()
