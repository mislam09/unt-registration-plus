import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Heading, Notice, Steps, Title, useConsent, useFocusNext } from './first-use'

function Off({ onReturn }: { onReturn: () => void }) {
  useFocusNext()
  return (
    <>
      <Heading>UNT Registration Plus is off</Heading>
      <p>
        It reads nothing and sends nothing until you agree to the data notice. To read it later, select
        UNT Registration Plus in Chrome’s Extensions menu.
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
        <>
          <Steps />
          <p>
            To keep the icon in view, select the puzzle piece in Chrome’s toolbar and pin UNT
            Registration Plus.
          </p>
        </>
      ) : agreed === undefined ? null : declined ? (
        <Off onReturn={() => decline(false)} />
      ) : (
        <Notice onDecline={() => decline(true)} />
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Welcome />)
