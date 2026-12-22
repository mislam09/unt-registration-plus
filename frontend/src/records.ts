import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from 'react'
import { api } from '../../shared/api'
import { periodLabel } from '../../shared/grades'
import {
  averageText,
  courseRecords,
  distinctNames,
  gpaText,
  namesWithoutGrades,
  sameName,
} from '../../shared/instructors'
import type { CourseRecords, InstructorRecord, Totals } from '../../shared/instructors'
import type { Course, CourseGrades, Grades, InstructorGrades, Section } from '../../shared/model'
import type { Choice } from './calendar'
import { failureText, useResource } from './ui'

/** The instructors of a course's sections, each name once. */
export const instructorsOf = (course: Pick<Course, 'sections'>) =>
  distinctNames(course.sections.flatMap((s) => s.instructors.map((i) => i.name)))

/** A person who teaches a course, with the ids that its sections give them. */
export type Teacher = { code: string; name: string; ids: string[]; sections: Section[] }

/**
 * Who teaches a course, each person once. Every section saved from myUNT gives its instructors ids of
 * its own, while a catalog knows a person by one id.
 */
export function teachersOf({ code, sections }: Pick<Course, 'code' | 'sections'>) {
  const teachers: Teacher[] = []
  for (const section of sections)
    for (const { id, name } of section.instructors) {
      let teacher = teachers.find((t) => t.ids.includes(id) || sameName(t.name, name))
      if (!teacher) teachers.push((teacher = { code, name, ids: [], sections: [] }))
      if (!teacher.ids.includes(id)) teacher.ids.push(id)
      if (!teacher.sections.includes(section)) teacher.sections.push(section)
    }
  return teachers
}

/** What the grades say about the instructor of this name. */
export const recordOf = (records: CourseRecords | undefined, name: string) =>
  records?.instructors.find((record) => sameName(record.name, name))

/** Such as "2.50 GPA · 997 students · last taught Fall 2025". */
export const summaryText = (summary: Totals & { latest: string }) =>
  averageText(summary) + ' · last taught ' + periodLabel(summary.latest)

/**
 * The average alone, for beside a name: "2.50 GPA", or "3.86 GPA in other courses" for an instructor
 * without grades in this one. Empty when no average is known.
 */
export function shortAverage({ here, elsewhere }: InstructorRecord) {
  if (here) return here.gpa === null ? '' : gpaText(here.gpa) + ' GPA'
  return elsewhere?.gpa == null ? '' : gpaText(elsewhere.gpa) + ' GPA in other courses'
}

type Asked = { code: string; names: string[] }
type Answer = { grades?: Grades; error?: string }

/**
 * The service's answers about courses and instructors. It is asked once for each while the page is
 * open, since the extension's requests are kept out of the browser's cache and several views show
 * the same course. A failed request waits for `retry`. Only the names of instructors without grades in
 * their course are sent, to ask about their other courses, in one request once every course has
 * answered. A failure of that request leaves their lines without those courses.
 */
export function gradeStore() {
  const answers = new Map<string, Answer>()
  const asked = new Map<string, string[]>()
  const others = new Map<string, InstructorGrades>()
  const listeners = new Set<() => void>()
  let version = 0
  let awaited = 0
  function changed() {
    version++
    for (const listener of listeners) listener()
  }
  async function askInstructors() {
    const names = distinctNames(
      [...asked].flatMap(([code, names]) => {
        const { grades } = answers.get(code)!
        return grades ? namesWithoutGrades(courseRecords(code, names, grades.records)) : []
      }),
    ).filter((name) => !others.has(name))
    if (!names.length) return
    // Marked at once, so that the same names are not asked about twice.
    for (const name of names) others.set(name, { name, courses: [] })
    try {
      for (const entry of await api.instructors(names)) {
        const name = names.find((n) => sameName(n, entry.name))
        if (name) others.set(name, entry)
      }
      changed()
    } catch {
      for (const name of names) others.delete(name)
    }
  }
  async function askCourse(code: string) {
    awaited++
    answers.set(code, {})
    answers.set(
      code,
      await api.grades(code).then(
        (grades) => ({ grades }),
        (error) => ({ error: failureText(error) }),
      ),
    )
    awaited--
    changed()
    if (!awaited) await askInstructors()
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    version: () => version,
    ask(courses: Asked[]) {
      const fresh = courses.filter(({ code }) => !answers.has(code))
      for (const { code, names } of courses)
        asked.set(code, distinctNames([...(asked.get(code) ?? []), ...names]))
      for (const code of new Set(fresh.map((c) => c.code))) void askCourse(code)
      if (!awaited) void askInstructors()
    },
    retry() {
      for (const [code, { error }] of answers) if (error) void askCourse(code)
      changed()
    },
    answer: (code: string): Answer => answers.get(code) ?? {},
    records({ code, names }: Asked) {
      const grades = answers.get(code)?.grades
      return grades && courseRecords(code, names, grades.records, [...others.values()])
    },
  }
}

