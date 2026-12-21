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

/** Sorts grade periods such as "2025 Fall" newest first, with Fall before Summer and Spring. */
export const newestFirst = (a: string, b: string) => ordinal(b) - ordinal(a)

export function sourceLink(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    // A missing source link still leaves the credit visible.
  }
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

// UNT's catalog defines these codes outside its grading list (docs/data.md cites the page).
const meanings: Record<string, string> = { WA: 'administrative withdrawal', AU: 'audit' }

/** What UNT says a code outside its grading list means, without guessing for the others. */
export const codeMeaning = (code: string) => meanings[code] ?? "not defined in UNT's catalog"

/**
 * Coverage counts leave out sections under five, and UNT's files hold none under five, apart from
 * the 2017–18 file's sections of four (docs/data.md).
 */
export const underFive =
  "Sections under five students are not shown or counted. UNT's releases omit them (in 2017–18, those under four)."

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

const counted = (n: number, noun: string) =>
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
