// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'
import { ServiceError } from '../../shared/api'
import { Failure, useResource } from './ui'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

function deferred() {
  let resolve!: (value: string) => void
  const promise = new Promise<string>((r) => (resolve = r))
  return { promise, resolve }
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 5)))

const host = document.createElement('div')
const root = createRoot(host)
afterEach(() => act(() => root.render(null)))

test('a slow response for an earlier key never replaces the current one', async () => {
  const pending: Record<string, ReturnType<typeof deferred>> = { a: deferred(), b: deferred() }
  function Probe({ id }: { id: string }) {
    // The loader ignores the abort signal, like a request that completes after cancellation.
    const r = useResource(id, () => pending[id].promise)
    return <p>{[r.data ?? '-', r.previous ?? '-', r.loading ? 'loading' : 'ready'].join(' ')}</p>
  }
  await act(() => root.render(<Probe id="a" />))
  await settle()
  await act(() => root.render(<Probe id="b" />))
  await settle()
  pending.b.resolve('B')
  await settle()
  expect(host.textContent).toBe('B B ready')
  pending.a.resolve('A')
  await settle()
  expect(host.textContent).toBe('B B ready')
})
test('previous keeps the last value while a new key loads', async () => {
  const pending: Record<string, ReturnType<typeof deferred>> = { a: deferred(), b: deferred() }
  function Probe({ id }: { id: string }) {
    const r = useResource(id, () => pending[id].promise)
    return <p>{[r.data ?? '-', r.previous ?? '-', r.loading ? 'loading' : 'ready'].join(' ')}</p>
  }
  await act(() => root.render(<Probe id="a" />))
  pending.a.resolve('A')
  await settle()
  expect(host.textContent).toBe('A A ready')
  await act(() => root.render(<Probe id="b" />))
  await settle()
  expect(host.textContent).toBe('- A loading')
  pending.b.resolve('B')
  await settle()
  expect(host.textContent).toBe('B B ready')
})
test('a disabled resource sends no request', async () => {
  let calls = 0
  function Probe({ enabled }: { enabled: boolean }) {
    const r = useResource(
      'x',
      async () => {
        calls++
        return 'X'
      },
      0,
      enabled,
    )
    return <p>{[r.data ?? '-', r.loading ? 'loading' : 'ready'].join(' ')}</p>
  }
  await act(() => root.render(<Probe enabled={false} />))
  await settle()
  expect([calls, host.textContent]).toEqual([0, '- loading'])
  await act(() => root.render(<Probe enabled />))
  await settle()
  expect([calls, host.textContent]).toEqual([1, 'X ready'])
})
test('a failure keeps the previous value and reports a refused status', async () => {
  const outcomes: Record<string, () => Promise<string>> = {
    a: async () => 'A',
    b: () => Promise.reject(new ServiceError('Scheduling is busy. Try again shortly.', 429)),
    c: () => Promise.reject(new TypeError('Failed to fetch')),
  }
  function Probe({ id }: { id: string }) {
    const r = useResource(id, outcomes[id])
    return <p>{[r.previous ?? '-', r.error ?? '-', r.status ?? '-'].join(' | ')}</p>
  }
  await act(() => root.render(<Probe id="a" />))
  await settle()
  await act(() => root.render(<Probe id="b" />))
  await settle()
  expect(host.textContent).toBe('A | Scheduling is busy. Try again shortly. | 429')
  await act(() => root.render(<Probe id="c" />))
  await settle()
  expect(host.textContent).toBe('A | Cannot reach the planner service. Check your connection. | -')
})
test('a failure leaves its advice to try again to its Try again button', async () => {
  await act(() =>
    root.render(<Failure message="Scheduling is busy. Try again shortly." retry={() => {}} />),
  )
  expect(host.textContent).toBe('Scheduling is busy. Try again')
  await act(() => root.render(<Failure message="Try again later." retry={() => {}} />))
  expect(host.textContent).toBe('Try again later. Try again')
})
