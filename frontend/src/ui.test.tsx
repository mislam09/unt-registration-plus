// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { offlineMessage, ServiceError } from '../../shared/api'
import { Failure, gradesFailure, useResource } from './ui'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

function deferred() {
  let resolve!: (value: string) => void
  const promise = new Promise<string>((r) => (resolve = r))
  return { promise, resolve }
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 5)))

const host = document.createElement('div')
const root = createRoot(host)
afterEach(async () => {
  await act(() => root.render(null))
  vi.restoreAllMocks()
})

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
    b: () => Promise.reject(new ServiceError('The planner is busy. Try again in a minute.', 429)),
    c: () => Promise.reject(new TypeError('Failed to fetch')),
    d: () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
  }
  function Probe({ id }: { id: string }) {
    const r = useResource(id, outcomes[id])
    return <p>{[r.previous ?? '-', r.error ?? '-', r.status ?? '-'].join(' | ')}</p>
  }
  await act(() => root.render(<Probe id="a" />))
  await settle()
  await act(() => root.render(<Probe id="b" />))
  await settle()
  expect(host.textContent).toBe('A | The planner is busy. Try again in a minute. | 429')
  await act(() => root.render(<Probe id="c" />))
  await settle()
  const silent = 'The planner is not responding. Try again in a few minutes.'
  expect(host.textContent).toBe('A | ' + silent + ' | -')
  await act(() => root.render(<Probe id="d" />))
  await settle()
  expect(host.textContent).toBe('A | ' + silent + ' | -')
  // The student's own connection is at fault only when the browser says so.
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await act(() => root.render(<Probe id="c" />))
  await settle()
  expect(host.textContent).toBe('A | ' + offlineMessage + ' | -')
})
test('a failure leaves its advice to try again to its Try again button', async () => {
  await act(() =>
    root.render(<Failure message="The planner is busy. Try again in a minute." retry={() => {}} />),
  )
  expect(host.textContent).toBe('The planner is busy. Try again')
  await act(() => root.render(<Failure message="Try again later." retry={() => {}} />))
  expect(host.textContent).toBe('Try again later. Try again')
})
test('grades that did not load say why only when the browser is offline', () => {
  const failed = 'Grades did not load.'
  expect(gradesFailure('The planner is busy. Try again in a minute.')).toBe(failed)
  expect(gradesFailure(offlineMessage)).toBe(failed + ' You are offline. Reconnect, then try again.')
})
