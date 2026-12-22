import { coursePattern, termPattern, validCapture } from '../../shared/public'
import type { Capture } from '../../shared/public'
import {
  counted,
  coverageNote,
  newestFirst,
  periodLabel,
  sameSeries,
  sharesOf,
  tally,
  totalOf,
} from '../../shared/grades'
import type { Share } from '../../shared/grades'
import type { CourseRecords } from '../../shared/instructors'
import type { Grades as GradeHistory } from '../../shared/model'

export type Command =
  | { type: 'history'; code: string }
  | { type: 'saved'; term: string; code: string }
  | { type: 'save'; capture: Capture }
  | { type: 'open'; term?: string; code?: string }

/**
 * What the class options page asks for. An option is the class numbers of one row, taken together. A
 * capture sent here holds only the options it is about and their sections. The answer to every
 * command but `records` has the options saved after it, so that a page shows what storage holds.
 */
export type OptionCommand =
  /** The grade records of a course and of the instructors named in its options. */
  | { type: 'records'; code: string; names: string[] }
  /** The options of a course that are saved. */
  | { type: 'chosen'; term: string; code: string }
  /** Saves these options beside the ones saved before. */
  | { type: 'choose'; capture: Capture }
  /** Updates those of these options that are still saved, and adds none. */
  | { type: 'refresh'; capture: Capture }
  /** Removes these options, or all of the course's without `options`. */
  | { type: 'drop'; term: string; code: string; options?: string[][] }

/** Saved options by class numbers. No section among them was read before `collected`. */
export type Chosen = { options: string[][]; collected: string }

/** `consent` asks whether the student agreed to the data notice. The answer is a `Consent`. */
export type Message = { type: 'consent' } | Command

export type Consent = { agreed: boolean }

/** One source and grading convention in the newest semester with grades, summed across instructors. */
export type Grades = {
  period: string
  /** Students graded in the sections shown. */
  students: number
  /** Sections shown, and all that list grades, when the import counted them. */
  sections?: { shown: number; graded: number }
  /** Percent of those students. Codes outside UNT's grading list share the Other entry. */
  shares: Share[]
}

/** `update` marks a failure that ends with an update of the extension. */
export type Reply =
  | {
      ok: true
      grades?: Grades | null
      saved?: string | null
      records?: CourseRecords
      /** Null when no option of the course is saved. */
      chosen?: Chosen | null
    }
  | { ok: false; error: string; update?: boolean }

// A 150-section listing whose sections meet five days a week with dates, in two rooms, with three
// instructors each and 120 six-component options measures about 160,000 characters.
export const listingLimit = 200000

/** Course results, and class options at the addresses myUNT uses signed out and signed in. */
export function supported(url: string) {
  try {
    const target = new URL(url)
    return (
      target.origin === 'https://my.unt.edu' &&
      /^\/psc\/ps(?:_\d+)?\/EMPLOYEE\/SA\/c\/SSR_STUDENT_FL\.SSR_(CLSRCH_ES|MD_SP|MD_CRSEINFO)_FL\.GBL$/.test(
        target.pathname,
      )
    )
  } catch {
    return false
  }
}

export function validMessage(value: unknown): value is Message {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  const m = value as Message
  switch (m.type) {
    case 'consent':
      return true
    case 'history':
      return typeof m.code === 'string' && coursePattern.test(m.code)
    case 'saved':
      return (
        typeof m.term === 'string' &&
        termPattern.test(m.term) &&
        typeof m.code === 'string' &&
        coursePattern.test(m.code)
      )
    case 'open':
      return (
        (m.term === undefined || (typeof m.term === 'string' && termPattern.test(m.term))) &&
        (m.code === undefined || (typeof m.code === 'string' && coursePattern.test(m.code)))
      )
    case 'save':
      return validCapture(m.capture) && JSON.stringify(m.capture).length <= listingLimit
    default:
      return false
  }
}

/** A grid position can be reused for a different instructor on the next visit. */
export function savedListing(capture: Capture, previous: unknown): Capture {
  const prior =
    validCapture(previous) &&
    previous.term === capture.term &&
    previous.course.code === capture.course.code
      ? previous.course.sections
      : []
  const listing = structuredClone(capture)
  for (const section of listing.course.sections) {
    const old = prior.find((s) => s.classNumber === section.classNumber && s.number === section.number)
    const ids = new Map(old?.instructors.map((i) => [i.name, i.id]))
    for (const instructor of section.instructors) {
      instructor.id = ids.get(instructor.name) ?? crypto.randomUUID().replaceAll('-', '').slice(0, 24)
      ids.set(instructor.name, instructor.id)
    }
  }
  return listing
}

/** Only this extension's popup and top frames of supported myUNT pages may send commands. */
export function accepts(sender: chrome.runtime.MessageSender, id: string, popup: string) {
  return (
    sender.id === id && (sender.url === popup || (supported(sender.url || '') && sender.frameId === 0))
  )
}

/** What the panel shows of a course's grade history, or null without any grades. */
export function gradeDetails({ records, coverage }: GradeHistory): Grades | null {
  const [newest] = [...records].sort((a, b) => newestFirst(a.period, b.period))
  if (!newest) return null
  const same = (h: (typeof records | typeof coverage)[number]) =>
    h.period === newest.period && sameSeries(h, newest)
  const counts = tally(records.filter(same))
  const students = totalOf(counts)
  if (!students) return null
  const note = coverageNote(coverage.filter(same))
  return {
    period: newest.period,
    students,
    ...(note?.graded && { sections: { shown: note.graded - note.left, graded: note.graded } }),
    shares: sharesOf(counts),
  }
}

/** The semester and number of students behind the shares, such as "Fall 2025 · 40 students". */
export function gradeSummary(code: string, grades?: Grades | null) {
  if (!grades) return `No grades to show for ${code}.`
  const { students, sections } = grades
  const part = sections && sections.shown < sections.graded ? sections.shown + ' of ' : ''
  return (
    periodLabel(grades.period) +
    ' · ' +
    counted(students, 'student') +
    (sections ? ' in ' + part + counted(sections.graded, 'section') : '')
  )
}

/** Whether the student agreed to the data notice, or undefined when the worker cannot be reached. */
export async function consented(): Promise<boolean | undefined> {
  try {
    const reply: Consent = await chrome.runtime.sendMessage({ type: 'consent' } satisfies Message)
    return reply.agreed
  } catch {
    return undefined
  }
}

export async function send(message: Command): Promise<Reply> {
  try {
    return await chrome.runtime.sendMessage(message)
  } catch {
    // An update leaves the script on an open page without a worker to ask, and without this ID.
    const connected = !!chrome.runtime?.id
    return {
      ok: false,
      error: connected
        ? 'This did not work. Try again.'
        : 'UNT Registration Plus was updated. Reload this page to keep using it.',
    }
  }
}
