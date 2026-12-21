import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { consented, gradeSummary, send, supported } from './messages'
import type { Grades } from './messages'
import { detailFrames, noFacts, readFacts, readOptions, searchRows, withFacts } from './parser'
import type { Facts } from './parser'
import type { Capture } from '../../shared/public'
import colors from '../../shared/colors.css?inline'
import { creditText } from '../../shared/credits'
import { periodLabel, underFive } from '../../shared/grades'

// Unselectable text keeps a page script from reading the panel through a text selection, which
// window.find and Selection.modify can otherwise extend into a closed shadow root. window.find still
// matches displayed text, so the saved state is drawn as generated content, which it does not search.
// The page can measure the host, so that line always reserves the space of a saved date, drawn
// hidden in the same grid cell.
const css = `${colors}
:host {display:block;position:relative;z-index:1}
.bar {display:flex;align-items:center;flex-wrap:wrap;gap:6px;font:13px/1.4 system-ui,sans-serif;color:var(--text);padding:5px 0;-webkit-user-select:none;user-select:none}
.full {border:1px solid var(--line);border-radius:6px;background:var(--soft);padding:10px 12px;margin:8px 0}
button {display:inline-flex;gap:4px;align-items:center;border-radius:5px;background:white;color:var(--brand);border:1px solid var(--brand-line);font:600 12px/1.3 system-ui,sans-serif;padding:6px 10px;cursor:pointer}
button:hover {background:var(--brand-tint)}
button:focus-visible, a:focus-visible {outline:3px solid #2769ac;outline-offset:2px}
button[aria-disabled=true] {opacity:.6;cursor:default}
button.primary {color:white;background:var(--brand);border-color:var(--brand)}
button.primary:hover {background:var(--brand-dark)}
b {margin-right:6px}
.warn,.hint {flex-basis:100%}
.warn {color:#7a3e00}
.hint {color:var(--muted);font-size:12px}
.details {flex-basis:100%}
.details ul {display:flex;flex-wrap:wrap;gap:2px 12px;list-style:none;margin:2px 0;padding:0}
.details b {margin-right:3px}
.details a {color:var(--brand);text-decoration:underline}
.details p {margin:4px 0 0;color:var(--muted)}
.drawn {display:grid;font-variant-numeric:tabular-nums}
.drawn::before,.drawn::after {grid-area:1/1}
.drawn::before {content:attr(data-size);visibility:hidden}
.drawn::after {content:attr(data-text)}
`

type Click = { nativeEvent: Event }

// A fixed digit count and tabular digits give every date the same width in each locale's default
// calendar. The default format does not: the Persian calendar writes some days with one digit.
const dated = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
const savedOn = (date: Date) =>
  'Saved on this device · snapshot dated ' + date.toLocaleDateString(undefined, dated) + '.'
const savedSpace = savedOn(new Date(2000, 11, 28))

