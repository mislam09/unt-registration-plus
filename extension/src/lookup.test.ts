import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lookups, problems, remembered } from './lookup'

// The worker's requests cross origins, which the shared client learns as it loads.
vi.hoisted(() => vi.stubGlobal('chrome', { runtime: { id: 'extension-id' } }))

const release = { source: 'Synthetic release', url: '', convention: 'Synthetic codes' }
const record = (instructor: string, counts: Record<string, number>, period = '2025 Fall') => ({
  ...release,
  period,
  instructor,
  counts,
  sample: Object.values(counts).reduce((a, b) => a + b, 0),
})
const answer = { records: [record('Avery Sample', { A: 3, B: 2 })], coverage: [] }
const refusal = (status: number) => () => Response.json({ detail: 'Synthetic problem' }, { status })
const lost = () => {
  throw new TypeError('Failed to fetch')
}
const late = () => {
  throw new DOMException('The operation timed out.', 'TimeoutError')
}

/** Has the service answer with these responses, one after the other, and returns the requests to it. */
function service(...answers: (() => Response)[]) {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url.split('/api/v1')[1])
    return answers.shift()!()
  })
  return asked
}

/** What this gives once all waiting is over. */
async function settled<T>(result: Promise<T>) {
  await vi.runAllTimersAsync()
  return result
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

describe('the records of a course', () => {
  // While the service restarts, its proxy answers without leave for the extension to read the answer.
  it.each([
    ['a busy service', refusal(429)],
    ['a service whose answer it may not read', lost],
  ])('ask %s once more and then show', async (_, first) => {
    const asked = service(first, () => Response.json({ ...answer, added: 'later' }))
    const reply = await settled(lookups().records('CSCE 1030', ['Avery Sample']))
    expect(reply).toMatchObject({
      ok: true,
      records: { course: { students: 5, gpa: 3.6 }, instructors: [{ here: { gpa: 3.6 } }] },
    })
    expect(asked).toEqual(['/grades?code=CSCE+1030', '/grades?code=CSCE+1030'])
  })

  it('tell a course without grades from a failure', async () => {
    service(() => Response.json({ records: [], coverage: [] }))
    expect(await settled(lookups().records('CSCE 1030', []))).toEqual({
      ok: true,
      records: { course: null, instructors: [] },
    })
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
  ] as const)('name %s', async (_, answers, reason) => {
    const asked = service(...answers)
    // Only a failure that an update ends leads to the steps for one.
    const update = reason === 'update' && { update: true }
    expect(await settled(lookups().records('CSCE 1030'))).toEqual({
      ...failed(problems[reason]),
      ...update,
    })
    expect(asked).toHaveLength(answers.length)
  })

  it('name a lost connection', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    service(lost)
    expect(await settled(lookups().records('CSCE 1030'))).toEqual(failed(problems.offline))
  })

  it('list everyone who taught the course alone when no names are given', async () => {
    const team = record('Avery Sample; Robin Example', { A: 9 })
    const old = { ...record('Early Example', { A: 9 }, '2018 Fall'), source: 'Earlier release' }
    const robin = record('Robin Example', { B: 5 })
    service(() => Response.json({ records: [...answer.records, team, robin, old], coverage: [] }))
    const reply = await settled(lookups().records('CSCE 1030'))
    expect(reply).toMatchObject({
      records: { instructors: [{ name: 'Avery Sample' }, { name: 'Robin Example' }] },
    })
  })

  it('name the code that the course had before, with and without names', async () => {
    const formerCode = 'SAMP 1030'
    service(
      () => Response.json({ ...answer, formerCode }),
      () => Response.json({ instructors: [] }),
    )
    const known = lookups()
    for (const names of [undefined, ['Avery Sample'], ['Avery Sample', 'New Example']])
      expect(await settled(known.records('CSCE 1030', names, true))).toMatchObject({
        records: { formerCode, course: { students: 5 } },
      })
  })

  const other = {
    code: 'MATH 1710',
    title: null,
    latest: '2025 Fall',
    semesters: 1,
    counts: { A: 5 },
    sample: 5,
    ...release,
  }
  const names = ['Avery Sample', 'New Example']

  it('add the other courses of those without grades here, and ask for nobody else', async () => {
    const asked = service(
      () => Response.json(answer),
      () => Response.json({ instructors: [{ name: 'New  Example', courses: [other] }] }),
    )
    const known = lookups()
    // The course's own grades do not wait for the other courses.
    expect(await settled(known.records('CSCE 1030', names))).toMatchObject({
      records: { instructors: [{}, { name: 'New Example', here: null, elsewhere: null }] },
    })
    expect(asked).toEqual(['/grades?code=CSCE+1030'])
    expect(await settled(known.records('CSCE 1030', names, true))).toMatchObject({
      records: { instructors: [{}, { elsewhere: { gpa: 4, courses: [{ code: 'MATH 1710' }] } }] },
    })
    expect(asked.slice(1)).toEqual(['/instructors?name=New+Example'])
  })

  it('ask about a name without its middle name too', async () => {
    const asked = service(
      () => Response.json(answer),
      () =>
        Response.json({
          instructors: [
            { name: 'New Middle Example', courses: [] },
            { name: 'New Example', courses: [{ ...other, code: 'CSCE 2100' }] },
          ],
        }),
    )
    const reply = await settled(lookups().records('CSCE 1030', ['New Middle Example'], true))
    expect(reply).toMatchObject({
      records: {
        instructors: [{ name: 'New Middle Example', elsewhere: { courses: [{ code: 'CSCE 2100' }] } }],
      },
    })
    expect(asked.slice(1)).toEqual(['/instructors?name=New+Middle+Example&name=New+Example'])
  })

  it.each([
    ['an older service without them', [refusal(404)]],
    ['a service that fails', [refusal(500)]],
  ])('leave the other courses out with %s', async (_, answers) => {
    service(() => Response.json(answer), ...answers)
    expect(await settled(lookups().records('CSCE 1030', names, true))).toMatchObject({
      ok: true,
      records: { course: { students: 5 }, instructors: [{}, { here: null, elsewhere: null }] },
    })
  })
})

