import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { periodLabel } from '../../shared/grades'
import { captures, storageKey } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { send } from './messages'

function Popup() {
  const [list, setList] = useState<Capture[]>([])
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
  return (
    <>
      <h1>
        <img src="mark.svg" alt="" width="28" />
        UNT Registration Plus
      </h1>
      <button className="primary" onClick={() => open()}>
        Open planner <span aria-hidden="true">↗</span>
      </button>
      <h2>Saved from myUNT</h2>
      {!list.length && <p>Open a course in public class search, then save its visible options here.</p>}
      {list.map((item) => (
        <div key={storageKey(item)}>
          <button onClick={() => open(item)}>
            {item.course.code} · {periodLabel(item.term)}
          </button>
          <button aria-label={'Remove ' + item.course.code} onClick={() => remove(item)}>
            Remove
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      <a
        href="https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL"
        target="_blank"
        rel="noreferrer"
      >
        Public class search <span aria-hidden="true">↗</span>
      </a>
      <small>
        Independent of UNT. Saved options stay in this browser. Verify seats before registering.
      </small>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Popup />)
