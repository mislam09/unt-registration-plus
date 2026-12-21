import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lookUp, problems } from './lookup'

// The worker's requests cross origins, which the shared client learns as it loads.
vi.hoisted(() => vi.stubGlobal('chrome', { runtime: { id: 'extension-id' } }))

const answer = {
  records: [
    {
      period: '2025 Fall',
      instructor: 'Synthetic Instructor',
      source: 'Synthetic release',
      url: '',
      convention: 'Synthetic codes',
      counts: { A: 3, B: 1 },
      sample: 4,
    },
  ],
  coverage: [],
}
const refusal = (status: number) => () => Response.json({ detail: 'Synthetic problem' }, { status })
const lost = () => {
  throw new TypeError('Failed to fetch')
}

const late = () => {
  throw new DOMException('The operation timed out.', 'TimeoutError')
}

/** Looks up a course while the service answers with these responses, and counts the requests. */
async function ask(...answers: (() => Response)[]) {
  const fetch = vi.fn(async () => answers.shift()!())
  vi.stubGlobal('fetch', fetch)
  const result = lookUp('CSCE 1030')
  await vi.runAllTimersAsync()
  return [await result, fetch.mock.calls.length]
}
const failed = (error: string) => ({ ok: false, error })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// While the service restarts, its proxy answers without leave for the extension to read the answer.
it.each([
  ['a busy service', refusal(429)],
  ['a service whose answer it may not read', lost],
])('asks %s once more and then shows its grades', async (_, first) => {
  const shares = [
    ['A', 75],
    ['B', 25],
  ]
  expect(await ask(first, () => Response.json({ ...answer, added: 'later' }))).toEqual([
    { ok: true, grades: { period: '2025 Fall', students: 4, shares } },
    2,
  ])
})

it('tells a course without grades from a failure', async () => {
  const empty = () => Response.json({ records: [], coverage: [] })
  expect(await ask(empty)).toEqual([{ ok: true, grades: null }, 1])
})

it.each([
  ['a service that stays busy', [refusal(429), refusal(429)], 'busy'],
  ['a service that stays down', [refusal(503), refusal(502)], 'unavailable'],
  ['a failing service', [refusal(500)], 'unavailable'],
  ['a service that cannot be reached', [lost, lost], 'unavailable'],
  ['a service that is busy once its proxy lets go', [lost, refusal(429)], 'busy'],
  ['a busy service that goes down', [refusal(429), lost], 'unavailable'],
  ['a service that takes too long', [late], 'unavailable'],
  ['a refused request', [refusal(400)], 'update'],
  ['a route that is gone', [refusal(404)], 'update'],
  ['an answer without the fields it reads', [() => Response.json({ grades: [] })], 'update'],
  ['a page in place of an answer', [() => new Response('<!doctype html>')], 'update'],
] as const)('names %s', async (_, answers, reason) => {
  // Only a failure that an update ends leads to the steps for one.
  const update = reason === 'update' && { update: true }
  expect(await ask(...answers)).toEqual([{ ...failed(problems[reason]), ...update }, answers.length])
})

it('names a lost connection', async () => {
  vi.stubGlobal('navigator', { onLine: false })
  expect(await ask(lost)).toEqual([failed(problems.offline), 1])
})
