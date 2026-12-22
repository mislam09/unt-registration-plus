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
type Dates = Pick<Section, 'starts' | 'ends'>
type Span = Pick<Term, 'starts' | 'ends'>
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const shortDate = (iso: string) => months[+iso.slice(5, 7) - 1] + ' ' + +iso.slice(8, 10)
/** Dates of its own, such as "Jan 11 – Mar 5", "Jan 30 – 31" or "Feb 26", or '' for the whole term. */
export function partialDates({ starts, ends }: Dates, term: Span) {
  if (!starts || !ends || (starts === term.starts && ends === term.ends)) return ''
  if (starts === ends) return shortDate(starts)
  const month = starts.slice(0, 7) === ends.slice(0, 7)
  return shortDate(starts) + ' – ' + (month ? +ends.slice(8, 10) : shortDate(ends))
}
const numericDate = (iso: string) => +iso.slice(5, 7) + '/' + +iso.slice(8, 10)
/** The same dates in numbers, such as "1/11–3/5", for where those in words do not fit. */
export function numericDates(m: Dates, term: Span) {
  if (!partialDates(m, term)) return ''
  return [...new Set([m.starts!, m.ends!])].map(numericDate).join('–')
}
/** What stands for the dates of a section until its class detail on myUNT was open. */
export const unreadDates = 'Dates in class details'
/** The distinct dates of these meetings of a section in order, in words or in the numbers of `form`. */
export function heldDates(
  s: Pick<Section, 'detailDates'>,
  meetings: Dates[],
  term: Span,
  form: typeof partialDates = partialDates,
) {
  if (s.detailDates === 'unread') return unreadDates
  // Meetings are sorted by weekday first, which would list every Friday before the first Saturday.
  const key = (m: Dates) => [m.starts, m.ends].join()
  const byDate = [...meetings].sort((a, b) => key(a).localeCompare(key(b)))
  return [...new Set(byDate.map((m) => form(m, term)).filter(Boolean))].join(', ')
}
/** The dates of a section that is held for part of the term, with or without set times. */
export const sectionDates = (s: Section, term: Span) =>
  heldDates(s, s.meetings.length ? s.meetings : [s], term)
/**
 * Whether a class of a catalog is over before the term starts or begins after it ends, such as one of
 * the winter session. The service plans it only when it is pinned or its course has no others.
 */
export const outsideTerm = ({ starts, ends }: Dates, term: Pick<Term, 'kind' | 'starts' | 'ends'>) =>
  term.kind !== 'public' && !!starts && !!ends && (ends < term.starts || starts > term.ends)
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
/** A block of the week, with the meetings of a section that are held there on different dates. */
export type Event = Block & { choice?: Choice; meetings?: Meeting[] }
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
/** The sections whose dates are only in their class details on myUNT. */
export const undatedSections = (items: Choice[]) =>
  items.filter(({ section }) => section.detailDates === 'unread')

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

const dayLength = 86400000

/** A meeting with its one date in place of a range that holds its weekday once, such as a weekend. */
function onItsDay(m: Meeting): Meeting {
  if (!m.starts || !m.ends) return m
  const first = Date.parse(m.starts)
  const time = first + ((m.day - new Date(first).getUTCDay() + 7) % 7) * dayLength
  if (time + 7 * dayLength <= Date.parse(m.ends)) return m
  const date = new Date(time).toISOString().slice(0, 10)
  return { ...m, starts: date, ends: date }
}

/** The events of a section, one for all its meetings at one time and place. */
function eventsOf(choice: Choice): Event[] {
  const events = new Map<string, Event & { meetings: Meeting[] }>()
  const { section } = choice
  for (const meeting of section.meetings) {
    const { day, start, end, room, campus } = meeting
    const key = JSON.stringify([day, start, end, room, campus])
    const event = events.get(key) ?? { day, start, end, choice, meetings: [] }
    event.meetings.push(onItsDay(meeting))
    events.set(key, event)
  }
  return [...events.values()]
}

export function layout(choices: Choice[], blocked: Block[]) {
  const events: Event[] = [...blocked, ...choices.flatMap(eventsOf)]
  const start = 60 * Math.floor(Math.min(480, ...events.map((e) => e.start)) / 60)
  const end = 60 * Math.ceil(Math.max(1080, ...events.map((e) => e.end)) / 60)
  const columns = days.slice(0, Math.max(5, ...events.map((e) => e.day))).map((label, i) => ({
    label,
    events: place(events.filter((e) => e.day === i + 1)),
  }))
  return { start, end, columns }
}