function Enrichment({
  code,
  capture,
  unread = 0,
}: {
  code: string
  capture?: Capture
  unread?: number
}) {
  const [status, show] = useState('')
  const [saved, save] = useState(false)
  const [busy, setBusy] = useState(false)
  const [expanded, expand] = useState(false)
  const [details, setDetails] = useState<{ grades: Grades | null; saved?: string | null }>()
  const options = capture?.course.options.length ?? 0
  const requirements = capture?.course.sections.filter((s) => s.requirements).length ?? 0
  // aria-disabled keeps focus on the activated control while it is busy. Only clicks the browser
  // marks as user input act, so a script that obtains a control cannot act through it.
  async function history({ nativeEvent }: Click) {
    if (busy || !nativeEvent.isTrusted) return
    expand(!expanded)
    if (expanded || details) return
    setBusy(true)
    const [result, stored] = await Promise.all([
      send({ type: 'history', code }),
      capture && send({ type: 'saved', term: capture.term, code }),
    ])
    show(result.ok ? gradeSummary(result.grades) : result.error)
    if (result.ok)
      setDetails({ grades: result.grades ?? null, saved: stored?.ok ? stored.saved : undefined })
    else expand(false)
    setBusy(false)
  }
  async function store({ nativeEvent }: Click) {
    if (!capture || busy || saved || !nativeEvent.isTrusted) return
    // Changes in the grid can precede the debounced refresh. Save only the options shown.
    const current = supported(location.href) && listing()
    if (!current || signature(current.capture, current.unread) !== signature(capture, unread)) {
      refresh()
      return
    }
    setBusy(true)
    const result = await send({ type: 'save', capture: current.capture })
    save(result.ok)
    show(result.ok ? 'Saved on this device.' : result.error)
    if (result.ok) setDetails((d) => d && { ...d, saved: current.capture.collected })
    setBusy(false)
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
      <div className={capture ? 'bar full' : 'bar'}>
        <b>UNT Registration Plus (independent extension)</b>
        {capture && (
          <>
            <button
              className="primary"
              aria-disabled={busy || saved}
              aria-describedby={unread ? 'unread' : undefined}
              onClick={store}
            >
              {saved ? (
                <>
                  Saved <span aria-hidden="true">✓</span>
                </>
              ) : (
                'Save ' +
                (unread ? options + ' of ' + (options + unread) : options) +
                (options + unread === 1 ? ' option' : ' options')
              )}
            </button>
            {unread > 0 && (
              <span className="warn" id="unread">
                {unread === 1 ? '1 shown option' : unread + ' shown options'} could not be read and will
                not be saved. Review {unread === 1 ? 'it' : 'them'} in myUNT.
              </span>
            )}
          </>
        )}
        <button
          aria-disabled={busy}
          aria-expanded={expanded}
          aria-controls="details"
          onClick={history}
          aria-label={'Grade history for ' + code}
        >
          Grade history
        </button>
        <button onClick={open}>
          Open planner <span aria-hidden="true">↗</span>
        </button>
        <span role="status">{status}</span>
        {capture && (
          <span className="hint">
            {capture.course.credits === null
              ? 'Expand Course Information to include credits and the course description.'
              : creditText(capture.course)}
            {requirements > 0 &&
              ` · Requirements for ${requirements} ${requirements === 1 ? 'section' : 'sections'}`}
          </span>
        )}
        <div className="details" id="details" hidden={!expanded || !details}>
          {details?.grades ? (
            <>
              {details.grades.shares.length > 0 && (
                <ul aria-label={'Recorded grades, ' + periodLabel(details.grades.period)}>
                  {details.grades.shares.map(([grade, share]) => (
                    <li key={grade}>
                      <b>{grade}</b>
                      {share.toFixed(1)}%
                    </li>
                  ))}
                </ul>
              )}
              {details.grades.others && <p>Other codes: {details.grades.others}.</p>}
              <p>
                {details.grades.sample} outcomes in {periodLabel(details.grades.period)} from{' '}
                {details.grades.url ? (
                  <a href={details.grades.url} target="_blank" rel="noreferrer">
                    {details.grades.source}
                  </a>
                ) : (
                  details.grades.source
                )}
                .
                {details.grades.first !== details.grades.period &&
                  ` This series starts in ${periodLabel(details.grades.first)}.`}{' '}
                Past grades do not predict a future section.
              </p>
              {details.grades.coverage.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </>
          ) : (
            details && (
              <>
                <p>No verified grade history for {code}.</p>
                <p>{underFive}</p>
              </>
            )
          )}
          {details?.saved !== undefined && (
            <p
              className="drawn"
              data-text={
                details.saved ? savedOn(new Date(details.saved)) : 'Not saved on this device yet.'
              }
              data-size={savedSpace}
            />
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

function listing() {
  detailObserver.disconnect()
  const { capture, unread } = readOptions(document)
  const grid =
    document.querySelector<HTMLElement>('[id$="divSSR_CLS_DTLS_VW$0"]') ??
    document.querySelector<HTMLElement>('tr[id^="SSR_CLS_DTLS_VW$"]')?.closest('table')
  if (!capture || !grid) {
    if (!document.getElementById('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG')) viewed = undefined
    return null
  }
  // PeopleSoft can replace the grid when closing the class dialog.
  const code = capture.course.code
  if (viewed?.term !== capture.term || viewed.code !== code)
    viewed = { term: capture.term, code, facts: noFacts() }
  const details = detailFrames(document)
  for (const page of details) detailObserver.observe(page, changes)
  viewed.facts = readFacts(document, details, capture, viewed.facts)
  return { grid, capture: withFacts(capture, viewed.facts), unread }
}

const signature = (capture: Capture, unread: number) =>
  JSON.stringify([capture.term, capture.course, unread])

function refresh() {
  const active = new Set<Anchor>()
  function mount(anchor: HTMLElement, code: string, capture?: Capture, unread = 0) {
    const id = capture ? 'options' : anchor
    active.add(id)
    const key = capture ? signature(capture, unread) : code
    const existing = mounts.get(id)
    if (existing?.signature === key) {
      if (capture && anchor.previousElementSibling !== existing.host) anchor.before(existing.host)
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
    if (capture) anchor.before(host)
    else anchor.append(host)
    root.render(<Enrichment code={code} capture={capture} unread={unread} />)
    mounts.set(id, { signature: key, host, root })
  }
  if (supported(location.href)) {
    for (const row of searchRows(document)) mount(row.anchor, row.code)
    const current = listing()
    if (current) mount(current.grid, current.capture.course.code, current.capture, current.unread)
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

function start() {
  on = true
  observer.observe(document.body, changes)
  schedule()
}

function pause() {
  on = false
  observer.disconnect()
  detailObserver.disconnect()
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
document.addEventListener(
  'load',
  (event) => {
    if (event.target instanceof HTMLIFrameElement && event.target.name.startsWith('ptModFrame'))
      schedule()
  },
  true,
)
window.addEventListener('popstate', schedule)
window.addEventListener('pagehide', pause)
void check()
