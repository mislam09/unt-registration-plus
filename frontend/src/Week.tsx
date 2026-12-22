import { ArrowDown, CalendarDays, CalendarRange, CircleAlert, Clock3, MapPin } from 'lucide-react'
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  clock,
  days,
  heldDates,
  layout,
  numericDates,
  partialDates,
  range,
  sectionDates,
  unreadDates,
} from './calendar'
import type { Choice, Positioned } from './calendar'
import type { Block, Course, Meeting, Section, Term } from '../../shared/model'
import { gpaText, shortNames } from '../../shared/instructors'
import { unverifiedCampus } from '../../shared/public'
import { listed } from './grades'
import { taughtBy } from './records'
import type { AverageOf } from './records'

const withoutTimes = {
  async: 'No set times',
  arranged: 'No set times',
  unknown: 'Time to be announced',
  scheduled: 'Time to be announced',
}

/** The days, times and dates of a section, with the days that share the others in one part. */
export function times(s: Section, term: Term) {
  if (!s.meetings.length)
    return [withoutTimes[s.timing], sectionDates(s, term)].filter(Boolean).join(' · ')
  // First the dates of each day and time, then the days of each time and dates.
  const held = new Map<string, Meeting[]>()
  for (const m of s.meetings) {
    const key = [m.day, m.start, m.end].join()
    held.set(key, [...(held.get(key) ?? []), m])
  }
  const patterns = new Map<string, string[]>()
  for (const meetings of held.values()) {
    const [m] = meetings
    const time = [range(m), heldDates(s, meetings, term)].filter(Boolean).join(' · ')
    patterns.set(time, [...(patterns.get(time) ?? []), days[m.day - 1].slice(0, 3)])
  }
  return [...patterns].map(([time, names]) => names.join(' / ') + ' · ' + time).join(' • ')
}

/** The instruction mode, or '' when the listing did not confirm it. */
export function knownMode(s: Section) {
  return s.mode === 'Unconfirmed' ? '' : s.mode
}

/** The campus of a meeting when it is a known one other than Denton, or ''. */
const awayCampus = ({ campus }: Meeting) =>
  !campus || campus === 'Denton' || campus === unverifiedCampus ? '' : campus

/** The days, times and dates of a section, then its campuses when they are known ones other than Denton. */
export const timesAndCampus = (s: Section, term: Term) =>
  [times(s, term), ...new Set(s.meetings.map(awayCampus))].filter(Boolean).join(' · ')

/** The same text with each date and range of dates whole, so that no line ends within "Jan 11 – Mar 5". */
export const wholeDates = (text: string) =>
  text.split(/([A-Z][a-z]{2} \d+(?: – (?:[A-Z][a-z]{2} )?\d+)?)/).map((part, i) =>
    i % 2 ? (
      <span className="date" key={i}>
        {part}
      </span>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  )

/** Rooms and campuses, or for sections without one, the instruction mode or a placeholder. */
export function locations(s: Section) {
  const campusOf = ({ campus }: Meeting) => (campus === unverifiedCampus ? 'Campus unknown' : campus)
  const places = [
    ...new Set(s.meetings.map((m) => [m.room, campusOf(m)].filter(Boolean).join(' · ')).filter(Boolean)),
  ].join(', ')
  if (places) return places
  const mode = knownMode(s)
  if (s.timing === 'async' || /online|internet|web|remote/i.test(mode))
    return mode || 'Instruction mode unknown'
  return (
    (mode ? mode + ' · ' : '') + (s.timing === 'arranged' ? 'No set room' : 'Location to be announced')
  )
}

/** Seat status for sections a student could not simply enroll in. Text, not just color. */
export function StatusFlag({ section }: { section: Section }) {
  if (section.status !== 'Closed' && section.status !== 'Waitlist') return null
  return (
    <span className={'flag ' + section.status.toLowerCase()}>
      <CircleAlert aria-hidden />
      <span>{section.status}</span>
    </span>
  )
}

/** The student's own day, as the dates of a class are written. */
function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
}

/**
 * Whether a section with dates of its own began before today. One that is held from the first day of the
 * term to the last never does, also when some of its meetings are not.
 */
export function alreadyStarted(s: Section, term: Term) {
  const dates = sectionDates(s, term)
  if (!dates || dates === unreadDates) return false
  const held = s.meetings.length ? s.meetings : [s]
  const first = held.map((m) => m.starts ?? term.starts).toSorted()[0]
  const last = held
    .map((m) => m.ends ?? term.ends)
    .toSorted()
    .at(-1)!
  return first < today() && !(first === term.starts && last >= term.ends)
}

