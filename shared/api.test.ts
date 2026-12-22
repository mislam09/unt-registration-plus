// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, request, ServiceError } from './api'
import type { Preferences } from './model'
import { list, term } from './shapes'

afterEach(() => vi.unstubAllGlobals())

/** An answer without a body, with the Retry-After header when a value is given. */
const busy = (status: number, after?: string) =>
  new Response('', { status, headers: after === undefined ? {} : { 'Retry-After': after } })

it('escapes inputs and omits credentials', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ items: [], hasMore: false }))
  vi.stubGlobal('fetch', fetch)
  await api.search('demo', { q: 'CS & Math', status: 'Open' }, 12, new AbortController().signal)
  expect(fetch.mock.calls[0][0]).toContain('q=CS+%26+Math')
  expect(fetch.mock.calls[0][1].credentials).toBe('omit')
})
it('distinguishes rate limits from empty results', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(busy(429, '0')))
  await expect(api.grades('CSCE 1030')).rejects.toThrow('busy')
})

describe('the grades of courses in short', () => {
  const course = (code: string) => ({
    code,
    latest: '2025 Fall',
    semesters: 1,
    counts: { A: 5 },
    sample: 5,
    source: 'Test grades',
    url: null,
    convention: 'A',
    instructorCount: 0,
    instructors: [],
  })
  const answered = (url: string) =>
    Response.json({ courses: new URLSearchParams(url.split('?')[1]).getAll('code').map(course) })

  it('come in one request for up to fifty courses', async () => {
    const fetch = vi.fn(async (url: string) => answered(url))
    vi.stubGlobal('fetch', fetch)
    const codes = Array.from({ length: 51 }, (_, i) => 'CSCE ' + (1000 + i))
    const courses = await api.summaries(codes)
    expect(courses?.map(({ code }) => code)).toEqual(codes)
    expect(fetch.mock.calls.map(([url]) => url.split('code=').length - 1)).toEqual([50, 1])
    expect(fetch.mock.calls[1][0]).toBe('/api/v1/grades/summary?code=CSCE+1050')
  })
  it('are missing from a service without the route, which differs from a failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })))
    expect(await api.summaries(['CSCE 1030'])).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })))
    await expect(api.summaries(['CSCE 1030'])).rejects.toThrow(ServiceError)
  })
})

describe('the grades of instructors', () => {
  const records = (names: string[]) => ({ instructors: names.map((name) => ({ name, courses: [] })) })
  const answers = () => {
    const fetch = vi.fn(async (url: string) =>
      Response.json(records(new URL(url, 'https://example.org').searchParams.getAll('name'))),
    )
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('are asked for by name', async () => {
    const fetch = answers()
    expect(await api.instructors(['Zoë Reed', 'Mina Chen, Jr.'])).toEqual(
      records(['Zoë Reed', 'Mina Chen, Jr.']).instructors,
    )
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/instructors?name=Zo%C3%AB+Reed&name=Mina+Chen%2C+Jr.',
    ])
  })
  it('are asked for in groups of 20 names, in order', async () => {
    const fetch = answers()
    const names = Array.from({ length: 41 }, (_, i) => 'Instructor ' + i)
    expect((await api.instructors(names)).map(({ name }) => name)).toEqual(names)
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('are not asked for without a name', async () => {
    const fetch = answers()
    expect(await api.instructors([])).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })
  it('are left out by a service from before the route', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(busy(404)))
    expect(await api.instructors(['Avery Reed'])).toEqual([])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(busy(500)))
    await expect(api.instructors(['Avery Reed'])).rejects.toThrow(ServiceError)
  })
})

