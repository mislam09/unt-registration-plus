import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowUpRight, X } from 'lucide-react'
import { api } from '../../shared/api'
import { acceptNotice, notice, readConsent, subscribeConsent } from '../../shared/consent'
import type { Term } from '../../shared/model'
import { classSearch, inExtension, pages } from '../../shared/site'
import { olderThan, version } from '../../shared/version'
import { useResource } from './ui'

/**
 * The app's name, which opens the about dialog under its title once the planner is open. Before
 * then, as while terms load or fail to, it is plain text.
 */
export function Brand({ about }: { about?: () => void }) {
  const name = (
    <>
      <img src="./mark.svg" width="33" height="33" alt="" /> <span>UNT Registration Plus</span>
    </>
  )
  if (!about) return <div className="brand">{name}</div>
  return (
    <button className="brand" onClick={about} aria-label="UNT Registration Plus · About">
      {name}
    </button>
  )
}

/** Selects what takes the focus from the page that the planner replaces, or is empty. */
let nextFocus = ''

/** Names what the planner focuses when it opens in place of the focused element. */
export function focusNext(selector: string) {
  nextFocus = selector
}

/** Focuses what `focusNext` named, unless the focus is still on something. */
export function useNextFocus() {
  useEffect(() => {
    if (nextFocus && document.activeElement === document.body)
      document.querySelector<HTMLElement>(nextFocus)?.focus()
    nextFocus = ''
  }, [])
}

/** A screen before the planner opens. Its heading takes the focus, as it may replace another screen. */
function Screen({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
    focusNext('#schedule-title')
  }, [title])
  return (
    <main className="opening">
      <Brand />
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </main>
  )
}

/**
 * Shows the data notice until the student agrees to it, here or on another page of the extension.
 * Its children are not rendered before then, so none of them can call the API.
 */
export function NoticeGate({ children }: { children: ReactNode }) {
  const [agreed, setAgreed] = useState<boolean>()
  const [declined, setDeclined] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const stop = subscribeConsent(setAgreed)
    void readConsent().then(setAgreed)
    return stop
  }, [])
  if (agreed === undefined) return null
  if (agreed) return children
  if (declined)
    return (
      <Screen title="UNT Registration Plus is off">
        <p>It reads nothing on myUNT and sends nothing until you agree to the data notice.</p>
        <button className="primary" onClick={() => setDeclined(false)}>
          Read the notice
        </button>
      </Screen>
    )
  return (
    <Screen title={notice.title}>
      <p>{notice.intro}</p>
      {notice.points.map(({ heading, text }) => (
        <section key={heading}>
          <h2>{heading}</h2>
          <p>{text}</p>
        </section>
      ))}
      <a href={pages.privacy} target="_blank" rel="noreferrer">
        Privacy policy <ArrowUpRight />
      </a>
      <div className="opening-actions answer">
        {error && (
          <p role="alert" className="warning">
            {error}
          </p>
        )}
        <button
          className="primary"
          onClick={() =>
            acceptNotice().catch(() => setError('Chrome did not save your answer. Try again.'))
          }
        >
          {notice.agree}
        </button>
        <button className="text" onClick={() => setDeclined(true)}>
          {notice.decline}
        </button>
      </div>
    </Screen>
  )
}

/** What a student sees before anything is saved. Saving a course opens the planner in its place. */
export function FirstRun({ catalogs, open }: { catalogs: Term[]; open: (id: string) => void }) {
  return (
    <Screen title="Save your first course">
      <p>Your weekly schedule starts with the class options you save from myUNT.</p>
      <ol>
        <li>
          Open myUNT class search and choose <b>Search for Classes</b>.
        </li>
        <li>Pick a term, then search for a course such as CSCE 1030.</li>
        <li>
          Open the course and select <b>Save options</b> in the UNT Registration Plus panel.
        </li>
        <li>Come back to this tab to build your week.</li>
      </ol>
      <div className="opening-actions">
        <a className="primary" href={classSearch} target="_blank" rel="noreferrer">
          Open class search <ArrowUpRight />
        </a>
        {catalogs.map((term) => (
          <button key={term.id} className="secondary" onClick={() => open(term.id)}>
            Browse {term.label}
          </button>
        ))}
      </div>
    </Screen>
  )
}

/** Names the website's planner a demo in every view, and leads to the page about the extension. */
export function DemoBanner() {
  return (
    <aside className="demo-banner" aria-label="Demo">
      <b>Demo with fictional classes</b>
      <a href={pages.home}>See the extension</a>
    </aside>
  )
}

/** A sentence above the planner, with any actions of its own beside the one that dismisses it. */
export function Message({
  text,
  dismiss,
  children,
}: {
  text?: string | false | null
  dismiss: () => void
  children?: ReactNode
}) {
  // The status stays in place, so that its text is announced when it arrives, without its buttons.
  return (
    <div className={text ? 'notice' : undefined}>
      <p role="status">{text}</p>
      {text && (
        <span className="notice-actions">
          {children}
          <button
            className="icon"
            aria-label="Dismiss message"
            onClick={() => {
              dismiss()
              document.querySelector('h1')?.focus()
            }}
          >
            <X />
          </button>
        </span>
      )}
    </div>
  )
}

/**
 * What the service says to every release: that this extension is too old for it, or a plain sentence
 * such as a planned outage. A service that says nothing shows nothing.
 */
export function ServiceMessages() {
  const meta = useResource('meta', (signal) => api.meta(signal)).data
  const [dismissed, dismiss] = useState(false)
  const outdated = inExtension && !!meta && olderThan(version, meta.minExtensionVersion)
  return (
    <>
      <div className={outdated ? 'notice update' : undefined}>
        <p role="status">
          {outdated && (
            <>
              <b>Update the extension.</b> The planner service needs version {meta.minExtensionVersion}{' '}
              or later, and this is {version}. On Chrome’s extensions page, turn on <b>Developer mode</b>{' '}
              and select <b>Update</b>.{' '}
              <a href={pages.update} target="_blank" rel="noreferrer">
                How to update
              </a>
            </>
          )}
        </p>
        {outdated && (
          <button
            className="secondary"
            onClick={() => void chrome.tabs.create({ url: 'chrome://extensions' })}
          >
            Open extensions page
          </button>
        )}
      </div>
      <Message text={!dismissed && meta?.notice} dismiss={() => dismiss(true)} />
    </>
  )
}
