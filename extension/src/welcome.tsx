import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Heading, Notice, Steps, Title, useConsent, useFocusNext } from './first-use'

function Off({ onReturn }: { onReturn: () => void }) {
  useFocusNext()
  return (
    <>
      <Heading>UNT Registration Plus is off</Heading>
      <p>
        It reads nothing and sends nothing. To turn it on, select it in Chrome’s Extensions menu or go
        back to the notice.
      </p>
      <button className="primary" onClick={onReturn}>
        Show the notice
      </button>
    </>
  )
}

function Welcome() {
  const agreed = useConsent()
  const [declined, decline] = useState(false)
  return (
    <>
      <Title />
      <p>{chrome.runtime.getManifest().description}</p>
      {agreed ? (
        <Steps />
      ) : agreed === undefined ? null : declined ? (
        <Off onReturn={() => decline(false)} />
      ) : (
        <Notice onDecline={() => decline(true)} />
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Welcome />)
