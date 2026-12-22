import { useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import colors from '../../shared/colors.css?inline'
import styles from './page.css?inline'
import listed from './results.css?inline'

function sheet(text: string) {
  const styles = new CSSStyleSheet()
  styles.replaceSync(text)
  return styles
}

let sheets: { shared: CSSStyleSheet[]; listed: CSSStyleSheet } | undefined

// Presses, releases and clicks end at the host, so myUNT's row and document handlers neither act on
// them nor observe them without a capture-phase listener.
const contained = (
  'click auxclick dblclick contextmenu keydown keypress keyup ' +
  'pointerdown pointerup mousedown mouseup touchstart touchend'
).split(' ')

function createHost(beside: boolean) {
  sheets ??= { shared: [sheet(colors + styles)], listed: sheet(listed) }
  // A custom element the page defined before the host was created would construct it and could reach
  // even a closed root through ElementInternals. The page learns each host's name once it is inserted,
  // so every host gets a new name.
  const host = document.createElement('unt-planner-' + crypto.randomUUID())
  // A closed root keeps the text and controls out of the DOM that page scripts read.
  const root = host.attachShadow({ mode: 'closed' })
  root.adoptedStyleSheets = beside ? [...sheets.shared, sheets.listed] : sheets.shared
  // Beside a course's title only the button has an action of its own. A click on the bar, which is there
  // to be pointed at, is one on the row and opens the course.
  const own = ({ target }: Event) => !beside || !!(target as Element).closest('button')
  for (const type of contained)
    root.addEventListener(type, (e) => own(e) && e.stopPropagation(), { passive: true })
  return { host, root }
}

type Props = {
  /** The element that gets the host as its last child or, with `before`, as its neighbour above. */
  at: HTMLElement
  before?: boolean
  /** For a search result, where the host stands beside the course's title if the list is wide. */
  beside?: boolean
  children: ReactNode
}

/**
 * Draws its children at this place of the page, in a host of its own. myUNT redraws parts of the page
 * and may take the host along, so every rendering puts it back.
 */
export function Place({ at, before = false, beside = false, children }: Props) {
  const [{ host, root }] = useState(() => createHost(beside))
  useLayoutEffect(() => {
    if (before && host.nextElementSibling !== at) at.before(host)
    if (!before && host.parentElement !== at) at.append(host)
  })
  useLayoutEffect(() => () => host.remove(), [])
  return createPortal(children, root)
}

let rules: CSSStyleSheet | undefined

/**
 * The rules for the page itself. myUNT centres the class cells of an option, which keeps a lecture and
 * its lab on the same lines only while every cell is equally high. A search result tells the pieces in
 * it how wide it is, and leaves them room beside a long title.
 */
const pageRules = `
tr[id^="SSR_CLS_DTLS_VW$"] > td { vertical-align: top }
li[id^="PTS_RSLTS_LIST$"] { container-type: inline-size }
@container (min-width: 620px) {
  li[id^="PTS_RSLTS_LIST$"] > [id*="PTS_RSLT_LIST_PTS_GROUPBOX3$"] { max-width: 42% }
}`

/** Applies those rules while the extension adds anything to the page. */
export function arrangePage(on: boolean) {
  const applied = !!rules && document.adoptedStyleSheets.includes(rules)
  if (on === applied) return
  document.adoptedStyleSheets = on
    ? [...document.adoptedStyleSheets, (rules ??= sheet(pageRules))]
    : document.adoptedStyleSheets.filter((one) => one !== rules)
}
