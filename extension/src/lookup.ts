import { api, offlineMessage, ServiceError } from '../../shared/api'
import {
  averageGpa,
  courseRecords,
  distinctNames,
  namesWithoutGrades,
  sameName,
  totals,
} from '../../shared/instructors'
import type { CourseRecords } from '../../shared/instructors'
import type { CourseGrades, History } from '../../shared/model'
import type { CourseLine, Reply } from './messages'

/** Why a course's grades could not be shown, in the words the panel uses. */
export const problems = {
  offline: offlineMessage,
  busy: 'Grades are busy right now. Try again in a minute.',
  unavailable: 'Grades are unavailable right now. Try again in a few minutes.',
  update: 'Update UNT Registration Plus to see grades.',
}

function problem(error: unknown) {
  if (!(error instanceof ServiceError)) return navigator.onLine ? 'unavailable' : 'offline'
  if (error.status === 429) return 'busy'
  // The service answers this request for every supported version, so a refusal or an answer without
  // the expected fields means that this one is too old.
  return error.status >= 500 ? 'unavailable' : 'update'
}

/** The milliseconds for which an answer is used again. Grades change with a release, not by the hour. */
const keptFor = 60 * 60_000

/** And a failure, so that a page that is drawn again does not ask a troubled service each time. */
const failedFor = 30_000

/** The most answers to keep. */
const room = 500

type Kept<T> = { answer: Promise<T>; until: number }

/**
 * Asks for each key once and keeps the answers in memory. Keys that are asked for together go into one
 * request, and one that is on its way serves everybody who asks for it meanwhile. `load` answers in the
 * order of its keys.
 */
export function remembered<T>(load: (keys: string[]) => Promise<T[]>) {
  const kept = new Map<string, Kept<T>>()
  return {
    ask(keys: string[]): Promise<T[]> {
      const now = Date.now()
      const missing = [...new Set(keys)].filter((key) => (kept.get(key)?.until ?? 0) <= now)
      if (missing.length) {
        const batch = load(missing)
        for (const [i, key] of missing.entries()) {
          const entry: Kept<T> = { answer: batch.then((answers) => answers[i]), until: now + keptFor }
          entry.answer.catch(() => (entry.until = Date.now() + failedFor))
          kept.delete(key)
          kept.set(key, entry)
        }
      }
      const answers = Promise.all(keys.map((key) => kept.get(key)!.answer))
      // The oldest answers leave first.
      for (const key of kept.keys()) {
        if (kept.size <= room) break
        kept.delete(key)
      }
      return answers
    },
    /** Lets the next question about a key through if the last one failed. */
    async forgetFailure(key: string) {
      const entry = kept.get(key)
      const failed = await entry?.answer.then(
        () => false,
        () => true,
      )
      if (failed && kept.get(key) === entry) kept.delete(key)
    },
  }
}

function lineOf({ instructors, instructorCount, ...course }: CourseGrades): CourseLine {
  return {
    ...totals([course]),
    latest: course.latest,
    instructors: instructors.map(({ name, latest, counts }) => ({
      name,
      latest,
      gpa: averageGpa(counts),
    })),
    others: Math.max(0, instructorCount - instructors.length),
  }
}

/** The worker's answers about grades. They last as long as the worker does. */
export function lookups() {
  const grades = remembered((codes) => Promise.all(codes.map((code) => api.grades(code))))
  // An older service has no summaries, which differs from a course without grades.
  const lines = remembered<CourseLine | null | undefined>(async (codes) => {
    const courses = await api.summaries(codes)
    if (!courses) return codes.map(() => undefined)
    const found = new Map(courses.map((course) => [course.code, lineOf(course)]))
    return codes.map((code) => found.get(code) ?? null)
  })
  const taught = remembered(async (names) => {
    const found = await api.instructors(names)
    return names.map(
      (name) => found.find((entry) => sameName(entry.name, name)) ?? { name, courses: [] },
    )
  })

  async function reply(answer: () => Promise<Reply>): Promise<Reply> {
    try {
      return await answer()
    } catch (error) {
      const reason = problem(error)
      return { ok: false, error: problems[reason], ...(reason === 'update' && { update: true }) }
    }
  }

  /** Everyone who taught a course alone, without names, as its newest release lists them. */
  const everyone = (code: string, records: History[]) => {
    const names = distinctNames(records.map((r) => r.instructor).filter((name) => !name.includes(';')))
    const all = courseRecords(code, names, records)
    return { ...all, instructors: all.instructors.filter((instructor) => instructor.here) }
  }

  return {
    /** The grades of these courses in short, in one request for those not known yet. */
    summaries: (codes: string[], again = false) =>
      reply(async () => {
        if (again) await Promise.all(codes.map(lines.forgetFailure))
        const answers = await lines.ask(codes)
        const known = codes.flatMap((code, i) => (answers[i] === undefined ? [] : [[code, answers[i]]]))
        return known.length < codes.length
          ? { ok: true }
          : { ok: true, summaries: Object.fromEntries(known) }
      }),
    /**
     * What the grades say about a course and these instructors, or everyone who taught it. The other
     * courses of an instructor are an extra, so that a failure there leaves them out.
     */
    records: (code: string, names?: string[], others = false, again = false) =>
      reply(async () => {
        if (again) await grades.forgetFailure(code)
        const [{ records, formerCode }] = await grades.ask([code])
        const answer = (found: CourseRecords): Reply => ({ ok: true, records: { ...found, formerCode } })
        if (!names) return answer(everyone(code, records))
        const here = courseRecords(code, names, records)
        const strangers = others ? namesWithoutGrades(here) : []
        if (!strangers.length) return answer(here)
        const known = await taught.ask(strangers).catch(() => [])
        return answer(courseRecords(code, names, records, known))
      }),
  }
}