/** Marks a class that a student can be too late to join, such as one of the winter session. */
export function StartedFlag({ section, term }: { section: Section; term: Term }) {
  if (!alreadyStarted(section, term)) return null
  return (
    <span className="flag started">
      <CircleAlert aria-hidden />
      Already started
    </span>
  )
}

/** Where to find the dates of these sections, which only their class details on myUNT show. */
export function OwnDates({ items }: { items: Choice[] }) {
  if (!items.length) return null
  const several = items.length > 1
  return (
    <p className="muted">
      {listed(items.map(({ course, section }) => `${course.code} section ${section.number}`))}{' '}
      {several ? 'meet' : 'meets'} only on certain dates. To add them, open{' '}
      {several ? 'each class' : 'the class'} in myUNT and select <b>Meeting Information</b>.
    </p>
  )
}

export function seatSummary({ status, seats, capacity }: Section) {
  if (seats == null) return status
  const left = capacity == null ? seats : seats + ' of ' + capacity
  return status + ' · ' + left + (left === 1 ? ' seat left' : ' seats left')
}

export function Agenda({
  items,
  term,
  average,
  open,
}: {
  items: Choice[]
  term: Term
  average: AverageOf
  open: (course: Course, classNumber: string) => void
}) {
  return (
    <div className="agenda">
      {items.map(({ course: c, section: s, color }) => (
        <button
          key={s.classNumber}
          className={'agenda-row c' + color}
          onClick={() => open(c, s.classNumber)}
        >
          <span>
            <strong>
              {c.code} <StatusFlag section={s} />
            </strong>
            <small>
              {s.component} {s.number} · #{s.classNumber}
            </small>
          </span>
          <span>
            <strong>
              {wholeDates(times(s, term))} <StartedFlag section={s} term={term} />
            </strong>
            <small>{locations(s)}</small>
          </span>
          <span>{taughtBy(c.code, [s], average)}</span>
        </button>
      ))}
    </div>
  )
}

const hidden = (text: string) => <span className="visually-hidden">{text}</span>

const flaggedStatus = (s: Section) => s.status === 'Closed' || s.status === 'Waitlist'

/*
 * Meetings at one time in different parts of the term share a day in side-by-side lanes, where
 * each leads with its course code, dates and seat status. A narrow lane wraps the code and the
 * dates, a wide one gives each a single line, and a lane too short for its dates in words shows
 * them in numbers on one line, such as 1/11–3/5, where they fit its width. Week measures each lane
 * in the compact style of narrow lanes at four steps: narrowest with the dates in words, narrowest
 * with them in numbers, the code on one line, and every part on one line in words. Each step has
 * a width and the hour height that shows the code, dates and status. The room a week has spare
 * goes first to the days whose lanes would otherwise make the hours taller than the room allows,
 * then to the days that need it most, up to single lines in words. A week that scrolls sideways
 * anyway takes the few pixels that show the dates in numbers. The hours grow as far as the lanes
 * as drawn need. Until measured, the widths follow the compact styles and the hours their lines.
 */
const lanes = { narrow: 62, single: 88, hour: 50, axis: 70 }
/** Lanes this long show their code, dates and status. Shorter ones show at least the code. */
const fullLane = 50
/** A lane's width and the hour height it needs at each step, from the narrowest to single lines. */
type LaneFit = { widths: number[]; hours: number[] }
const steps = [0, 1, 2, 3]
/** The height of a lane that shows the given heights of its parts, one above the other. */
const stack = (parts: number[], gap: number, padding: number) =>
  parts.reduce((a, b) => a + b, 0) + (parts.filter(Boolean).length - 1) * gap + padding
/** The hour height at which a meeting this long shows those parts. */
const hourFor = (minutes: number, parts: number[], gap: number, padding: number) =>
  Math.ceil((stack(parts, gap, padding) * 60) / minutes)
function estimate(e: Positioned, term: Term): LaneFit {
  const widths = [lanes.narrow, lanes.narrow, lanes.single, lanes.single]
  // A busy time beside a section shows only a label, which fits any hour.
  if (!e.choice) return { widths, hours: [0, 0, 0, 0] }
  const minutes = e.end - e.start
  // The compact style's lines: 14 pixels for the code, 12 for the dates and the status.
  const dates = minutes >= fullLane && eventDates(e, term) ? 12 : 0
  const flag = minutes >= fullLane && flaggedStatus(e.choice.section) ? 12 : 0
  const hour = (code: number, lines: number) => hourFor(minutes, [code, dates * lines, flag], 1, 9)
  return { widths, hours: [hour(28, 2), hour(28, 1), hour(14, 1), hour(14, 1)] }
}
/** The dates of an event that is not held all term, in words or in the numbers of `form`. */
const eventDates = (e: Positioned, term: Term, form = partialDates) =>
  e.choice && e.meetings ? heldDates(e.choice.section, e.meetings, term, form) : ''
