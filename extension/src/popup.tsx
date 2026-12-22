import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { removeListing } from '../../frontend/src/removal'
import { counted, periodLabel } from '../../shared/grades'
import { captures, storageKey, unreadableCaptures, unreadableMessage } from '../../shared/public'
import type { Capture, Unreadable } from '../../shared/public'
import { ClassSearch, Heading, Notice, Steps, Title, useConsent, useFocusNext } from './first-use'
import { send } from './messages'

type CourseProps = {
  /** The course in full, and its code. */
  name: string
  code: string
  /** The number of saved options. Unknown for a course that cannot be read, which cannot be opened. */
  options?: number
  onOpen?: () => void
  onRemove: () => void
}

function Course({ name, code, options, onOpen, onRemove }: CourseProps) {
  const [sure, ask] = useState(false)
  useFocusNext()
  return (
    <div className="course">
      {onOpen ? <button onClick={onOpen}>{name}</button> : <span>{name}</span>}
      {options && <small>{counted(options, 'option')}</small>}
      <button
        className={sure ? 'remove sure' : 'remove'}
        aria-label={(sure ? 'Confirm removing ' : 'Remove ') + code}
        onClick={(e) => (sure ? e.detail < 2 && onRemove() : ask(true))}
        onBlur={() => ask(false)}
      >
        {sure ? 'Confirm' : 'Remove'}
      </button>
    </div>
  )
}

function Popup() {
  const agreed = useConsent()
  const [saved, setSaved] = useState<{ list: Capture[]; unread: Unreadable[] }>()
  const [error, setError] = useState('')
  async function load() {
    const [list, unread] = await Promise.all([captures(), unreadableCaptures()])
    setSaved({ list, unread })
  }
  useEffect(() => {
    load().catch(() => setError('Could not open your saved courses.'))
  }, [])
  async function remove(key: string) {
    try {
      await removeListing(key)
      await load()
    } catch {
      setError('Could not remove this course.')
    }
  }
  async function open(item?: Capture) {
    const result = await send({ type: 'open', term: item?.term, code: item?.course.code })
    if (result.ok) window.close()
    else setError(result.error)
  }
  const planner = (className?: string) => (
    <button className={className} onClick={() => open()}>
      Open planner <span aria-hidden="true">↗</span>
    </button>
  )
  const ready = agreed !== undefined && (saved || error)
  return (
    <>
      <Title />
      {!!saved?.unread.length && agreed && (
        <>
          <p>{unreadableMessage(saved.unread)}</p>
          {saved.unread.map(({ key, label }) => (
            <Course key={key} name={label} code={label} onRemove={() => remove(key)} />
          ))}
        </>
      )}
      {!ready ? null : !agreed ? (
        <Notice onDecline={() => window.close()} />
      ) : saved?.list.length === 0 ? (
        <>
          <Steps />
          {planner()}
        </>
      ) : (
        <>
          {planner('primary')}
          <Heading>Saved from myUNT</Heading>
          {saved?.list.map((item) => (
            <Course
              key={storageKey(item)}
              name={item.course.code + ' · ' + periodLabel(item.term)}
              code={item.course.code}
              options={item.course.options.length}
              onOpen={() => open(item)}
              onRemove={() => remove(storageKey(item))}
            />
          ))}
          <ClassSearch />
        </>
      )}
      {agreed && error && <p role="alert">{error}</p>}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Popup />)
