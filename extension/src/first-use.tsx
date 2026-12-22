import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { acceptNotice, notice, readConsent, subscribeConsent } from '../../shared/consent'
import { classSearch, pages } from '../../shared/site'

/** Whether the student agreed to the data notice, on any page. Undefined until storage answers. */
export function useConsent() {
  const [agreed, setAgreed] = useState<boolean>()
  useEffect(() => {
    const stop = subscribeConsent(setAgreed)
    void readConsent().then(setAgreed)
    return stop
  }, [])
  return agreed
}

export function Title() {
  return (
    <h1>
      <img src="mark.svg" alt="" width="28" />
      UNT Registration Plus
    </h1>
  )
}

/** The heading of a view that can replace another one, which has to be able to take the focus. */
export function Heading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} tabIndex={-1}>
      {children}
    </h2>
  )
}

/** Moves the focus to the heading of what is left when a component leaves the page with its buttons. */
export function useFocusNext() {
  useEffect(() => () => document.querySelector('h2')?.focus(), [])
}

/** The data notice. Agreeing reaches every open page through `useConsent`. */
export function Notice({ onDecline }: { onDecline: () => void }) {
  const [error, setError] = useState('')
  useFocusNext()
  const agree = () => acceptNotice().catch(() => setError('Could not save your answer. Try again.'))
  return (
    <>
      <Heading>{notice.title}</Heading>
      <p>{notice.intro}</p>
      {notice.points.map(({ heading, text }) => (
        <section key={heading}>
          <h3>{heading}</h3>
          <p>{text}</p>
        </section>
      ))}
      <a href={pages.privacy} target="_blank" rel="noreferrer">
        Privacy policy <span aria-hidden="true">↗</span>
      </a>
      <div className="answer">
        {error && <p role="alert">{error}</p>}
        <button className="primary" onClick={agree}>
          {notice.agree}
        </button>
        <button onClick={onDecline}>{notice.decline}</button>
      </div>
    </>
  )
}

export function ClassSearch({ className }: { className?: string }) {
  return (
    <a className={className} href={classSearch} target="_blank" rel="noreferrer">
      Open class search <span aria-hidden="true">↗</span>
    </a>
  )
}

/** How to reach a course on the pages where the extension works. */
export function Steps() {
  return (
    <>
      <Heading id="steps">Find a course</Heading>
      <p>UNT Registration Plus is on. Reload any open myUNT tab to see it there.</p>
      <ol aria-labelledby="steps">
        <li>
          Open myUNT class search and choose <b>Search for Classes</b>. You do not need to sign in.
        </li>
        <li>Pick a term, then search for a course such as CSCE 1030.</li>
        <li>
          Open the course, compare its instructors and select <b>Save</b> beside each option you want.
        </li>
        <li>
          Repeat for your other courses, then select <b>Open planner</b> to build your week.
        </li>
      </ol>
      <ClassSearch className="primary" />
    </>
  )
}
