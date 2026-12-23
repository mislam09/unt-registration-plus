import {
  counted,
  letters,
  newestFirst,
  periodLabel,
  sameSeries,
  sharesOf,
  tally,
  totalOf,
} from './grades'
import type { Share } from './grades'
import type { Grades, History, InstructorGrades, TaughtCourse } from './model'

/** Two spellings of one name: letter case, spacing and Unicode compatibility forms make no difference. */
const normalized = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether two names are spelled alike, as grade records and myUNT write one instructor's name. */
export const sameName = (a: string, b: string) => normalized(a) === normalized(b)

/** These names once each, in the order and spelling of their first use. */
export const distinctNames = (names: string[]) =>
  names.filter((name, i) => normalized(name) && names.findIndex((n) => sameName(n, name)) === i)

/**
 * Every grade label spelled like an instructor's name. Grade files can spell one name differently,
 * so a name may match a label in each. Records carry no other identity than the name, so callers say
 * that they are recorded under it.
 */
export function labelsFor(name: string, records: Pick<History, 'instructor'>[]) {
  if (!normalized(name)) return []
  return [...new Set(records.map((r) => r.instructor))].filter((label) => sameName(label, name))
}

/** Words that belong to the last name after them, as in "de la Cruz" or "van der Berg". */
const particles = /^(al|bin|da|de|del|dela|della|den|der|dos|el|la|st\.?|van|von)$/i
const suffixes = /^(jr|sr|ii|iii|iv)\.?$/i

/** The parts of a name written "First Middle Last Jr". */
function partsOf(name: string) {
  const words = name.trim().split(/\s+/)
  let end = words.length
  while (end > 1 && suffixes.test(words[end - 1])) end--
  let start = end - 1
  // myUNT writes the second part of some last names in lower case, as in "Reed marlowe".
  if (start > 1 && /^\p{Ll}/u.test(words[start]) && !particles.test(words[start])) start--
  while (start > 1 && particles.test(words[start - 1])) start--
  return {
    first: start ? words[0] : '',
    middle: words.slice(1, start).join(' '),
    last: words.slice(start, end).join(' ').replace(/,$/, ''),
    suffix: words.slice(end).join(' ').replaceAll('.', ''),
  }
}
const lastName = (name: string) => partsOf(name).last

/**
 * Whether two names differ only by a middle name that one of them leaves out. myUNT gives some
 * instructors a middle name or a second last name that the grade records do not have.
 */
function nearName(a: string, b: string) {
  const [one, other] = [partsOf(a), partsOf(b)]
  return (
    !one.middle !== !other.middle &&
    !!one.first &&
    (['first', 'last', 'suffix'] as const).every((part) => sameName(one[part], other[part]))
  )
}

/**
 * The labels under which the grades have an instructor: every one spelled like the name and, where the
 * newest release has none of those, the only one that differs by a middle name. That one must not fit
 * any other of the course's instructors.
 */
export function recordedAs(name: string, records: History[], others: string[] = []) {
  const exact = labelsFor(name, records)
  const newest = newestRelease(records, (r) => r.period)
  if (labelsFor(name, newest).length) return exact
  const near = [...new Set(records.map((r) => r.instructor))].filter(
    (label) =>
      nearName(label, name) &&
      !others.some((n) => !sameName(n, name) && (sameName(n, label) || nearName(n, label))),
  )
  return distinctNames(near).length === 1 ? [...exact, ...near] : exact
}

/** A name without its middle name, as grade records may have it, or null for one without. */
function withoutMiddle(name: string) {
  const { first, middle, last, suffix } = partsOf(name)
  return middle ? [first, last, suffix].filter(Boolean).join(' ') : null
}

/**
 * The search for an instructor's reviews on Rate My Professors. Profiles there have a first and a last
 * name, and a middle name in the search brings up other people who have it as their last name.
 */
export function reviewsUrl(name: string) {
  const { first, last } = partsOf(name)
  const query = [first, last, 'University of North Texas'].filter(Boolean).join(' ')
  return 'https://www.ratemyprofessors.com/search/professors?q=' + encodeURIComponent(query)
}

/** The fewest letter grades that make an average. */
const averageFrom = 5

/**
 * The average of the grades A to F, from four points down to none, to two decimals. Null with fewer
 * than five of them. Other codes carry no points.
 */
