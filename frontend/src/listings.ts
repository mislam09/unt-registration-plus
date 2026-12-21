import { collections, termId } from '../../shared/public'
import type { Capture } from '../../shared/public'
import type { Course, Term } from '../../shared/model'

/** One term's courses saved from myUNT, with the time each was saved by course code. */
export type Listings = { term: Term; courses: Course[]; savedAt: Record<string, string> }

/** Saved listings by term, the term of the newest listing first. */
export function byTerm(saved: Capture[]): Listings[] {
  return [...collections(saved).values()].map(({ term, courses }) => ({
    term,
    courses,
    savedAt: Object.fromEntries(
      saved.filter((c) => termId(c.term) === term.id).map((c) => [c.course.code, c.collected]),
    ),
  }))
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
  const newest = saved[0]
  const last = newest && newest.savedAt[newest.courses[0].code]
  if (typeof term === 'string' && typeof at === 'string' && !(last > at)) return term
  return newest?.term.id
}