const store = gradeStore()

/** An instructor's average GPA in a course, null when none is known and undefined while it loads. */
export type AverageOf = (code: string, name: string) => number | null | undefined

/**
 * The grades of these courses and their instructors, which the service is asked for unless another
 * view already did.
 */
export function useRecords(courses: Pick<Course, 'code' | 'sections'>[]) {
  const version = useSyncExternalStore(store.subscribe, store.version)
  const key = JSON.stringify(courses.map((c): Asked => ({ code: c.code, names: instructorsOf(c) })))
  const ask = useEffectEvent(() => store.ask(JSON.parse(key)))
  useEffect(() => ask(), [key])
  return useMemo(() => {
    const listed: Asked[] = JSON.parse(key)
    const answers = listed.map(({ code }) => store.answer(code))
    const records = new Map(listed.map((course) => [course.code, store.records(course)]))
    const average: AverageOf = (code, name) => {
      if (store.answer(code).error) return null
      const known = records.get(code)
      return known && (recordOf(known, name)?.here?.gpa ?? null)
    }
    return {
      /** The records of a course, undefined until the service has answered. */
      of: (code: string) => records.get(code),
      /** The course's grades as the service lists them. */
      grades: (code: string) => store.answer(code).grades,
      average,
      loading: answers.some(({ grades, error }) => !grades && !error),
      error: answers.find(({ error }) => error)?.error,
      retry: store.retry,
    }
    // `version` stands for what the store holds.
  }, [key, version])
}

const summaries = new Map<string, CourseGrades | null>()

/**
 * The grades of each of these courses in short, null for a course without any. The service is asked once
 * for each course, in one request for all that are new.
 */
export function useSummaries(codes: string[]) {
  const { error, retry } = useResource(JSON.stringify(codes), async (signal) => {
    const fresh = codes.filter((code) => !summaries.has(code))
    const found = fresh.length ? ((await api.summaries(fresh, signal)) ?? []) : []
    for (const code of fresh) summaries.set(code, found.find((course) => course.code === code) ?? null)
  })
  return { of: (code: string) => summaries.get(code), error, retry }
}

/**
 * What the summary of a course says about the instructors of its sections, the highest average first.
 * It names a few of all who taught the course. An instructor that it leaves out may have grades too, so
 * the list has only those it names unless it names everyone.
 */
export function instructorsInShort(
  course: Pick<Course, 'code' | 'sections'>,
  summary: CourseGrades | null,
): InstructorRecord[] {
  const { source = '', url = '', convention = '', instructors = [], instructorCount = 0 } = summary ?? {}
  const records = instructors.map(({ name, latest, counts, sample }) => ({
    ...{ source, url, convention, counts, sample },
    period: latest,
    instructor: name,
  }))
  const known = courseRecords(course.code, instructorsOf(course), records).instructors
  return instructorCount > instructors.length ? known.filter((record) => record.here) : known
}

/** "Avery Reed 2.50 GPA, Kai Nguyen" for these sections of a course, or that nobody is named yet. */
export const taughtBy = (code: string, sections: Section[], average?: AverageOf) =>
  instructorsOf({ sections })
    .map((name) => {
      const gpa = average?.(code, name)
      return gpa == null ? name : name + ' ' + gpaText(gpa) + ' GPA'
    })
    .join(', ') || 'Instructor to be announced'

/**
 * The mean of the averages that the instructors of these sections have in their courses, each
 * instructor counted once per course. `known` of `named` instructors have an average.
 */
export function instructorAverage(items: Pick<Choice, 'course' | 'section'>[], average: AverageOf) {
  const codes = [...new Set(items.map((item) => item.course.code))]
  const averages = codes.flatMap((code) => {
    const sections = items.filter((item) => item.course.code === code).map((item) => item.section)
    return instructorsOf({ sections }).map((name) => average(code, name))
  })
  const known = averages.filter((gpa) => gpa != null)
  return {
    mean: known.length ? known.reduce((sum, gpa) => sum + gpa, 0) / known.length : null,
    known: known.length,
    named: averages.length,
    loading: averages.includes(undefined),
  }
}
