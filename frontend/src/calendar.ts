import type { Block, Course, Meeting, Plan, Section, Term } from '../../shared/model'

export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export function clock(minutes: number, short = false) {
  const hour = Math.floor(minutes / 60)
  return (
    String(hour % 12 || 12) +
    (short && minutes % 60 === 0 ? '' : ':' + String(minutes % 60).padStart(2, '0')) +
    (hour % 24 >= 12 ? ' PM' : ' AM')
  )
}
export function range(b: Pick<Block, 'start' | 'end'>) {
  return clock(b.start).replace(clock(b.end).slice(-3), '') + '–' + clock(b.end)
}
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDate = (iso: string) => months[+iso.slice(5, 7) - 1] + ' ' + +iso.slice(8, 10)
/** Dates of its own, such as "Jan 11 – Mar 5", or '' when it spans the whole term. */
export function partialDates(m: Pick<Section, 'starts' | 'ends'>, term: Pick<Term, 'starts' | 'ends'>) {
  if (!m.starts || !m.ends || (m.starts === term.starts && m.ends === term.ends)) return ''
  return shortDate(m.starts) + ' – ' + shortDate(m.ends)
}
const numericDate = (iso: string) => +iso.slice(5, 7) + '/' + +iso.slice(8, 10)
/** The same dates in numbers, such as "1/11–3/5", for where those in words do not fit. */
export function numericDates(m: Pick<Meeting, 'starts' | 'ends'>, term: Pick<Term, 'starts' | 'ends'>) {
  return partialDates(m, term) ? numericDate(m.starts!) + '–' + numericDate(m.ends!) : ''
}
/** The distinct dates of a section that is held for part of the term, with or without set times. */
export function sectionDates(s: Section, term: Pick<Term, 'starts' | 'ends'>) {
  const held = s.meetings.length ? s.meetings : [s]
  return [...new Set(held.map((m) => partialDates(m, term)).filter(Boolean))].join(', ')
}
export function duration(minutes: number) {
  const hrs = Math.floor(minutes / 60),
    mins = minutes % 60
  return [hrs ? hrs + 'h' : '', mins || !hrs ? mins + 'm' : ''].filter(Boolean).join(' ')
}
export function timeValue(mins: number) {
  return [Math.floor(mins / 60), mins % 60].map((n) => String(n).padStart(2, '0')).join(':')
}
export function toMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}
export type Choice = { course: Course; section: Section; color: number }
export type Event = Block & { choice?: Choice; meeting?: Meeting }
export type Positioned = Event & { lane: number; columns: number }
/** The sections a plan takes, each with the color its course has in the workspace. */
export function choices(courses: Course[], plan?: Plan, colors: Record<string, number> = {}): Choice[] {
  if (!plan) return []
  return courses.flatMap((course) =>
    course.sections
      .filter((s) => plan.classes[course.code]?.includes(s.classNumber))
      .map((section) => ({ course, section, color: colors[course.code] ?? 0 })),
  )
}
/** Whether a plan has meetings held for only part of the term, so its scores average the term's weeks. */
export function partTerm(items: Choice[], term: Pick<Term, 'starts' | 'ends'>) {
  return items.some(({ section }) => section.meetings.some((m) => partialDates(m, term)))
}
/** Weekdays on which any of the plan's meetings is held, in any part of the term. */
export function classDays(items: Choice[]) {
  return new Set(items.flatMap(({ section }) => section.meetings.map((m) => m.day))).size
}

export function place(events: Event[]): Positioned[] {
  const ordered = [...events].sort((a, b) => a.start - b.start || b.end - a.end)
  const placed: Positioned[] = []
  let group: Positioned[] = [],
    ends: number[] = []
  for (const event of ordered) {
    if (ends.every((t) => t <= event.start)) {
      group = []
      ends = []
    }
    const free = ends.findIndex((t) => t <= event.start)
    const lane = free < 0 ? ends.length : free
    ends[lane] = event.end
    const item = { ...event, lane, columns: ends.length }
    group.push(item)
    for (const member of group) member.columns = ends.length
    placed.push(item)
  }
  return placed
}

export function layout(choices: Choice[], blocked: Block[]) {
  const events: Event[] = [
    ...blocked,
    ...choices.flatMap((choice) =>
      choice.section.meetings.map((meeting) => ({ ...meeting, meeting, choice })),
    ),
  ]
  const start = 60 * Math.floor(Math.min(480, ...events.map((e) => e.start)) / 60)
  const end = 60 * Math.ceil(Math.max(1080, ...events.map((e) => e.end)) / 60)
  const columns = days.slice(0, Math.max(5, ...events.map((e) => e.day))).map((label, i) => ({
    label,
    events: place(events.filter((e) => e.day === i + 1)),
  }))
  return { start, end, columns }
}
