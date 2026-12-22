import { coursePattern, courseTitle, termPattern, validCapture } from '../../shared/public'
import type { Capture } from '../../shared/public'
import type { Credits } from '../../shared/credits'
import type { CourseRecords, Totals } from '../../shared/instructors'

/**
 * What the pages and the popup ask the worker for. An option is the class numbers of one row, taken
 * together. A capture sent here holds only the options it is about and their sections. The answer to
 * every command about saved options has the options saved after it, so that a page shows what storage
 * holds.
 */
export type Command =
  /**
   * The grades of the listed courses in short. `titles` has the titles that the list gives to some of
   * them, by code. They stay in the browser. `again` is as in the command below.
   */
  | { type: 'summaries'; codes: string[]; titles?: Record<string, string>; again?: boolean }
  /**
   * The grade records of a course and of these instructors, or without names of everyone who taught
   * it. `others` adds the other courses of those without grades here. `again` asks the service once
   * more after a failure that is still remembered.
   */
  | { type: 'records'; code: string; names?: string[]; others?: boolean; again?: boolean }
  /** The options of a course that are saved, and its credits. */
  | { type: 'chosen'; term: string; code: string }
  /** Saves these options beside the ones saved before. */
  | { type: 'choose'; capture: Capture }
  /**
   * Updates those of these options that are still saved, and adds none. The classes in `changed` were
   * read anew. The others only bring what the page tells beside its grid.
   */
  | { type: 'refresh'; capture: Capture; changed: string[] }
  /** Removes these options, or all of the course's without `options`. */
  | { type: 'drop'; term: string; code: string; options?: string[][] }
  /** How each of these options fits the saved options of the other courses of the term. */
  | { type: 'fits'; capture: Capture }
  | { type: 'open'; term?: string; code?: string }

/** Saved options by class numbers. No section among them was read before `collected`. */
export type Chosen = { options: string[][]; collected: string }

/** A course's grades in the newest release and some of its instructors, those of its latest semester first. */
export type CourseLine = Totals & {
  /** The newest semester, such as "2025 Fall". An instructor's own is that of their last class here. */
  latest: string
  instructors: { name: string; latest: string; gpa: number | null }[]
  /** Instructors in the release who are not among them. */
  others: number
}

/**
 * How an option fits the other courses saved in its term: those with which every saved option
 * overlaps and those with which only some do. It may overlap the courses in `may`, because the dates of
 * a class are only in its class detail. `unsure` says that a class whose times are not known leaves the
 * answer open.
 */
export type Fit = { overlaps: string[]; some: string[]; may: string[]; unsure: boolean }

/** `consent` asks whether the student agreed to the data notice. The answer is a `Consent`. */
export type Message = { type: 'consent' } | Command

export type Consent = { agreed: boolean }

/** What the worker tells every myUNT tab once a listing was saved or removed. It says no more. */
export type Notification = { type: 'changed' }

/** `update` marks a failure that ends with an update of the extension. */
export type Reply =
  | {
      ok: true
      /** By course code, with null for a course without grades. Missing from an older service. */
      summaries?: Record<string, CourseLine | null>
      records?: CourseRecords
      /** Null when no option of the course is saved. */
      chosen?: Chosen | null
      /** Null when none are saved. Only the question about what is saved is answered with them. */
      credits?: Credits | null
      /** In the order of the options, with null where there is nothing to compare. */
      fits?: (Fit | null)[]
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

/** An option's class numbers in one order, by which rows, saved options and answers are matched. */
export const optionKey = (option: string[]) => [...option].sort().join('-')

/** These options of a listing and the sections in them. */
export function partOf(capture: Capture, options: string[][]): Capture {
  const held = new Set(options.flat())
  const sections = capture.course.sections.filter((s) => held.has(s.classNumber))
  return { ...capture, course: { ...capture.course, sections, options } }
}

/** The most courses and names that one message may ask about. A page lists far fewer. */
export const codeLimit = 300
export const nameLimit = 200

/** The most options that a saved listing may hold, and the most sections in them. */
export const optionLimit = 120
const sectionLimit = 150
export const tooMany = `A course can have up to ${optionLimit} saved options.`

/** These options in groups that one message can hold each. */
export function groupsOf(options: string[][]) {
  const groups: string[][][] = []
  let classes = new Set<string>()
  for (const option of options) {
    const group = groups.at(-1)
    const joined = new Set([...classes, ...option])
    if (group && group.length < optionLimit && joined.size <= sectionLimit) {
      group.push(option)
      classes = joined
    } else {
      groups.push([option])
      classes = new Set(option)
    }
  }
  return groups
}

const course = (code: unknown) => typeof code === 'string' && coursePattern.test(code)
const semester = (term: unknown) => typeof term === 'string' && termPattern.test(term)
const upTo = (limit: number, value: unknown, check: (item: unknown) => boolean) =>
  Array.isArray(value) && value.length <= limit && value.every(check)
const instructor = (name: unknown) => typeof name === 'string' && !!name.trim() && name.length <= 120
const classNumber = (value: unknown) => typeof value === 'string' && /^\d{1,8}$/.test(value)
const titled = (codes: string[], value: unknown) =>
  value === undefined ||
  (!!value &&
    typeof value === 'object' &&
    Object.entries(value).every(([code, title]) => codes.includes(code) && courseTitle(title)))
const flag = (value: unknown) => value === undefined || typeof value === 'boolean'

export function validMessage(value: unknown): value is Message {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  const m = value as Message
  switch (m.type) {
    case 'consent':
      return true
    case 'summaries':
      return upTo(codeLimit, m.codes, course) && titled(m.codes, m.titles) && flag(m.again)
    case 'records':
      return (
        course(m.code) &&
        (m.names === undefined || upTo(nameLimit, m.names, instructor)) &&
        flag(m.others) &&
        flag(m.again)
      )
    case 'chosen':
      return semester(m.term) && course(m.code)
    case 'drop':
      return (
        semester(m.term) &&
        course(m.code) &&
        (m.options === undefined ||
          upTo(optionLimit, m.options, (option) => upTo(6, option, classNumber)))
      )
    case 'open':
      return (m.term === undefined || semester(m.term)) && (m.code === undefined || course(m.code))
    case 'refresh':
    case 'choose':
    case 'fits':
      return (
        validCapture(m.capture) &&
        JSON.stringify(m.capture).length <= listingLimit &&
        (m.type !== 'refresh' || upTo(sectionLimit, m.changed, classNumber))
      )
    default:
      return false
  }
}

/** Only this extension's popup and top frames of supported myUNT pages may send commands. */
export function accepts(sender: chrome.runtime.MessageSender, id: string, popup: string) {
  return (
    sender.id === id && (sender.url === popup || (supported(sender.url || '') && sender.frameId === 0))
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
