import type { CourseGrades, Filters, InstructorGrades, Meta, Preferences } from './model'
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

/** What to say when a request fails because the browser has no connection. */
export const offlineMessage = 'You are offline. Reconnect, then try again.'

/** The longest pause, in seconds, that a student may be left waiting for a second attempt. */
const longestPause = 5

/** The pause, in seconds, when no answer names one. */
const usualPause = 1

/**
 * The milliseconds to wait before asking a busy service again: what its Retry-After header says, or a
 * second without one. Undefined when the service is not busy, or for longer than a student would wait.
 */
function pauseFor({ status, headers }: Response) {
  if (status !== 429 && status !== 502 && status !== 503) return undefined
  const asked = Number(headers.get('Retry-After') ?? usualPause)
  const seconds = asked >= 0 ? asked : usualPause
  return seconds <= longestPause ? seconds * 1000 : undefined
}

/**
 * Whether the browser may have withheld an answer. A proxy answers for the service while it restarts,
 * and the extension may not read that answer, so the request fails like one that reached nothing. The
 * website shares the service's origin and reads every answer.
 */
const withheld = (error: unknown) => inExtension && error instanceof TypeError && navigator.onLine

const pause = (milliseconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, milliseconds)
    signal?.addEventListener('abort', stop, { once: true })
  })

/**
 * Sends one request and checks its answer. A service that is busy, or whose answer is withheld, is
 * asked once more. No route changes anything, so a second attempt is safe. Extensions update later than
 * the service, so an answer without the fields `shape` names becomes a message instead of failing
 * wherever a page reads it.
 */
export async function request<T>(
  route: string,
  shape: Shape<T>,
  signal?: AbortSignal,
  body?: unknown,
): Promise<T> {
  const send = () => {
    const timeout = AbortSignal.timeout(9000)
    return fetch(apiRoot + route, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: 'omit',
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    })
  }
  const first = await send().catch((error: unknown) => {
    if (!withheld(error)) throw error
  })
  const wait = first ? pauseFor(first) : usualPause * 1000
  if (wait !== undefined) await pause(wait, signal)
  const response = first && wait === undefined ? first : await send()
  if (!response.ok) {
    const { status } = response
    const problem = status === 400 ? await response.json().catch(() => null) : null
    const hint =
      status === 429
        ? 'Scheduling is busy. Try again shortly.'
        : status === 422
          ? 'A course is no longer listed this term.'
          : status === 413
            ? 'This schedule has too many saved options. Remove a course or some of its options.'
            : status === 400
              ? 'Check your filters, pinned sections and preferences.'
              : 'The planner service is unavailable.'
    // The service writes whole sentences for students and short phrases for developers.
    const told = typeof problem?.detail === 'string' && /^[A-Z].*\.$/.test(problem.detail)
    throw new ServiceError(told ? problem.detail : hint, status)
  }
  const answer: unknown = await response.json().catch((error) => {
    if (error instanceof SyntaxError) return undefined
    throw error
  })
  if (!shape(answer))
    throw new ServiceError(
      'The planner service sent an answer this version cannot read. ' +
        (inExtension ? 'Update the extension to read it.' : 'Reload the page to update it.'),
      response.status,
    )
  return answer
}

/** The most names that one request for instructors may hold. */
const nameLimit = 20

/** The most codes that one request for summaries may hold. */
const codeLimit = 50

const inGroups = (items: string[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

/** The answer, or this one from a service that is older than the route. */
async function unlessMissing<T>(answer: Promise<T>, missing: T) {
  try {
    return await answer
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404) return missing
    throw error
  }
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
  /**
   * The grades of these courses in short, or null from a service that is older than this route. A
   * course without grades is left out.
   */
  summaries(codes: string[], signal?: AbortSignal): Promise<CourseGrades[] | null> {
    const answers = inGroups(codes, codeLimit).map((group) => {
      const query = new URLSearchParams(group.map((code) => ['code', code]))
      return request('/grades/summary?' + query, shapes.summaries, signal)
    })
    const courses = Promise.all(answers).then((all) => all.flatMap((answer) => answer.courses))
    return unlessMissing<CourseGrades[] | null>(courses, null)
  },
  /**
   * The courses in which these instructors have grades, in the order of the names. A service from
   * before this route answers 404, which counts as no records.
   */
  instructors(names: string[], signal?: AbortSignal): Promise<InstructorGrades[]> {
    const answers = inGroups(names, nameLimit).map((group) => {
      const query = new URLSearchParams(group.map((name) => ['name', name]))
      return request('/instructors?' + query, shapes.instructors, signal)
    })
    const found = Promise.all(answers).then((all) => all.flatMap((answer) => answer.instructors))
    return unlessMissing(found, [])
  },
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