/** Tells an event of a day from the others, also from one at its time in other weeks. */
const eventKey = (e: Positioned) =>
  [e.choice?.section.classNumber, e.start, e.end, e.meetings?.[0].starts].join('-')
const laneKey = (e: Positioned, day: string) => day + ' ' + eventKey(e)

/**
 * Minimum day widths: 113 pixels or what the day's other events need to show their course codes
 * whole, and the narrowest lanes, at least 62 pixels each. Then, as far as `space` allows without
 * scrolling sideways, the steps that keep the hours as short as the room allows, and single lines
 * in words for the days that need room most. Days that hold the same lanes, such as a pair
 * meeting on Tuesday and Thursday, take the same width, so their lanes look alike.
 */
function dayWidths(
  columns: { label: string; events: Positioned[] }[],
  term: Term,
  fit: { lanes: Record<string, LaneFit>; codes: Record<string, number> },
  space = Infinity,
) {
  const alike = new Map<string, { days: number[]; widths: number[]; hours: number[] }>()
  columns.forEach(({ label, events }, i) => {
    const shared = events.filter((e) => e.columns > 1)
    const sizes = shared.map((e) => ({ e, size: fit.lanes[laneKey(e, label)] ?? estimate(e, term) }))
    const least = Math.max(113, fit.codes[label] ?? 0)
    // Each day's left border takes a pixel from its lanes.
    const widths = steps.map((step) =>
      Math.max(
        least,
        ...sizes.map(({ e, size }) => e.columns * Math.max(lanes.narrow, size.widths[step]) + 1),
      ),
    )
    const hours = steps.map((step) => Math.max(0, ...sizes.map(({ size }) => size.hours[step])))
    const key =
      shared
        .map((e) => [e.choice?.section.classNumber, e.start, e.end, e.lane, e.columns].join(' '))
        .join() || String(i)
    const group = alike.get(key)
    if (!group) return alike.set(key, { days: [i], widths, hours })
    group.days.push(i)
    group.widths = group.widths.map((w, j) => Math.max(w, widths[j]))
    group.hours = group.hours.map((h, j) => Math.max(h, hours[j]))
  })
  const groups = [...alike.values()]
  const widths: number[] = []
  for (const { days, widths: least } of groups) for (const i of days) widths[i] = least[0]
  const crowded = groups
    .filter(({ hours }) => hours[0] > lanes.hour)
    .sort((a, b) => b.hours[0] - a.hours[0])
  // The extra width a day's lanes take at the first step that keeps them within an hour height.
  const extra = ({ days, widths, hours }: (typeof groups)[number], hour: number) => {
    const step = hours.findIndex((h) => h <= hour)
    return step < 0 ? Infinity : days.length * (widths[step] - widths[0])
  }
  const cost = (hour: number) => crowded.reduce((sum, group) => sum + extra(group, hour), 0)
  const narrowest = widths.reduce((a, b) => a + b, lanes.axis)
  const numbers = cost(Math.max(lanes.hour, ...crowded.map(({ hours }) => hours[1])))
  let spare = Math.max(0, space - narrowest, narrowest > space ? numbers : 0)
  // Until the week is measured its room has no end. A height that a lane never reaches has no cost that
  // could fit even then.
  const hour =
    [lanes.hour, ...crowded.flatMap(({ hours }) => hours)]
      .sort((a, b) => a - b)
      .find((h) => cost(h) <= Math.min(spare, Number.MAX_VALUE)) ?? Infinity
  const widen = ({ days }: (typeof groups)[number], width: number) => {
    const more = Math.max(0, Math.min(spare / days.length, width - widths[days[0]]))
    for (const i of days) widths[i] += more
    spare -= more * days.length
  }
  for (const group of crowded) widen(group, group.widths[0] + extra(group, hour) / group.days.length)
  for (const group of crowded) widen(group, group.widths[3])
  return widths
}

/**
 * Marks the sides of the scrolling area beyond which days are out of view, for a fade that shows
 * the week scrolls where scrollbars are hidden until used. The fade leaves any scrollbar clear.
 */
function edges(area: HTMLElement) {
  const frame = area.parentElement!
  const right = area.scrollWidth - area.clientWidth - area.scrollLeft
  frame.dataset.more = [area.scrollLeft > 1 && 'left', right > 1 && 'right'].filter(Boolean).join(' ')
  frame.style.setProperty('--bar-x', area.offsetWidth - area.clientWidth + 'px')
  frame.style.setProperty('--bar-y', area.offsetHeight - area.clientHeight + 'px')
}

