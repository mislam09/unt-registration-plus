import type { Course } from './model'

export type Credits = Pick<Course, 'credits' | 'creditsMax'>

function label(low: number, high: number) {
  if (high > low) return low + '–' + high + ' credits'
  return low + (low === 1 ? ' credit' : ' credits')
}

/** "3 credits", or a range such as "1–6 credits" for a variable-credit course. */
export function creditText({ credits, creditsMax }: Credits) {
  return credits == null ? 'Credits unknown' : label(credits, creditsMax ?? credits)
}

/**
 * The courses' combined credits, as a range when any is variable. Without the credits of every course,
 * it is the least that the others add up to, such as "at least 3 credits", or null when that is none.
 */
export function creditTotal(courses: Credits[]) {
  const known = courses.filter((c) => c.credits != null)
  // myUNT shows units to two decimal places.
  const sum = (count: (c: Credits) => number) =>
    Math.round(known.reduce((total, c) => total + count(c), 0) * 100) / 100
  const least = sum((c) => c.credits!)
  if (known.length < courses.length) return least ? 'at least ' + label(least, least) : null
  return label(
    least,
    sum((c) => c.creditsMax ?? c.credits!),
  )
}

/** Each item's known course credits, given only for the course's first listed section. */
export function listedCredits(items: { course: Course }[]) {
  return items.map(({ course }, i) =>
    course.credits != null && items.findIndex((item) => item.course.code === course.code) === i
      ? creditText(course)
      : '',
  )
}