describe('a busy service', () => {
  const terms = () => request('/terms', list(term), new AbortController().signal)
  const answers = (...responses: Response[]) => {
    const fetch = vi.fn()
    for (const response of responses) fetch.mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', fetch)
    return fetch
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('is asked once more after the time it names', async () => {
    const fetch = answers(busy(429, '3'), Response.json([]))
    const answer = terms()
    await vi.advanceTimersByTimeAsync(2999)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await answer).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('is asked again after a second when it names no time', async () => {
    for (const first of [busy(429), busy(502), busy(503), busy(503, 'Mon, 21 Dec 2026 18:00:00 GMT')]) {
      const fetch = answers(first, Response.json([]))
      const answer = terms()
      await vi.advanceTimersByTimeAsync(999)
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(await answer).toEqual([])
    }
  })
  it('is not asked a third time', async () => {
    const fetch = answers(busy(503), busy(429))
    const answer = expect(terms()).rejects.toThrow(
      new ServiceError('The planner is busy. Try again in a minute.', 429),
    )
    await vi.runAllTimersAsync()
    await answer
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('is reported at once when the wait is long or the failure is another one', async () => {
    for (const first of [busy(429, '6'), busy(400), busy(422), busy(404), busy(500), busy(504)]) {
      const fetch = answers(first)
      await expect(terms()).rejects.toThrow(ServiceError)
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })
  it('is asked once by the website when a request reaches nothing', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)
    await expect(terms()).rejects.toThrow('Failed to fetch')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('is left alone once the student has moved on', async () => {
    const fetch = answers(busy(429, '2'), Response.json([]))
    const controller = new AbortController()
    const answer = expect(request('/terms', list(term), controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    await vi.advanceTimersByTimeAsync(500)
    controller.abort()
    await answer
    await vi.runAllTimersAsync()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('error responses', () => {
  // These answers ask for no pause before the second attempt.
  const problem = (status: number, detail: unknown) =>
    new Response(JSON.stringify({ status, detail }), {
      status,
      headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '0' },
    })
  const fails = (response: Response) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    return expect(request('/terms', list(term))).rejects
  }

  const refused = 'Check your filters, pinned sections and preferences.'

  it('explains each client error family when the service gives no detail', async () => {
    await fails(new Response('', { status: 400 })).toThrow(new ServiceError(refused, 400))
    await fails(new Response('not json', { status: 422 })).toThrow(
      new ServiceError('A course is no longer listed this term.', 422),
    )
    await fails(new Response('', { status: 413 })).toThrow(
      new ServiceError(
        'This schedule has too many saved options. Remove a course or some of its options.',
        413,
      ),
    )
    await fails(busy(429, '0')).toThrow(
      new ServiceError('The planner is busy. Try again in a minute.', 429),
    )
    await fails(new Response('', { status: 404 })).toThrow(
      new ServiceError('The planner is not available right now.', 404),
    )
  })
  it('shows what the service says of a request it refuses when that is a sentence', async () => {
    const detail = 'Too many pinned sections for one course. Unpin to continue.'
    await fails(problem(400, detail)).toThrow(new ServiceError(detail, 400))
    for (const words of ['Duplicate courses', 'Invalid linked option', 'term: must not be null.'])
      await fails(problem(400, words)).toThrow(new ServiceError(refused, 400))
    // These have the same cause each time, and the service words it for developers.
    for (const status of [404, 413, 422, 429])
      await fails(
        problem(status, 'Request exceeds 256 KiB. Reduce the number of sections.'),
      ).not.toThrow('256 KiB')
  })
  it('says in one way that the service is busy', async () => {
    await fails(problem(429, 'Too many requests at once.')).toThrow(
      new ServiceError('The planner is busy. Try again in a minute.', 429),
    )
  })
  it('ignores details that are not text', async () => {
    await fails(problem(400, { field: 'term' })).toThrow(new ServiceError(refused, 400))
  })
  it('never shows server error details', async () => {
    for (const status of [500, 502, 503, 504])
      await fails(problem(status, 'java.lang.IllegalStateException at db')).toThrow(
        new ServiceError('The planner is not available right now.', status),
      )
  })
  it('lets network failures and timeouts reach the caller unchanged', async () => {
    const offline = new TypeError('Failed to fetch')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(offline))
    await expect(request('/terms', list(term))).rejects.toBe(offline)
    const timeout = new DOMException('The operation timed out.', 'TimeoutError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout))
    await expect(request('/terms', list(term))).rejects.toBe(timeout)
  })
  it('posts schedule requests as JSON and returns the parsed body', async () => {
    const results = { plans: [], reasons: ['None fit'], truncated: false }
    const fetch = vi.fn().mockResolvedValue(Response.json(results))
    vi.stubGlobal('fetch', fetch)
    const preferences = {} as Parameters<typeof api.solve>[3]
    const body = await api.solve('demo', ['CSCE 1030'], [], preferences, new AbortController().signal)
    expect(body).toEqual(results)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/v1/schedules/generate')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({
      term: 'demo',
      courses: ['CSCE 1030'],
      optional: [],
      preferences,
      limit: 5,
    })
  })
  it('sends the courses that schedules may leave out', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ plans: [], reasons: [], truncated: false }))
    vi.stubGlobal('fetch', fetch)
    const preferences = {} as Parameters<typeof api.solve>[3]
    const courses = ['CSCE 1030', 'ART 1300', 'HIST 2610']
    await api.solve('demo', courses, ['ART 1300'], preferences, new AbortController().signal)
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ courses, optional: ['ART 1300'] })
  })
})

describe('answers', () => {
  const answer = (body: BodyInit) => {
    const fetch = vi.fn().mockImplementation(async () => new Response(body))
    vi.stubGlobal('fetch', fetch)
    return fetch
  }
  const signal = new AbortController().signal
  const unreadable = new ServiceError('This page is out of date. Reload it.', 200)

  it('turns an answer without the promised fields into a message', async () => {
    // A page of HTML, an answer cut short, an empty body and other JSON.
    for (const body of ['<!doctype html><p>Back soon</p>', '[{"id":"demo', '', 'null', '{}']) {
      answer(body)
      await expect(api.terms(signal), body).rejects.toThrow(unreadable)
      await expect(api.grades('CSCE 1030'), body).rejects.toThrow(unreadable)
      await expect(api.search('demo', {}, 0, signal), body).rejects.toThrow(unreadable)
      await expect(api.batch('demo', ['CSCE 1030'], signal), body).rejects.toThrow(unreadable)
      await expect(api.solve('demo', [], [], {} as Preferences, signal), body).rejects.toThrow(
        unreadable,
      )
    }
  })
  it('lets an answer interrupted by the student or the network reach the caller unchanged', async () => {
    const interrupted = new DOMException('The operation was aborted.', 'AbortError')
    const response = { ok: true, status: 200, json: () => Promise.reject(interrupted) }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(api.terms(signal)).rejects.toBe(interrupted)
  })

  it('reads what the service says to every release', async () => {
    const fetch = answer('{"apiVersion":1,"minExtensionVersion":"1.0.0","notice":null}')
    expect(await api.meta()).toEqual({ apiVersion: 1, minExtensionVersion: '1.0.0', notice: null })
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/meta')
    answer('{"apiVersion":1,"minExtensionVersion":"1.2.0","notice":" Back at 5 pm. ","later":[1]}')
    expect(await api.meta()).toMatchObject({ minExtensionVersion: '1.2.0', notice: 'Back at 5 pm.' })
    answer('{"apiVersion":1,"minExtensionVersion":"1.0.0","notice":"  "}')
    expect((await api.meta())?.notice).toBeNull()
  })
  it('ignores a service that says nothing or something unknown', async () => {
    for (const body of [
      '<!doctype html>',
      '[]',
      '{"apiVersion":2,"minExtensionVersion":"1.0.0","notice":null}',
      '{"apiVersion":1,"minExtensionVersion":"next","notice":null}',
      '{"apiVersion":1,"minExtensionVersion":"1.0.0","notice":{"text":"Hello"}}',
    ]) {
      answer(body)
      expect(await api.meta(), body).toBeNull()
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })))
    expect(await api.meta()).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await api.meta()).toBeNull()
  })
})