describe('the grades of listed courses', () => {
  const short = {
    code: 'CSCE 1030',
    latest: '2025 Fall',
    semesters: 2,
    counts: { A: 3, B: 2 },
    sample: 5,
    ...release,
    instructorCount: 3,
    instructors: [
      { name: 'Avery Sample', latest: '2025 Fall', semesters: 1, counts: { A: 5 }, sample: 5 },
      { name: 'Robin Example', latest: '2023 Spring', semesters: 1, counts: { A: 1 }, sample: 1 },
    ],
  }

  it('come in one request, once for each course', async () => {
    const asked = service(
      () => Response.json({ courses: [short] }),
      () => Response.json({ courses: [] }),
    )
    const known = lookups()
    const both = ['CSCE 1030', 'MATH 1710']
    const [first, second] = await settled(
      Promise.all([known.summaries(both), known.summaries(['CSCE 1030'])]),
    )
    const line = {
      gpa: 3.6,
      latest: short.latest,
      students: 5,
      shares: [
        ['A', 60],
        ['B', 40],
      ],
      instructors: [
        { name: 'Avery Sample', latest: '2025 Fall', gpa: 4 },
        { name: 'Robin Example', latest: '2023 Spring', gpa: null },
      ],
      others: 1,
    }
    expect(first).toEqual({ ok: true, summaries: { 'CSCE 1030': line, 'MATH 1710': null } })
    expect(second).toEqual({ ok: true, summaries: { 'CSCE 1030': line } })
    await settled(known.summaries([...both, 'PHYS 1710']))
    expect(asked).toEqual([
      '/grades/summary?code=CSCE+1030&code=MATH+1710',
      '/grades/summary?code=PHYS+1710',
    ])
  })

  it('are asked for again at once when the student tries again', async () => {
    const asked = service(refusal(500), () => Response.json({ courses: [short] }))
    const known = lookups()
    const both = ['CSCE 1030', 'MATH 1710']
    // A page that is drawn again does not reach a troubled service, and the student does.
    for (let i = 0; i < 2; i++)
      expect(await settled(known.summaries(both))).toEqual(failed(problems.unavailable))
    expect(asked).toHaveLength(1)
    const reply = { ok: true, summaries: { 'CSCE 1030': { gpa: 3.6 }, 'MATH 1710': null } }
    expect(await settled(known.summaries(both, true))).toMatchObject(reply)
    // Those that did not fail are not asked for again.
    expect(await settled(known.summaries(both, true))).toMatchObject(reply)
    expect(asked).toHaveLength(2)
    expect(asked[1]).toBe(asked[0])
  })

  it('stay out with an older service, which is not asked again', async () => {
    const asked = service(refusal(404))
    const known = lookups()
    expect(await settled(known.summaries(['CSCE 1030']))).toEqual({ ok: true })
    expect(await settled(known.summaries(['CSCE 1030']))).toEqual({ ok: true })
    expect(asked).toHaveLength(1)
  })
})

describe('answers in memory', () => {
  it('serve again until they are an hour old', async () => {
    const load = vi.fn(async (keys: string[]) => keys.map((key) => key + '!'))
    const known = remembered(load)
    expect(await known.ask(['a', 'b', 'a'])).toEqual(['a!', 'b!', 'a!'])
    vi.advanceTimersByTime(59 * 60_000)
    expect(await known.ask(['b'])).toEqual(['b!'])
    vi.advanceTimersByTime(2 * 60_000)
    expect(await known.ask(['b', 'c'])).toEqual(['b!', 'c!'])
    expect(load.mock.calls).toEqual([[['a', 'b']], [['b', 'c']]])
  })

  it('hold back a repeated question after a failure for half a minute', async () => {
    const load = vi.fn(async (keys: string[]) => keys)
    load.mockRejectedValueOnce(new Error('Synthetic failure'))
    const known = remembered(load)
    for (let i = 0; i < 5; i++) await expect(known.ask(['a'])).rejects.toThrow('Synthetic failure')
    expect(load).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(31_000)
    expect(await known.ask(['a'])).toEqual(['a'])
  })

  it('let a second attempt of the student through at once', async () => {
    const asked = service(refusal(500), () => Response.json(answer))
    const known = lookups()
    expect(await settled(known.records('CSCE 1030'))).toMatchObject({ ok: false })
    expect(await settled(known.records('CSCE 1030', undefined, false, true))).toMatchObject({ ok: true })
    // One that did not fail is not asked for again.
    await settled(known.records('CSCE 1030', undefined, false, true))
    expect(asked).toHaveLength(2)
  })

  it('make room by dropping the oldest', async () => {
    const load = vi.fn(async (keys: string[]) => keys)
    const known = remembered(load)
    const keys = Array.from({ length: 501 }, (_, i) => 'k' + i)
    expect(await known.ask(keys)).toEqual(keys)
    await known.ask(['k500'])
    expect(load).toHaveBeenCalledTimes(1)
    await known.ask(['k0'])
    expect(load).toHaveBeenCalledTimes(2)
  })
})
