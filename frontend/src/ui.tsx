import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { X, RotateCcw } from 'lucide-react'
import { offlineMessage, ServiceError } from '../../shared/api'

/** What to tell the student about a request that failed. */
export function failureText(error: unknown) {
  const { name, message } = (error ?? {}) as Partial<Error>
  const unanswered = error instanceof TypeError || name === 'TimeoutError'
  if (!unanswered) return message || 'Please try again.'
  return navigator.onLine ? 'The planner is not responding. Try again in a few minutes.' : offlineMessage
}

/**
 * Loads `key` and aborts superseded requests. `previous` keeps the last successful value
 * so callers can show it, marked as updating, while a new key loads. A disabled resource
 * stays loading without sending a request. `status` is the HTTP status of a refused request.
 */
export function useResource<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  delay = 0,
  enabled = true,
) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string; status?: number }>({
    key: '',
  })
  const [previous, setPrevious] = useState<T>()
  const [version, setVersion] = useState(0)
  const current = JSON.stringify([key, version])
  const fetchValue = useEffectEvent(load)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetchValue(controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return
          setPrevious(data)
          setState({ key: current, data })
        })
        .catch((error) => {
          if (controller.signal.aborted) return
          const status = error instanceof ServiceError ? error.status : undefined
          setState({ key: current, error: failureText(error), status })
        })
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [current, delay, enabled])
  return {
    data: state.key === current ? state.data : undefined,
    previous,
    discardPrevious: () => setPrevious(undefined),
    error: state.key === current ? state.error : undefined,
    status: state.key === current ? state.status : undefined,
    loading: state.key !== current,
    retry: () => setVersion((v) => v + 1),
  }
}

/**
 * A failure message for display beside a Try again button, without closing advice to try again
 * that would repeat it, as in "The planner is busy. Try again in a minute."
 */
export const beside = (message: string) => message.replace(/ ?Try again[^.]*\.$/, '') || message

/** What stands beside the Try again of grades that did not load, whichever view shows them. */
export const gradesFailure = (error: string) =>
  'Grades did not load.' + (error === offlineMessage ? ' ' + offlineMessage : '')

/** The element focused just after the last retry began, until a failure shows or focus moves. */
let retried: Element | null = null

/**
 * Runs a retry that takes away the Try again that began it. Should it fail, the Try again of the
 * failure shown next takes the focus, if the focus is still where the retry left it.
 */
export function retrying(retry: () => void) {
  retry()
  retried = document.activeElement
  document.addEventListener('focusin', () => (retried = null), { once: true })
}

/** A failure's Try again button, which takes the focus back when a retry failed again. */
export function TryAgain({
  retry,
  className,
  children,
}: {
  retry: () => void
  className: string
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const active = document.activeElement
    if (retried && (active === retried || active === document.body)) button.current?.focus()
    retried = null
  }, [])
  return (
    <button ref={button} type="button" className={className} onClick={() => retrying(retry)}>
      {children}
    </button>
  )
}

export function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="failure" role="alert">
      <p>{beside(message)}</p>
      <TryAgain retry={retry} className="secondary">
        <RotateCcw /> Try again
      </TryAgain>
    </div>
  )
}

export function Modal({
  title,
  close,
  children,
  wide = false,
  drawer = false,
  returnFocus,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  drawer?: boolean
  /** Finds a replacement focus target when the element that opened the dialog re-rendered away. */
  returnFocus?: () => HTMLElement | null | undefined
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressedBackdrop = useRef(false)
  const fallback = useEffectEvent(() => returnFocus?.())
  useLayoutEffect(() => {
    const opener = document.activeElement
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      const target =
        opener instanceof HTMLElement && opener.isConnected && opener !== document.body
          ? opener
          : fallback()
      target?.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      className={drawer ? 'drawer' : wide ? 'wide' : ''}
      aria-label={title}
      ref={ref}
      onCancel={close}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === ref.current
      }}
      onClick={(e) => {
        // Close only when the press began on the backdrop, not when a text selection ends there.
        if (e.target === ref.current && pressedBackdrop.current) close()
        pressedBackdrop.current = false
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
