import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { periodLabel } from '../../shared/grades'
import { captures, storageKey } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { ClassSearch, Heading, Notice, Steps, Title, useConsent } from './first-use'
import { send } from './messages'

function Popup() {
  const agreed = useConsent()
  const [list, setList] = useState<Capture[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    captures()
      .then(setList)
      .catch(() => setError('Could not read saved listings.'))
  }, [])
  async function remove(item: Capture) {
    try {
      await chrome.storage.local.remove(storageKey(item))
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
            <div className="course" key={storageKey(item)}>
              <button onClick={() => open(item)}>
                {item.course.code} · {periodLabel(item.term)}
              </button>
              <button aria-label={'Remove ' + item.course.code} onClick={() => remove(item)}>
                Remove
              </button>
            </div>
          ))}
          <ClassSearch />
        </>
      )}
      {agreed && error && <p role="alert">{error}</p>}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Popup />)
