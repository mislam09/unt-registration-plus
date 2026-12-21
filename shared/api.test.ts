// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, request, ServiceError } from './api'

afterEach(() => vi.unstubAllGlobals())
it('escapes inputs and omits credentials', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ items: [], hasMore: false }))
  vi.stubGlobal('fetch', fetch)
  await api.search('demo', { q: 'CS & Math', status: 'Open' }, 12, new AbortController().signal)
  expect(fetch.mock.calls[0][0]).toContain('q=CS+%26+Math')
  expect(fetch.mock.calls[0][1].credentials).toBe('omit')
})
it('distinguishes rate limits from empty results', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })))
  await expect(api.grades('CSCE 1030')).rejects.toThrow('busy')
})

describe('error responses', () => {
  const problem = (status: number, detail: unknown) =>
    new Response(JSON.stringify({ status, detail }), {
      status,
      headers: { 'Content-Type': 'application/problem+json' },
    })
  const fails = (response: Response) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    return expect(request('/terms')).rejects
  }

  it('explains each client error family when the service gives no detail', async () => {
    await fails(new Response('', { status: 400 })).toThrow(
      new ServiceError('Check your filters, times and saved sections.', 400),
    )
    await fails(new Response('not json', { status: 422 })).toThrow(
      new ServiceError('A course is unavailable this term. Review your saved courses.', 422),
    )
    await fails(new Response('', { status: 429 })).toThrow(
      new ServiceError('Scheduling is busy. Try again shortly.', 429),
    )
    await fails(new Response('', { status: 404 })).toThrow(
      new ServiceError('The planner service is unavailable.', 404),
    )
  })
  it('prefers the problem detail of a client error', async () => {
    for (const status of [400, 404, 422, 429])
      await fails(problem(status, 'HIST 2610 is not offered.')).toThrow(
        new ServiceError('HIST 2610 is not offered.', status),
      )
  })
  it('ignores details that are not text', async () => {
    await fails(problem(400, { field: 'term' })).toThrow(
      new ServiceError('Check your filters, times and saved sections.', 400),
    )
  })
  it('never shows server error details', async () => {
    for (const status of [500, 502, 503, 504])
      await fails(problem(status, 'java.lang.IllegalStateException at db')).toThrow(
        new ServiceError('The planner service is unavailable.', status),
      )
  })
  it('lets network failures and timeouts reach the caller unchanged', async () => {
    const offline = new TypeError('Failed to fetch')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(offline))
    await expect(request('/terms')).rejects.toBe(offline)
    const timeout = new DOMException('The operation timed out.', 'TimeoutError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout))
    await expect(request('/terms')).rejects.toBe(timeout)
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