/** The classes whose course code is below the visible part of the week, the earliest first. */
function eventsBelow(area: HTMLElement) {
  const end = area.getBoundingClientRect().bottom - (area.offsetHeight - area.clientHeight)
  return [...area.querySelectorAll<HTMLElement>('button.event')]
    .filter((event) => event.querySelector('strong > span')!.getBoundingClientRect().bottom > end)
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
}

/** "Later: MATH 1710, ART 1300 + 1" for the courses of these classes, or '' without any. */
function laterText(events: HTMLElement[]) {
  const codes = [...new Set(events.map((event) => event.dataset.code!))]
  const others = codes.length - 2
  if (!codes.length) return ''
  return 'Later: ' + codes.slice(0, 2).join(', ') + (others > 0 ? ' + ' + others : '')
}

/**
 * Scrolls a focused event sideways as far as the scroll padding asks, clear of the sticky time
 * axis and the fades. Focus scrolls an event only into the area, which leaves one under the axis
 * where it is. Where days snap into place, as on phones, a position between days would snap back,
 * so the event's day is brought beside the axis instead. Vertical scrolling is left to the browser.
 * Only focus shown with a ring, as from the keyboard, is followed: a click or tap focuses its event
 * when pressed, and moving the week then would end the press over something else, so the event's
 * details would not open.
 */
function reveal(area: HTMLElement, event: HTMLElement) {
  const style = getComputedStyle(area)
  const view = area.getBoundingClientRect()
  const own = event.getBoundingClientRect()
  const start = view.left + area.clientLeft + (parseFloat(style.scrollPaddingLeft) || 0)
  const end =
    view.left + area.clientLeft + area.clientWidth - (parseFloat(style.scrollPaddingRight) || 0)
  if (own.left >= start && own.right <= end) return
  if (style.scrollSnapType !== 'none')
    area.scrollLeft += event.closest('.day')!.getBoundingClientRect().left - start
  else if (own.left < start) area.scrollLeft -= start - own.left
  else area.scrollLeft += Math.min(own.right - end, own.left - start)
}

/** The space between the code and the time of a brief event, as in its style. */
const briefGap = 6

const total = (values: (string | number)[]) =>
  values.reduce<number>((sum, value) => sum + parseFloat(String(value)), 0)
/**
 * The width an event's button padding and its box's border and padding take, read from styles
 * rather than drawn sizes, so that it does not change with the rounding of the event's width.
 */
const chrome = (button: CSSStyleDeclaration, box: CSSStyleDeclaration) =>
  total([
    button.paddingLeft,
    button.paddingRight,
    box.borderLeftWidth,
    box.borderRightWidth,
    box.paddingLeft,
    box.paddingRight,
  ])

/**
 * The width each day needs to show the course code of every event outside lanes whole. Wider
 * text spacing can make that more than the 113 pixels a day takes at least.
 */
function codeWidths(area: HTMLElement) {
  const codes: Record<string, number> = {}
  for (const event of area.querySelectorAll<HTMLElement>('button.event:not(.lane)')) {
    const box = event.firstElementChild as HTMLElement
    const day = event.closest<HTMLElement>('.day')!.dataset.day!
    // The code is an inline span, whose box keeps its whole width under an ellipsis.
    const code = box.querySelector('strong > span')!.getBoundingClientRect().width
    const edges = chrome(getComputedStyle(event), getComputedStyle(box))
    // A pixel more absorbs rounding and one is the day's left border.
    codes[day] = Math.max(codes[day] ?? 0, Math.ceil(edges + code) + 2)
  }
  return codes
}

/** The lines of an event for its instructors, or what a brief event says beside its code. */
type People = 0 | 1 | 2 | 'time' | 'start' | 'nothing'
/**
 * The lines that each event outside lanes has left for its instructors, at most two. A short event
 * without one is brief: it gives them its second line, and the first has the time beside the code, or the
 * start alone, or neither where that does not fit. A longer event shows them beside its room.
 */
