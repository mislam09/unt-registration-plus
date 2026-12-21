import type { Course, Filters, Grades, Page, Preferences, Results, Term } from './model'

const base =
  location.protocol === 'chrome-extension:'
    ? import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8080/api/v1'
    : '/api/v1'

/** A response the service refused. Its HTTP status tells a bad request from a passing failure. */
export class ServiceError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function request<T>(route: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const timeout = AbortSignal.timeout(9000)
  const response = await fetch(base + route, {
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
  return response.json()
}

export const api = {
  terms: (signal: AbortSignal) => request<Term[]>('/terms', signal),
  search(term: string, filters: Filters, offset: number, signal: AbortSignal) {
    const query = new URLSearchParams({ term, offset: String(offset), limit: '12' })
    for (const [key, value] of Object.entries(filters)) if (value?.trim()) query.set(key, value.trim())
    return request<Page>('/courses?' + query, signal)
  },
  batch(term: string, codes: string[], signal: AbortSignal) {
    return request<Course[]>(
      '/courses/batch?' + new URLSearchParams({ term, codes: codes.join(',') }),
      signal,
    )
  },
  grades: (code: string, signal?: AbortSignal) =>
    request<Grades>('/grades?' + new URLSearchParams({ code }), signal),
  solve: (
    term: string,
    courses: string[],
    optional: string[],
    preferences: Preferences,
    signal: AbortSignal,
  ) =>
    request<Results>('/schedules/generate', signal, { term, courses, optional, preferences, limit: 5 }),
}