export function averageGpa(counts: Record<string, number>) {
  const graded = letters.reduce((total, grade) => total + (counts[grade] ?? 0), 0)
  if (graded < averageFrom) return null
  const points = letters.reduce((total, grade, i) => total + (4 - i) * (counts[grade] ?? 0), 0)
  return Math.round((100 * points) / graded) / 100
}

export type Totals = {
  gpa: number | null
  /** Everyone with a grade, a withdrawal or another code. The shares are of all of them. */
  students: number
  shares: Share[]
}
export type SemesterSummary = Totals & { period: string }
/** Grades in one course. `latest` is the newest semester, such as "2025 Fall", which comes first. */
export type CourseSummary = Totals & { latest: string; semesters: SemesterSummary[] }
export type OtherCourse = Totals & {
  code: string
  title: string | null
  latest: string
  semesters: number
}
/** Grades in other courses, added up and one by one, newest first. */
export type OtherCourses = Totals & { latest: string; courses: OtherCourse[] }

/** The average, the number of students and the grade shares of these records taken together. */
export function totals(records: Pick<History, 'counts'>[]): Totals {
  const counts = tally(records)
  return { gpa: averageGpa(counts), students: totalOf(counts), shares: sharesOf(counts) }
}

type Graded = Pick<History, 'counts' | 'source' | 'url' | 'convention'>

/** The entries of the newest release, sorted newest first. Releases count grades in different ways. */
function newestRelease<T extends Graded>(entries: T[], period: (entry: T) => string) {
  const sorted = entries
    .filter((entry) => totalOf(entry.counts) > 0)
    .sort((a, b) => newestFirst(period(a), period(b)))
  return sorted.filter((entry) => sameSeries(entry, sorted[0]))
}

function summarize(records: History[]): CourseSummary | null {
  if (!records.length) return null
  const periods = [...new Set(records.map((r) => r.period))]
  return {
    ...totals(records),
    latest: periods[0],
    semesters: periods.map((period) => ({
      period,
      ...totals(records.filter((r) => r.period === period)),
    })),
  }
}

export type InstructorRecord = {
  name: string
  /** Grades in the course from its newest release, in sections this instructor taught alone. */
  here: CourseSummary | null
  /**
   * Without those, the newest semester in which the course's records name the instructor at all, in
   * an older release or on a team.
   */
  earlier: string | null
  /** Without grades here, those in other courses once they are known. */
  elsewhere: OtherCourses | null
}
/** What the grade records say about a course and the instructors of its sections. */
export type CourseRecords = {
  course: CourseSummary | null
  instructors: InstructorRecord[]
  formerCode?: Grades['formerCode']
}

const subjectOf = (code: string) => code.split(' ')[0]

/**
 * The courses under this name in the service's answer. When the newest release has none of them, those
 * under the name without its middle name count if they are in the subject of this course.
 */
function taughtBy(name: string, code: string, names: string[], known: InstructorGrades[]) {
  const under = (label: string) => known.find((entry) => sameName(entry.name, label))?.courses ?? []
  const own = under(name)
  const short = withoutMiddle(name)
  if (!short || names.some((n) => sameName(n, short))) return own
  const near = under(short)
  const newest = newestRelease([...own, ...near], (course) => course.latest)
  if (newest.some((course) => own.includes(course))) return own
  return near.some((course) => subjectOf(course.code) === subjectOf(code)) ? near : own
}

function otherCourses(code: string, taught: TaughtCourse[]): OtherCourses | null {
  const courses = newestRelease(
    taught.filter((course) => course.code !== code),
    (course) => course.latest,
  )
  if (!courses.length) return null
  return {
    ...totals(courses),
    latest: courses[0].latest,
    courses: courses.map((course) => ({
      code: course.code,
      title: course.title,
      latest: course.latest,
      semesters: course.semesters,
      ...totals([course]),
    })),
  }
}

/**
 * These names in short: the last name of each, with the first letter of the first name where two of
 * them share it.
 */
export function shortNames(names: string[]) {
  const last = names.map(lastName)
  return names.map((name, i) =>
    last.some((other, j) => j !== i && sameName(other, last[i])) && last[i] !== name
      ? name.trim()[0] + '. ' + last[i]
      : last[i],
  )
}

const height = ({ here }: InstructorRecord) => (here ? (here.gpa ?? -1) : -2)

