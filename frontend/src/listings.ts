import { counted, periodLabel } from '../../shared/grades'
import { collections, listingKey, listings, termId, unreadable } from '../../shared/public'
import type { Capture, Unreadable } from '../../shared/public'
import type { Course, Term } from '../../shared/model'

/** One term's courses saved from myUNT, the newest first. */
export type Listings = {
  term: Term
  /** The semester alone, such as "Spring 2027". */
  name: string
  courses: Course[]
  /** The time each course was saved, by its code. */
  savedAt: Record<string, string>
  /** A number for the content of each listing, by its code. */
  contents: Record<string, number>
  /** Courses with a saved listing that this version cannot read. */
  unread: string[]
}

const known = new Map<string, number>()

/**
 * A number that changes with what a listing says about its classes. Options saved later keep an
 * earlier saved date, so the date alone does not show the change. Seat counts are left out, since
 * no schedule depends on them.
 */
function contentOf(course: Course) {
  const text = JSON.stringify(course, (key, value) =>
    key === 'seats' || key === 'capacity' ? undefined : value,
  )
  if (!known.has(text)) known.set(text, known.size)
  return known.get(text)!
}

/** Saved listings by term, the term of the newest listing first. */
export function byTerm(saved: Capture[], unread: Unreadable[] = []): Listings[] {
  return [...collections(saved).values()].map(({ term, courses }) => {
    const own = saved.filter((c) => termId(c.term) === term.id)
    const prefix = listingKey(own[0].term, '')
    return {
      term,
      name: periodLabel(own[0].term),
      courses,
      savedAt: Object.fromEntries(own.map((c) => [c.course.code, c.collected])),
      contents: Object.fromEntries(own.map((c) => [c.course.code, contentOf(c.course)])),
      unread: unread.filter((u) => u.key.startsWith(prefix)).map((u) => u.key.slice(prefix.length)),
    }
  })
}

/** What the extension has saved, read at one time, so that every listing is in one of the lists. */
export async function readListings() {
  const all = await chrome.storage.local.get<Record<string, unknown>>(null)
  const unread = unreadable(all)
  return { saved: byTerm(listings(all), unread), unread }
}

/** "2 options", or "2 saved options" of a course saved from myUNT, which has only those chosen there. */
export const optionCount = ({ options }: Course, { kind }: Term) =>
  counted(options.length, kind === 'public' ? 'saved option' : 'option')

/** Says how many saved options have a class that is not open, or '' when every class is open. */
export function leftOut({ sections, options }: Course) {
  const shut = new Set(sections.filter((s) => s.status !== 'Open').map((s) => s.classNumber))
  const count = options.filter((option) => option.some((n) => shut.has(n))).length
  if (!count) return ''
  const [are, them] = count === 1 ? ['is', 'it'] : ['are', 'them']
  return counted(count, 'saved option') + ' ' + are + ' not open, so schedules leave ' + them + ' out.'
}

/** The course of a term that was saved last, and when. */
export function newest({ courses: [{ code }], savedAt }: Listings) {
  return { code, at: savedAt[code] }
}

/** A listing is marked once it is more than this many days old. */
const freshDays = 3

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

/** When a listing was saved, by the student's own calendar, and whether it is more than a few days old. */
export function savedDate(collected: string, now = new Date()) {
  const date = new Date(collected)
  // Rounding absorbs the hour a daylight saving change adds or takes.
  const days = Math.round((midnight(now).getTime() - midnight(date).getTime()) / 86400000)
  if (days <= 0) return { text: 'Saved today', old: false }
  if (days === 1) return { text: 'Saved yesterday', old: false }
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year })
  const old = days > freshDays
  return { text: 'Saved ' + day + (old ? ' · ' + days + ' days ago' : ''), old }
}

/** Where the extension keeps the term a student last asked for. */
export const choiceKey = 'planner:term'

/** A term as the student asked for it, which only a course saved later outranks. */
export const choice = (term: string, now = new Date()) => ({ term, at: now.toISOString() })

/**
 * The term to open: the one the address asks for, else the student's last choice, else the one whose
 * listing was saved last. Saving a course after choosing a term is the later word on what to plan.
 */
export function openingTerm(saved: Listings[], asked: string | null, kept: unknown) {
  if (asked) return asked
  const { term, at } = (kept ?? {}) as Partial<ReturnType<typeof choice>>
  const last = saved[0] && newest(saved[0]).at
  if (typeof term === 'string' && typeof at === 'string' && !(last > at)) return term
  return saved[0]?.term.id
}

/** Whether a term's id is that of saved listings. Any other term comes from the service. */
export const savedTerm = (id: string) => id.startsWith(termId(''))