function peopleLines(area: HTMLElement) {
  const lines: Record<string, People> = {}
  for (const event of area.querySelectorAll<HTMLElement>('button.event[data-people]')) {
    const box = event.firstElementChild as HTMLElement
    // A brief event is measured with its lines below each other, which ends before anything is painted.
    const drawn = box.className
    box.classList.remove('brief')
    const style = getComputedStyle(box)
    const others = [...box.children].filter((part) => !part.matches('.visually-hidden, .event-people'))
    const gap = parseFloat(style.rowGap) || 0
    const used = stack(
      others.map((part) => part.getBoundingClientRect().height),
      gap,
      total([style.paddingTop, style.paddingBottom]),
    )
    // Half a pixel absorbs the rounding of heights.
    const left = box.getBoundingClientRect().height - used + 0.5
    const fitting = Math.floor(left / (parseFloat(style.lineHeight) + gap))
    const key = event.dataset.people!
    lines[key] = Math.max(0, Math.min(2, fitting)) as People
    const time = box.querySelector<HTMLElement>('.event-when.short .time')
    if (!lines[key] && left >= 0 && time) {
      const width = (part: Element) => part.getBoundingClientRect().width
      const without = (hidden: string) =>
        width(time) - total([...time.querySelectorAll(hidden)].map(width))
      const edges = [style.paddingLeft, style.paddingRight, style.borderLeftWidth]
      const room = width(box) - total(edges) - width(box.querySelector('strong')!) - briefGap
      if (without('.half') <= room) lines[key] = 'time'
      else lines[key] = without('.half, .until') <= room ? 'start' : 'nothing'
    }
    box.className = drawn
  }
  return lines
}

/**
 * Measures the lanes as drawn. Those in the compact style give their width and hour height at
 * each step, and those now wide enough for the full style keep earlier ones. Every lane gives the
 * hour height that shows its code, dates and status as drawn, the dates in numbers where those in
 * words take more lines and the numbers fit the lane's width, or only the code of a short lane.
 * The lanes whose dates in words do not fit their height show them in numbers where those fit.
 */
function measureLanes(area: HTMLElement, earlier: Record<string, LaneFit>) {
  const all = [...area.querySelectorAll<HTMLElement>('button.lane')].map((lane) => {
    const box = lane.firstElementChild as HTMLElement
    const [outer, inner] = [getComputedStyle(lane), getComputedStyle(box)]
    const part = (selector: string) => box.querySelector<HTMLElement>(selector)
    return {
      lane,
      box,
      minutes: Number(lane.dataset.minutes),
      compact: inner.getPropertyValue('--compact') === '1',
      chrome: chrome(outer, inner),
      // The padding of the button and the box, and a pixel more for the rounding of positions.
      padding: total([outer.paddingTop, outer.paddingBottom, inner.paddingTop, inner.paddingBottom]) + 1,
      gap: parseFloat(inner.rowGap) || 0,
      // The code, the dates in words and in numbers, and the status.
      parts: [part('strong > span'), part('.event-dates'), part('.date-badge'), part(':scope > .flag')],
    }
  })
  // Both forms of the dates are shown for the measurement, which ends before anything is painted.
  const shown = all.map(({ box }) => box.dataset.dates)
  for (const { box } of all) box.dataset.dates = 'both'
  const sizes = (parts: (HTMLElement | null)[]) =>
    parts.map((part) => part?.getBoundingClientRect() ?? { width: 0, height: 0 })
  const compact = all.filter((lane) => lane.compact)
  // Intrinsic sizes are read with each part's width set for a moment.
  const intrinsic = (size: string) => {
    for (const { parts } of compact)
      for (const part of parts) {
        part?.style.setProperty('width', size)
        part?.style.setProperty('max-width', 'none')
      }
    return compact.map(({ parts }) => sizes(parts))
  }
  const [narrowest, single] = [intrinsic('min-content'), intrinsic('max-content')]
  for (const { parts } of compact)
    for (const part of parts) {
      part?.style.removeProperty('width')
      part?.style.removeProperty('max-width')
    }
  const drawn = all.map(({ parts }) => ({
    sizes: sizes(parts),
    // Numbers wider than the lane would be cut off by its edge.
    numbers: !!parts[2] && parts[2].scrollWidth <= parts[2].clientWidth + 1,
  }))
  all.forEach(({ box }, i) => {
    if (shown[i]) box.dataset.dates = shown[i]
    else delete box.dataset.dates
  })
  const fits: Record<string, LaneFit> = { ...earlier }
  compact.forEach(({ lane, minutes, chrome, gap, padding }, i) => {
    const [code, words, numbers, flag] = narrowest[i]
    const [codeLine, wordsLine] = single[i]
    // A pixel more absorbs the rounding of lane widths.
    const width = (...parts: number[]) => Math.ceil(chrome + Math.max(...parts)) + 1
    const hour = (...parts: number[]) =>
      hourFor(minutes, minutes < fullLane ? [parts[0]] : [...parts, flag.height], gap, padding)
    const widths = [
      width(code.width, words.width, flag.width),
      width(code.width, words.width, numbers.width, flag.width),
      width(codeLine.width, Math.min(numbers.width, wordsLine.width), flag.width),
      width(codeLine.width, wordsLine.width, flag.width),
    ]
    fits[lane.dataset.lane!] = {
      widths: widths.map((_, step) => Math.max(...widths.slice(0, step + 1))),
      hours: [
        hour(code.height, words.height),
        hour(code.height, Math.min(words.height, numbers.height)),
        hour(codeLine.height, Math.min(wordsLine.height, numbers.height)),
        hour(codeLine.height, wordsLine.height),
      ],
    }
  })
  let hour = lanes.hour
  const numbers: string[] = []
  all.forEach(({ lane, minutes, gap, padding }, i) => {
    const [code, words, badge, flag] = drawn[i].sizes.map((size) => size.height)
    const dates = drawn[i].numbers ? Math.min(words, badge) : words
    hour = Math.max(
      hour,
      hourFor(minutes, minutes < fullLane ? [code] : [code, dates, flag], gap, padding),
    )
    // Dates in words that do not fit the lane as drawn give way to those in numbers.
    if (
      drawn[i].numbers &&
      stack([code, words, flag], gap, padding) > lane.getBoundingClientRect().height
    )
      numbers.push(lane.dataset.lane!)
  })
  return { lanes: fits, hour, numbers }
}

