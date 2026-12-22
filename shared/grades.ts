import type { Coverage, Exclusion, ExclusionReason, History } from './model'

/** A grade period or myUNT term such as "2018 Spring" in the planner's order, "Spring 2018". */
export function periodLabel(period: string) {
  return period.replace(/^(\d{4}) ([A-Za-z]+)$/, '$2 $1')
}

type Series = Pick<History, 'source' | 'url' | 'convention'>

export function sameSeries(a: Series, b: Series) {
  return a.source === b.source && a.url === b.url && a.convention === b.convention
}

const seasons = ['Winter', 'Spring', 'Summer', 'Fall']
const ordinal = (period: string) => +period.slice(0, 4) * 4 + seasons.indexOf(period.slice(5))

/** What to say where a course's grades include those under the code that it had before. */
export const formerCodeText = (code: string) => 'Includes grades from when this course was ' + code + '.'

/** Sorts grade periods such as "2025 Fall" newest first, with Fall before Summer and Spring. */
export const newestFirst = (a: string, b: string) => ordinal(b) - ordinal(a)

const lastMonth: Record<string, number> = { Winter: 1, Spring: 5, Summer: 8, Fall: 12 }

/** Whether a semester ended within the last two years. Older ones are named when a page counts on them. */
export function isLately(period: string, now = new Date()) {
  const end = +period.slice(0, 4) * 12 + lastMonth[period.slice(5)]
  return now.getFullYear() * 12 + now.getMonth() + 1 - end <= 24
}

/**
 * The codes UNT's grading system lists, and WF, which UNT discontinued in Fall 2018. The release
 * also uses other codes, which the planner groups as other codes.
 */
export const listedCodes = new Set([
  'A',
  'B',
  'C',
  'D',
  'F',
  'I',
  'W',
  'WF',
  'P',
  'NP',
  'PR',
  'NPR',
  'Z',
])

/** The letters that count toward an average, from four points down to none. */
export const letters = ['A', 'B', 'C', 'D', 'F']
const rank = (code: string) =>
  letters.includes(code) ? letters.indexOf(code) : letters.length + (listedCodes.has(code) ? 0 : 1)

/** Sorts grade codes as every list of grades shows them: A to F, the other listed codes, the rest. */
export const byGrade = (a: string, b: string) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0)

// UNT's catalog defines these codes outside its grading list (docs/data.md cites the page).
const meanings: Record<string, string> = { WA: 'administrative withdrawal', AU: 'audit' }

/** What UNT says a code outside its grading list means, undefined for the others. */
export const codeMeaning = (code: string): string | undefined => meanings[code]

/** Grade counts added up by code. Codes outside UNT's grading list share the Other entry. */
export function tally(records: Pick<History, 'counts'>[]) {
  const total: Record<string, number> = {}
  for (const { counts } of records)
    for (const [code, n] of Object.entries(counts)) {
      const grade = listedCodes.has(code) ? code : 'Other'
      total[grade] = (total[grade] ?? 0) + n
    }
  return total
}

/** A grade and the percentage of all grades that it makes up. */
export type Share = [grade: string, percent: number]

/** The percentage of each grade in these counts, in the order of every list of grades. */
export function sharesOf(counts: Record<string, number>): Share[] {
  const students = totalOf(counts)
  return Object.keys(counts)
    .filter((grade) => counts[grade] > 0)
    .sort(byGrade)
    .map((grade) => [grade, (100 * counts[grade]) / students])
}

export const totalOf = (counts: Record<string, number>) =>
  Object.values(counts).reduce((total, n) => total + n, 0)

const phrases: Record<ExclusionReason, string> = {
  no_grades: 'no grades listed',
  missing_instructor: 'no instructor named',
  ambiguous_instructor: 'different grades listed under each instructor',
  blank_grade: 'some grades left blank',
  zero_count: 'a grade counted zero times',
  duplicate_grade: 'a grade listed twice',
  enrollment_mismatch: 'grade totals that do not match enrollment',
}
const order = Object.keys(phrases)

/** A number and its noun, such as "1 section" or "1,310 students". */
export const counted = (n: number, noun: string) =>
  n.toLocaleString('en-US') + ' ' + noun + (n === 1 ? '' : 's')

/**
 * What the grades of these coverage entries leave out, in words: `text` says how many sections
 * with grades are not shown, `items` lists each reason when there is more than one, and
 * `ungraded` counts sections that list no grades, whose students are mostly graded in another
 * section. `left` of `graded` sections with grades are not shown. Enrollment is given only where
 * every entry reports it.
 */
export function coverageNote(entries: Coverage[]) {
  if (!entries.length) return null
  const shown = entries.reduce((total, e) => total + e.shown, 0)
  const reasons = new Map<ExclusionReason, Exclusion>()
  for (const { reason, sections, students } of entries.flatMap((e) => e.excluded)) {
    const before = reasons.get(reason)
    reasons.set(reason, {
      reason,
      sections: (before?.sections ?? 0) + sections,
      students:
        students === null || before?.students === null ? null : (before?.students ?? 0) + students,
    })
  }
  const hidden = [...reasons.values()]
    .filter((r) => r.reason !== 'no_grades')
    .sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason))
  const left = hidden.reduce((total, r) => total + r.sections, 0)
  const graded = shown + left
  const phrase = (r: Exclusion) => phrases[r.reason] ?? r.reason
  const enrolled = (r: Exclusion) =>
    r.students === null ? '' : ' (' + counted(r.students, 'student') + ')'
  let text = ''
  let items: string[] = []
  if (left === 0 && graded === 1) text = 'The one section with grades is shown.'
  else if (left === 0 && graded) text = 'All ' + counted(graded, 'section') + ' with grades are shown.'
  else if (hidden.length === 1)
    text = `${left} of ${counted(graded, 'section')}${enrolled(hidden[0])} not shown: ${phrase(hidden[0])}.`
  else if (left) {
    text = `${left} of ${counted(graded, 'section')} not shown:`
    items = hidden.map((r) => counted(r.sections, 'section') + enrolled(r) + ': ' + phrase(r))
  }
  const none = reasons.get('no_grades')?.sections ?? 0
  const lists = none === 1 ? ' lists no grades.' : ' list no grades.'
  const ungraded = none ? counted(none, graded ? 'more section' : 'section') + lists : ''
  return { text, items, ungraded, left, graded }
}
