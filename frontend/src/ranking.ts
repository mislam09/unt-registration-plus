import type { Term } from '../../shared/model'
import { choices, outsideTerm } from './calendar'
import { instructorAverage, teachersOf } from './records'
import type { AverageOf, Teacher } from './records'
import type { Schedules } from './workspace'

/** The most schedules that the service is asked for. */
const planLimit = 5

/**
 * Of how many schedules a full list has the best, such as "best of 16 or more". The search counts only
 * the schedules that it did not have to skip, so more can fit. Empty when all that fit are listed. A
 * search that stopped early says so itself.
 */
export function bestOf({
  plans,
  completed = 0,
  truncated,
}: Pick<Schedules, 'plans' | 'completed' | 'truncated'>) {
  if (truncated || plans.length < planLimit) return ''
  return completed > plans.length
    ? 'best of ' + completed.toLocaleString('en-US') + ' or more'
    : 'best that fit'
}

/**
 * These schedules with the ones that meet the preferences equally well in the order of their
 * instructor averages, the highest first and an unknown one last. Others keep the service's order:
 * fewer optional courses left out, then the lower penalty.
 */
export function byAverage({ plans, courses }: Pick<Schedules, 'plans' | 'courses'>, average: AverageOf) {
  const means = new Map(
    plans.map((plan) => [plan, instructorAverage(choices(courses, plan), average).mean ?? -1]),
  )
  return plans.toSorted(
    (a, b) =>
      (a.omitted?.length ?? 0) - (b.omitted?.length ?? 0) ||
      a.penalty - b.penalty ||
      means.get(b)! - means.get(a)!,
  )
}

/** Preferred instructors whom no listed schedule has, for the same reason. */
export type Unmet = {
  teachers: Teacher[]
  /** Sections of theirs that can be pinned. Without any, their class times are not announced yet. */
  pins: string[]
  /** Whether no schedule can have them as things stand, so that a pin leads to what is in the way. */
  blocked: boolean
}

/**
 * Preferred instructors whom none of these schedules has, first those whom another schedule can have. A
 * schedule without them can rank higher, so others may well have them. Those with a pinned section are
 * left out, as only an optional course can miss its pin and the planner names that course already.
 */
export function unmet(
  { plans, courses, prefs, truncated }: Pick<Schedules, 'plans' | 'courses' | 'prefs' | 'truncated'>,
  term: Term,
): Unmet[] {
  const { preferredInstructors: chosen, pinned, openOnly } = prefs
  if (!chosen.length) return []
  const used = new Set([...pinned, ...plans.flatMap((plan) => Object.values(plan.classes).flat())])
  // A catalog knows a person by one id in all courses, and one course with them is enough.
  const met = courses
    .flatMap((c) => c.sections.filter((s) => used.has(s.classNumber)))
    .flatMap((s) => s.instructors.map((i) => i.id))
  const allListed = !truncated && plans.length < planLimit
  const missing = courses
    .flatMap(teachersOf)
    .filter(({ ids }) => ids.some((id) => chosen.includes(id)) && !ids.some((id) => met.includes(id)))
    .map((teacher) => {
      const timed = teacher.sections.filter((s) => s.timing !== 'unknown')
      const eligible = timed.filter((s) => !openOnly || s.status === 'Open')
      // A class outside the term is in no schedule until it is pinned, even with all of them listed.
      const usable = eligible.filter((s) => !allListed || outsideTerm(s, term))
      const pins = [usable, eligible, timed].find((sections) => sections.length) ?? []
      return { teacher, pins: pins.map((s) => s.number), blocked: !usable.length }
    })
  return [
    missing.filter((m) => !m.blocked),
    missing.filter((m) => m.blocked && m.pins.length),
    missing.filter((m) => !m.pins.length),
  ]
    .filter((group) => group.length)
    .map((group) => ({
      teachers: group.map((m) => m.teacher),
      pins: group.flatMap((m) => m.pins),
      blocked: group[0].blocked,
    }))
}
