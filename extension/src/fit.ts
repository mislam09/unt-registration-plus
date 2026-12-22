import { validDates } from '../../shared/public'
import type { Capture } from '../../shared/public'
import type { Meeting, Section } from '../../shared/model'
import type { Fit } from './messages'

/**
 * Whether two meetings are held at the same time on a date both have, as the scheduler decides it
 * without travel time. A meeting without dates runs all term.
 */
function overlap(a: Meeting, b: Meeting) {
  if (a.day !== b.day || a.start >= b.end || b.start >= a.end) return false
  const dated = [a, b].filter((m) => m.starts && m.ends)
  if (!dated.length) return true
  // ISO dates sort as text.
  const starts = dated.map((m) => m.starts!).sort()
  const ends = dated.map((m) => m.ends!).sort()
  return validDates({ day: a.day, starts: starts.at(-1)!, ends: ends[0] })
}

/** The meetings of an option, those with their exact dates apart, and whether a class has no known times. */
function timesOf(option: string[], sections: Map<string, Section>) {
  const classes = option.flatMap((number) => sections.get(number) ?? [])
  return {
    meetings: classes.flatMap((s) => s.meetings),
    dated: classes.flatMap((s) => (s.detailDates === 'unread' ? [] : s.meetings)),
    unknown: classes.some((s) => s.timing === 'unknown'),
  }
}

const clash = (one: Meeting[], other: Meeting[]) => one.some((a) => other.some((b) => overlap(a, b)))

const allTimes = ({ course }: Capture) => {
  const sections = new Map(course.sections.map((s) => [s.classNumber, s]))
  return course.options.map((option) => timesOf(option, sections))
}

/**
 * How each option of a listing fits the saved options of the other courses. Null without another
 * course, and for an option without known times that overlaps none of the times it has.
 */
export function fitsOf(capture: Capture, others: Capture[]): (Fit | null)[] {
  const saved = others.map((other) => ({ code: other.course.code, options: allTimes(other) }))
  return allTimes(capture).map((option) => {
    const fit: Fit = { overlaps: [], some: [], may: [], unsure: false }
    for (const { code, options } of saved) {
      const against = options.filter(({ dated }) => clash(dated, option.dated)).length
      if (against === options.length) fit.overlaps.push(code)
      else if (against) fit.some.push(code)
      else if (options.some(({ meetings }) => clash(meetings, option.meetings))) fit.may.push(code)
      else if (options.some(({ unknown }) => unknown)) fit.unsure = true
    }
    const clear = !fit.overlaps.length && !fit.some.length && !fit.may.length
    return !saved.length || (option.unknown && clear) ? null : fit
  })
}

const listed = (codes: string[]) =>
  codes.length < 3 ? codes.join(' and ') : `${codes.slice(0, -1).join(', ')} and ${codes.at(-1)}`

/** The most characters that surely fit on the two lines of a grid cell. */
const cellLength = 56

/** Why an option was not saved or removed, in the place of its fit. */
export const failureText = (error: string, removing: boolean) =>
  error.length <= cellLength
    ? error
    : `Not ${removing ? 'removed' : 'saved'}. Reload this page and try again.`

/**
 * A fit in a few words for a grid cell, and all of it for a tooltip. It is a `clash` when every saved
 * option of a course overlaps.
 */
export function fitText(fit: Fit | null | undefined) {
  if (!fit) return { text: '', whole: '', clash: false }
  const { overlaps, some, may, unsure } = fit
  const clash = overlaps.length > 0
  const parts = [
    ...(clash ? ['Overlaps ' + listed(overlaps)] : []),
    ...(some.length ? [`Overlaps some ${listed(some)} options`] : []),
    ...(may.length ? ['May overlap ' + listed(may)] : []),
  ]
  const fits = unsure ? 'Fits saved classes with set times' : 'Fits your saved courses'
  const whole = parts.join('. ') || fits
  if (whole.length <= cellLength) return { text: whole, whole, clash }
  const [first, ...rest] = overlaps
  const text = !clash
    ? some.length > 1
      ? `Overlaps some options of ${some.length} courses`
      : some.length
        ? `Overlaps some ${some[0]} options`
        : `May overlap ${may.length} courses`
    : rest.length
      ? `Overlaps ${first} and ${rest.length} more`
      : 'Overlaps ' + first
  return { text, whole, clash }
}
