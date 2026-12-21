import type { Filters, Meta, Preferences } from './model'
import * as shapes from './shapes'
import type { Shape } from './shapes'
import { apiRoot, inExtension } from './site'

/**
 * A response the service refused, or an answer this release cannot read. Its HTTP status tells a bad
 * request from a passing failure.
 */
export class ServiceError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/**
 * Sends one request and checks its answer. Extensions update later than the service, so an answer
 * without the fields `shape` names becomes a message instead of failing wherever a page reads it.
 */
export async function request<T>(
  route: string,
  shape: Shape<T>,
  signal?: AbortSignal,
  body?: unknown,
): Promise<T> {
  const timeout = AbortSignal.timeout(9000)
  const response = await fetch(apiRoot + route, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    credentials: 'omit',
    ...(body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    const hint =
      response.status === 429
        ? 'Scheduling is busy. Try again shortly.'
        : response.status === 422
          ? 'A course is unavailable this term. Review your saved courses.'
          : response.status === 400
            ? 'Check your filters, times and saved sections.'
            : 'The planner service is unavailable.'
    throw new ServiceError(
      typeof problem?.detail === 'string' && response.status < 500 ? problem.detail : hint,
      response.status,
    )
  }
  const answer: unknown = await response.json().catch((error) => {
    if (error instanceof SyntaxError) return undefined
    throw error
  })
  if (!shape(answer))
    throw new ServiceError(
      'The planner service sent an answer this version cannot read. ' +
        (inExtension ? 'Check for an extension update.' : 'Reload the page to update it.'),
      response.status,
    )
  return answer
}

export const api = {
  terms: (signal: AbortSignal) => request('/terms', shapes.list(shapes.term), signal),
  search(term: string, filters: Filters, offset: number, signal: AbortSignal) {
    const query = new URLSearchParams({ term, offset: String(offset), limit: '12' })
    for (const [key, value] of Object.entries(filters)) if (value?.trim()) query.set(key, value.trim())
    return request('/courses?' + query, shapes.page, signal)
  },
  batch(term: string, codes: string[], signal: AbortSignal) {
    return request(
      '/courses/batch?' + new URLSearchParams({ term, codes: codes.join(',') }),
      shapes.list(shapes.course),
      signal,
    )
  },
  grades: (code: string, signal?: AbortSignal) =>
    request('/grades?' + new URLSearchParams({ code }), shapes.grades, signal),
  solve: (
    term: string,
    courses: string[],
    optional: string[],
    preferences: Preferences,
    signal: AbortSignal,
  ) =>
    request('/schedules/generate', shapes.results, signal, {
      term,
      courses,
      optional,
      preferences,
      limit: 5,
    }),
  /** What the service says to this release. Null when it says nothing or cannot be understood. */
  async meta(signal?: AbortSignal): Promise<Meta | null> {
    try {
      const meta = await request('/meta', shapes.meta, signal)
      return { ...meta, notice: meta.notice?.trim() || null }
    } catch {
      return null
    }
  },
}