/**
 * The parts of a name around its short form, such as "Theo J ", "Halloway" and " Jr". People of one
 * last name have a short form with an initial, which stands for the whole name.
 */
export function nameParts(name: string, short: string) {
  const at = name.lastIndexOf(short)
  return at < 0 ? ['', short, ''] : [name.slice(0, at), short, name.slice(at + short.length)]
}

/** "Shrestha 2.50 GPA, Reed" for the instructors of a section, or '' while nobody is named. */
function lastNames(course: Course, { instructors }: Section, average: AverageOf) {
  const names = instructors.map(({ name }) => name)
  return shortNames(names)
    .map((short, i) => {
      const gpa = average(course.code, names[i])
      return gpa == null ? short : short + ' ' + gpaText(gpa) + ' GPA'
    })
    .join(', ')
}

/**
 * One meeting in the week grid. Its accessible name comes from its content, which keeps every
 * detail as visually hidden text when the event is too short to show it. Every visible word is
 * part of the name, which starts with the course label shown and equals the tooltip. A lane that
 * shows its dates in numbers keeps those in words as visually hidden text for the name. `lines` is the
 * measured room for its instructors. The name has all of them, while given names, then what follows a
 * last name, give way to last names and averages on screen, as does the "GPA" after them. Those beside the room leave whole where the
 * column is too narrow.
 */
