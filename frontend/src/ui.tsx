import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { X, RotateCcw } from 'lucide-react'

export function useResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: '' })
  const [version, setVersion] = useState(0)
  const current = JSON.stringify([key, version])
  const fetchValue = useEffectEvent(load)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetchValue(controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setState({ key: current, data })
        })
        .catch((error) => {
          if (controller.signal.aborted) return
          const message =
            error instanceof TypeError || error?.name === 'TimeoutError'
              ? 'Cannot reach the planner service. Check your connection.'
              : error.message || 'Please try again.'
          setState({ key: current, error: message })
        })
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [current, delay])
  return {
    data: state.key === current ? state.data : undefined,
    error: state.key === current ? state.error : undefined,
    loading: state.key !== current,
    retry: () => setVersion((v) => v + 1),
  }
}

export function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="failure" role="alert">
      <p>{message}</p>
      <button className="secondary" onClick={retry}>
        <RotateCcw /> Try again
      </button>
    </div>
  )
}

export function Modal({
  title,
  close,
  children,
  wide = false,
  drawer = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  drawer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const opener = document.activeElement
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      className={drawer ? 'drawer' : wide ? 'wide' : ''}
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-shell">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
