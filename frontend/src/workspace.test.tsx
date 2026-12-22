// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { initial, storageKey } from './state'
import type { Workspace } from './state'
import type { Store } from './storage'
import { droppedText, usePlannerWorkspace } from './workspace'
import type { Term } from '../../shared/model'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

test('takes over a plan from another tab only when it says something else', async () => {
  const term = { id: 'public-2027-Spring', kind: 'public', label: 'Spring 2027' } as Term
  const plan = initial(term)
  const block = { day: 2, start: 480, end: 540 }
  const kept: Workspace = { ...plan, prefs: { ...plan.prefs, blocked: [block] } }
  const written: unknown[] = []
  let tell: (key: string, value: unknown) => void = () => {}
  const store: Store = {
    read: () => kept,
    write: async (_, value) => (written.push(value), true),
    subscribe: (listener) => ((tell = listener), () => {}),
  }
  const seen: Workspace[] = []
  function Probe() {
    seen.push(usePlannerWorkspace(term, store).ws)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  const own = seen.at(-1)!
  expect(own.prefs.blocked).toEqual([block])
  // Chrome's storage gives the fields of every object sorted by name.
  const other = (blocked: object) => ({ ...kept, prefs: { ...kept.prefs, blocked: [blocked] } })
  await act(async () => tell(storageKey(term), other({ day: 2, end: 540, start: 480 })))
  expect(seen.at(-1)).toBe(own)
  await act(async () => tell(storageKey(term), other({ day: 3, end: 540, start: 480 })))
  expect(seen.at(-1)!.prefs.blocked).toEqual([{ ...block, day: 3 }])
  await act(async () => root.unmount())
})

test('names the courses and classes that a term no longer lists', () => {
  const term = { id: 'spring-2027', kind: 'official', label: 'Spring 2027' } as Term
  const said = (missing: string[], stale: string[]) => droppedText({ missing, stale }, term)
  expect(said([], ['21002'])).toBe(
    'Class 21002 is no longer listed for Spring 2027, so your choice for it was removed.',
  )
  expect(said([], ['21002', '21004'])).toBe(
    'Classes 21002 and 21004 are no longer listed for Spring 2027, so your choices for them were removed.',
  )
  expect(said(['ART 1300'], [])).toBe('Removed ART 1300 because Spring 2027 no longer lists it.')
  expect(said(['ART 1300', 'MATH 1710'], ['21002'])).toBe(
    'Removed ART 1300 and MATH 1710 because Spring 2027 no longer lists them. ' +
      'Class 21002 is no longer listed for Spring 2027, so your choice for it was removed.',
  )
})

test('opens the present example of a term, with the preferences set, unless the courses are the student’s', async () => {
  const before = { codes: ['MATH 1710', 'HIST 2610'], pinned: ['1'] }
  const term = { id: 'spring-2027', kind: 'official', label: 'Spring 2027' } as Term
  const now: Term = { ...term, example: { codes: ['CSCE 1030'], pinned: ['7'] } }
  const example = { ...initial({ ...term, example: before }), option: 2 }
  // The catalog itself is of no interest here, so its answers never arrive.
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  const opened = async (kept: Workspace | undefined, term: Term) => {
    let ws: Workspace | undefined
    const store: Store = { read: () => kept, write: async () => true, subscribe: () => () => {} }
    function Probe() {
      ws = usePlannerWorkspace(term, store).ws
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<Probe />))
    await act(async () => root.unmount())
    return ws
  }
  expect(await opened(undefined, now)).toEqual(initial(now))
  expect(await opened(example, { ...term, example: before })).toEqual(example)
  expect(await opened(example, now)).toEqual(initial(now))
  expect(await opened(example, term)).toEqual(initial(term))
  const open = { ...example, prefs: { ...example.prefs, openOnly: false } }
  expect(await opened(open, { ...term, example: before })).toEqual(open)
  const { prefs } = initial(now)
  expect(await opened(open, now)).toEqual({ ...initial(now), prefs: { ...prefs, openOnly: false } })
  const own = { ...example, example: false }
  expect(await opened(own, now)).toEqual(own)
  vi.unstubAllGlobals()
})
