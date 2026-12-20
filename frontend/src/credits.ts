import type { Course } from '../../shared/model'
import type { Choice } from './calendar'

type Credits = Pick<Course, 'credits' | 'creditsMax'>

function label(low: number, high: number) {
  if (high > low) return low + '–' + high + ' credits'
  return low + (low === 1 ? ' credit' : ' credits')
}

/** "3 credits", or a range such as "1–6 credits" for a variable-credit course. */
export function creditText({ credits, creditsMax }: Credits) {
  return credits == null ? 'Credits unconfirmed' : label(credits, creditsMax ?? credits)
}

/** The courses' combined credits, as a range when any is variable, or null when any is unknown. */
export function creditTotal(courses: Credits[]) {
  if (courses.some((c) => c.credits == null)) return null
  // Credits have at most one decimal place, so rounding drops float error such as 0.1 + 0.2.
  const sum = (count: (c: Credits) => number) =>
    Math.round(courses.reduce((total, c) => total + count(c), 0) * 10) / 10
  return label(
    sum((c) => c.credits!),
    sum((c) => c.creditsMax ?? c.credits!),
  )
}

/** Each item's known course credits, given only for the course's first listed section. */
export function listedCredits(items: Choice[]) {
  return items.map(({ course }, i) =>
    course.credits != null && items.findIndex((item) => item.course.code === course.code) === i
      ? creditText(course)
      : '',
  )
}
