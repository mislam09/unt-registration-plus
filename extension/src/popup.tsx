import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { periodLabel } from '../../shared/grades'
import { captures, storageKey } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { ClassSearch, Heading, Notice, Steps, Title, useConsent, useFocusNext } from './first-use'
import { send } from './messages'

function Course(props: { name: string; onOpen: () => void; onRemove: () => void }) {
  const { name, onOpen, onRemove } = props
  useFocusNext()
  return (
    <div className="course">
      <button onClick={onOpen}>{name}</button>
      <button aria-label={'Remove ' + name} onClick={onRemove}>
        Remove
      </button>
    </div>
  )
}

function Popup() {
  const agreed = useConsent()
  const [list, setList] = useState<Capture[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    captures()
      .then(setList)
      .catch(() => setError('Could not read saved listings.'))
  }, [])
  async function remove(key: string) {
    try {
      await chrome.storage.local.remove(key)
      setList(await captures())
    } catch {
      setError('Could not remove this listing.')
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
  const ready = agreed !== undefined && (list || error)
  return (
    <>
      <Title />
      {!ready ? null : !agreed ? (
        <Notice onDecline={() => window.close()} />
      ) : list?.length === 0 ? (
        <>
          <Steps />
          {planner()}
        </>
      ) : (
        <>
          {planner('primary')}
          <Heading>Saved from myUNT</Heading>
          {list?.map((item) => (
            <Course
              key={storageKey(item)}
              name={item.course.code + ' · ' + periodLabel(item.term)}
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