function Event({
  event: e,
  choice: { course, section: s, color },
  day,
  term,
  numbers,
  lines,
  average,
  style,
  open,
}: {
  event: Positioned
  choice: Choice
  day: string
  term: Term
  numbers: boolean
  lines?: People
  average: AverageOf
  style: CSSProperties
  open: (c: Course, classNumber: string) => void
}) {
  const length = e.end - e.start
  const when = eventDates(e, term)
  const [held] = e.meetings ?? []
  const away = held && awayCampus(held)
  const place = [held?.room, away].filter(Boolean).join(' · ') || knownMode(s)
  const flagged = flaggedStatus(s)
  // Part-of-term dates take their own line when they do not fit beside the time.
  const extra = when ? 25 : 0
  // From 45 minutes the time has a line, as a single line below 70 and free to wrap once
  // every other line fits.
  const short = length < 70 && !when && !flagged && s.instructors.length > 0
  const layout = short
    ? ' single short'
    : length < 70
      ? ' single'
      : length >= 125 + extra
        ? ' wraps'
        : ''
  // A lane shows every line that fits its height, so there a time may wrap only after its dash
  // and dates only beside theirs, which thin spaces keep narrow.
  const lane = e.columns > 1
  // Until the room is measured, the length of the event stands for it.
  const brief = typeof lines === 'string'
  const people = lane || brief ? 1 : (lines ?? (length >= 100 + extra ? 1 : 0))
  const arrangement = !s.instructors.length
    ? ' unnamed'
    : people > 1
      ? ' two'
      : s.instructors.length > 1 && !lane
        ? ' several'
        : ''
  const taught = taughtBy(course.code, [s], average)
  const lastNames = shortNames(s.instructors.map((i) => i.name))
  const beside = !people && (
    <span className="event-beside" aria-hidden="true">
      {s.instructors.map(({ id, name }, i) => {
        const gpa = average(course.code, name)
        return (
          <span key={id}>
            · {lastNames[i]}
            {gpa != null && <b> {gpaText(gpa)}</b>}
          </span>
        )
      })}
    </span>
  )
  const abbreviation = ['Lecture', 'Section'].includes(s.component)
    ? ''
    : s.component === 'Recitation'
      ? 'Rec'
      : s.component
  const detail = [
    course.code + (abbreviation && ' ' + abbreviation),
    s.component + ' ' + s.number,
    day,
    range(e),
    when,
    place,
    taught,
    flagged ? s.status : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const part = (shown: boolean, className: string, content: ReactNode) => (
    <>
      {hidden(' · ')}
      <span className={shown ? className : 'visually-hidden'}>{content}</span>
    </>
  )
  return (
    <button
      className={'event c' + color + (lane ? ' lane' : '')}
      style={style}
      title={detail}
      data-code={course.code}
      data-minutes={lane ? length : undefined}
      data-lane={lane ? laneKey(e, day) : undefined}
      data-people={lane ? undefined : laneKey(e, day)}
      onClick={() => open(course, s.classNumber)}
    >
      <span
        className={
          'event-box ' + s.status.toLowerCase() + (lane ? ' lane' : brief ? ' brief ' + lines : '')
        }
        data-dates={lane && numbers ? 'numbers' : undefined}
      >
        <strong>
          <span>{course.code}</span>
          {abbreviation && <small> {abbreviation}</small>}
        </strong>
        {hidden(' · ' + s.component + ' ' + s.number + ' · ' + day)}
        {part(
          lane || length >= 45,
          'event-when' + layout,
          <>
            {/* Wrapped times break after the dash, never inside "10:40 AM". */}
            <span>
              {short ? (
                <span className="time">
                  {range(e)
                    .split(/( [AP]M|–[\d:]+)/)
                    .map((text, i) =>
                      i % 2 ? (
                        <span key={i} className={text[0] === ' ' ? 'half' : 'until'}>
                          {text}
                        </span>
                      ) : (
                        text
                      ),
                    )}
                </span>
              ) : layout === ' wraps' || lane ? (
                range(e).replaceAll(' ', '\u00a0')
              ) : (
                range(e)
              )}
            </span>
            {when && (
              <>
                {hidden(' · ')}
                <span className="event-dates">
                  <CalendarRange />
                  <span>
                    {lane
                      ? when.replaceAll(' – ', '\u2009–\u2009').replace(/ (?=\d)/g, '\u00a0')
                      : when.split(/([A-Z][a-z]+ \d+)/).map((text, i) =>
                          i % 2 ? (
                            <span className="date" key={i}>
                              {text}
                            </span>
                          ) : (
                            text
                          ),
                        )}
                  </span>
                </span>
                {lane && (
                  <span className="date-badge" aria-hidden="true">
                    <CalendarRange />
                    <span>{eventDates(e, term, numericDates)}</span>
                  </span>
                )}
              </>
            )}
          </>,
        )}
        {place &&
          part(
            lane || length >= 70 + extra,
            'event-room',
            <>
              <MapPin />
              {/* A long event wraps this before the campus, never inside "Discovery Park". */}
              <span>
                {away ? [held.room, away.replaceAll(' ', '\u00a0')].filter(Boolean).join(' · ') : place}
              </span>
              {beside}
            </>,
          )}
        {hidden(' · ' + taught)}
        {people > 0 && (
          <span className={'event-people' + arrangement} aria-hidden="true">
            {s.instructors.length
              ? s.instructors.map(({ id, name }, i) => {
                  const gpa = average(course.code, name)
                  const [given, last, rest] = nameParts(name, lastNames[i])
                  return (
                    <span key={id}>
                      {given && <span className="given">{given}</span>}
                      <span>
                        <span>{last}</span>
                        {rest && <span className="rest">{rest}</span>}
                        {gpa != null && (
                          <b>
                            {' ' + gpaText(gpa)}
                            <span className="unit"> GPA</span>
                          </b>
                        )}
                        {i < s.instructors.length - 1 && <span className="comma">, </span>}
                      </span>
                    </span>
                  )
                })
              : taught}
          </span>
        )}
        {flagged && (
          <>
            {hidden(' · ')}
            <StatusFlag section={s} />
          </>
        )}
      </span>
    </button>
  )
}

export function Week({
  items,
  term,
  blocked,
  average,
  open,
}: {
  items: Choice[]
  term: Term
  blocked: Block[]
  average: AverageOf
  open: (c: Course, classNumber: string) => void
}) {
  const { start, end, columns } = layout(items, blocked)
  const scroll = useRef<HTMLDivElement>(null)
  // The width of the scrolling area, the hour height its lanes need, the widths that show course
  // codes whole and the lines each event has for its instructors, measured after every render and
  // whenever a size changes.
  const [space, setSpace] = useState<number>()
  const [fit, setFit] = useState({
    lanes: {} as Record<string, LaneFit>,
    hour: lanes.hour,
    numbers: [] as string[],
    codes: {} as Record<string, number>,
    people: {} as Record<string, People>,
  })
  // What the button at the bottom of the week says of classes out of view.
  const [later, setLater] = useState('')
  const measure = useEffectEvent(() => {
    const area = scroll.current
    if (!area) return
    setSpace(area.clientWidth)
    const next = {
      ...measureLanes(area, fit.lanes),
      codes: codeWidths(area),
      people: peopleLines(area),
    }
    if (JSON.stringify(next) !== JSON.stringify(fit)) setFit(next)
    edges(area)
    const head = area.querySelector('.week-head')!.getBoundingClientRect().height
    area.style.setProperty('--head', head + 'px')
    setLater(laterText(eventsBelow(area)))
  })
  function showLater() {
    const [first] = eventsBelow(scroll.current!)
    first?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    first?.focus({ preventScroll: true })
  }
  const [resized] = useState(() => new ResizeObserver(() => measure()))
  useEffect(() => () => resized.disconnect(), [resized])
  useLayoutEffect(() => {
    measure()
    // Fonts and text spacing change the lines of each event and the day headings without a render.
    resized.disconnect()
    resized.observe(scroll.current!)
    for (const part of scroll.current!.querySelectorAll('.week-head, button.event .event-box > *'))
      resized.observe(part)
  })
  const widths = dayWidths(columns, term, fit, space)
  const hours = Array.from({ length: (end - start) / 60 }, (_, i) => start + i * 60)
  const untimed = items.filter((c) => !c.section.meetings.length)
  const percent = (minutes: number) => (100 * minutes) / (end - start) + '%'
  return (
    <>
      <div className="calendar-frame">
        <div
          className="calendar-scroll"
          tabIndex={0}
          role="region"
          aria-label="Weekly schedule"
          ref={scroll}
          onScroll={(e) => {
            edges(e.currentTarget)
            setLater(laterText(eventsBelow(e.currentTarget)))
          }}
          onFocus={(e) => {
            if (e.target.matches('button.event:focus-visible')) reveal(e.currentTarget, e.target)
          }}
        >
          <div className="week" style={{ minWidth: widths.reduce((a, b) => a + b, lanes.axis) }}>
            <div className="week-head">
              <span>
                <Clock3 aria-label="Central Time" />
              </span>
              {columns.map((c, i) => (
                <span key={c.label} style={{ minWidth: widths[i] }}>
                  {c.label}
                </span>
              ))}
            </div>
            <div className="week-body" style={{ minHeight: hours.length * fit.hour }}>
              <div className="axis">
                {hours.map((h) => (
                  <span key={h} style={{ top: percent(h - start) }}>
                    {clock(h, true)}
                  </span>
                ))}
              </div>
              {columns.map(({ label, events }, i) => (
                <div key={label} className="day" data-day={label} style={{ minWidth: widths[i] }}>
                  {hours.map((h) => (
                    <div
                      className="grid-hour"
                      key={h}
                      style={{ top: percent(h - start), height: percent(60) }}
                    />
                  ))}
                  {events.map((e, i) => {
                    const position = {
                      top: percent(e.start - start),
                      height: percent(e.end - e.start),
                      left: (100 * e.lane) / e.columns + '%',
                      width: 100 / e.columns + '%',
                    }
                    if (!e.choice) {
                      // Screen readers hear when it is, not just that the student is busy.
                      const busy = 'Busy · ' + label + ' · ' + range(e)
                      return (
                        <div key={'busy-' + i} className="event busy" style={position} title={busy}>
                          <span className="busy-label" aria-hidden="true">
                            Busy
                          </span>
                          {hidden(busy)}
                        </div>
                      )
                    }
                    return (
                      <Event
                        // Keyed by meeting, not position, so a dialog opened from this event
                        // never returns focus to a different course's event after re-rendering.
                        key={eventKey(e)}
                        event={e}
                        choice={e.choice}
                        day={label}
                        term={term}
                        numbers={fit.numbers.includes(laneKey(e, label))}
                        lines={fit.people[laneKey(e, label)]}
                        average={average}
                        style={position}
                        open={open}
                      />
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
        {later && (
          <button className="later" onClick={showLater}>
            <ArrowDown />
            {later}
          </button>
        )}
      </div>
      {!!untimed.length && (
        <div className="async">
          <CalendarDays />
          No set times
          {untimed.map(({ course: c, section: s, color }) => (
            <button className={'c' + color} key={s.classNumber} onClick={() => open(c, s.classNumber)}>
              <span>
                {[c.code, s.number, knownMode(s), lastNames(c, s, average)].filter(Boolean).join(' · ')}
                {sectionDates(s, term) && ' · '}
                <span className="date">{sectionDates(s, term)}</span>
              </span>{' '}
              <StatusFlag section={s} />
              <StartedFlag section={s} term={term} />
            </button>
          ))}
        </div>
      )}
    </>
  )
}