/**
 * The records of a course by the instructors named, one entry each: the highest average first, then
 * those without an average, then those without grades here. `known` is the service's answer about
 * instructors without grades here, and changes nothing for the others.
 */
export function courseRecords(
  code: string,
  names: string[],
  records: History[],
  known: InstructorGrades[] = [],
): CourseRecords {
  const newest = newestRelease(records, (r) => r.period)
  // The names on a team count one by one.
  const people = records.flatMap((r) =>
    r.instructor.split('; ').map((instructor) => ({ ...r, instructor })),
  )
  const instructors = distinctNames(names).map((name): InstructorRecord => {
    const labels = recordedAs(name, people, names)
    const here = summarize(newest.filter((r) => labels.includes(r.instructor)))
    if (here) return { name, here, earlier: null, elsewhere: null }
    const named = records.filter((r) => r.instructor.split('; ').some((n) => labels.includes(n)))
    const [earlier = null] = named.map((r) => r.period).sort(newestFirst)
    const taught = taughtBy(name, code, names, known)
    return { name, here, earlier, elsewhere: otherCourses(code, taught) }
  })
  return {
    course: summarize(newest),
    instructors: instructors.sort((a, b) => height(b) - height(a) || a.name.localeCompare(b.name, 'en')),
  }
}

/**
 * The names to ask the service about: those of the instructors without grades here, and each without its
 * middle name as well.
 */
export const namesWithoutGrades = ({ instructors }: CourseRecords) =>
  distinctNames(
    instructors.filter((i) => !i.here).flatMap(({ name }) => [name, withoutMiddle(name) ?? '']),
  )

/** An average as every page writes it, such as "2.50". */
export const gpaText = (gpa: number) => gpa.toFixed(2)

/**
 * What stands in place of the average of a course that grades in another way: the code that most
 * students got and its share, such as "98% P". Empty where no code has half of the grades.
 */
export function mainShare({ gpa, shares }: Pick<Totals, 'gpa' | 'shares'>) {
  const main = shares.find(([grade, percent]) => percent >= 50 && !letters.includes(grade))
  if (gpa !== null || !main || main[0] === 'Other') return ''
  const [grade, percent] = main
  return (percent < 100 ? Math.min(99, Math.round(percent)) : 100) + '% ' + grade
}

/** The same with the code P in words, such as "98% passed (P)". */
export const passed = (share: string) => share.replace(/ P$/, ' passed (P)')

/** Such as "2.50 GPA · 997 students" or "98% P · 444 students". */
export function averageText(totals: Totals) {
  const average = totals.gpa === null ? mainShare(totals) : gpaText(totals.gpa) + ' GPA'
  return (average && average + ' · ') + counted(totals.students, 'student')
}

/**
 * One line about an instructor: the average here, or that there is none and what other courses say,
 * such as "No grades in this course yet · 3.86 GPA across 8 other courses".
 */
export function instructorText({ here, earlier, elsewhere }: InstructorRecord) {
  if (here) return averageText(here)
  const none = earlier
    ? 'Last taught ' + periodLabel(earlier) + ', no recent average'
    : 'No grades in this course yet'
  if (!elsewhere) return none
  const { gpa, courses } = elsewhere
  const others = counted(courses.length, 'other course')
  if (gpa === null) return `${none} · Grades in ${others}`
  return `${none} · ${gpaText(gpa)} GPA ${courses.length === 1 ? 'in' : 'across'} ${others}`
}

const charted = [...letters, 'W']

/** The names of the parts of a grade bar, in their order. */
export const barParts = [...charted, 'Other']

/** The seven parts of a grade bar: A, B, C, D, F and W, zero or not, and all other codes together. */
export function barShares(shares: Share[]): Share[] {
  const part = (keep: (grade: string) => boolean) =>
    shares.reduce((total, [grade, percent]) => total + (keep(grade) ? percent : 0), 0)
  return [
    ...charted.map((grade): Share => [grade, part((g) => g === grade)]),
    ['Other', part((g) => !charted.includes(g))],
  ]
}

/** Such as "A 27.4%, B 13.2%", which says in words what a bar shows, without shares that round to none. */
export const sharesText = (shares: Share[]) =>
  shares
    .filter(([, percent]) => percent >= 0.05)
    .map(([grade, percent]) => `${grade} ${percent.toFixed(1)}%`)
    .join(', ')
