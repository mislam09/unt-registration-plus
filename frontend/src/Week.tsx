import { CalendarDays, CalendarRange, CircleAlert, Clock3, MapPin } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { clock, days, layout, partialDates, range, sectionDates } from './calendar'
import type { Choice, Positioned } from './calendar'
import type { Block, Course, Section, Term } from '../../shared/model'

export function times(s: Section, term: Term) {
  if (!s.meetings.length) return s.timing === 'async' ? 'Asynchronous' : 'Time unconfirmed'
  const patterns = new Map<string, string[]>()
  for (const m of s.meetings) {
    const time = [range(m), partialDates(m, term)].filter(Boolean).join(' · ')
    patterns.set(time, [...(patterns.get(time) ?? []), days[m.day - 1].slice(0, 3)])
  }
  return [...patterns].map(([time, names]) => names.join(' / ') + ' · ' + time).join(' • ')
}

export function instructorNames(s: Section) {
  return s.instructors.map((i) => i.name).join(', ') || 'Instructor to be announced'
}

/** The instruction mode, or '' when the listing did not confirm it. */
export function knownMode(s: Section) {
  return s.mode === 'Unconfirmed' ? '' : s.mode
}

/** Rooms and campuses, or for sections without one, the instruction mode or a placeholder. */
export function locations(s: Section) {
  const places = [
    ...new Set(s.meetings.map((m) => [m.room, m.campus].filter(Boolean).join(' · ')).filter(Boolean)),
  ].join(', ')
  if (places) return places
  const mode = knownMode(s)
  if (s.timing === 'async' || /online|internet|web|remote/i.test(mode))
    return mode || 'Instruction mode unconfirmed'
  return (mode ? mode + ' · ' : '') + 'Location to be announced'
}

/** Seat status for sections a student could not simply enroll in. Text, not just color. */
export function StatusFlag({ section }: { section: Section }) {
  if (section.status !== 'Closed' && section.status !== 'Waitlist') return null
  return (
    <span className={'flag ' + section.status.toLowerCase()}>
      <CircleAlert aria-hidden />
      {section.status}
    </span>
  )
}

/** The dates of a section that meets for only part of the term. */
export function SessionDates({ section, term }: { section: Section; term: Term }) {
  const dates = sectionDates(section, term)
  return dates ? <span>· {dates} </span> : null
}

export function seatSummary(s: Section) {
  if (s.seats == null) return s.status
  return s.status + ' · ' + s.seats + (s.capacity != null ? ' of ' + s.capacity : '') + ' seats'
}

export function Agenda({
  items,
  term,
  open,
}: {
  items: Choice[]
  term: Term
  open: (course: Course) => void
}) {
  return (
    <div className="agenda">
      {items.map(({ course: c, section: s, color }) => (
        <button key={s.classNumber} className={'agenda-row c' + color} onClick={() => open(c)}>
          <span>
            <strong>
              {c.code} · {s.number} <StatusFlag section={s} />
            </strong>
            <small>
              {s.component} · #{s.classNumber}
            </small>
          </span>
          <span>
            <strong>{times(s, term)}</strong>
            <small>{locations(s)}</small>
          </span>
          <span>{instructorNames(s)}</span>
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
 * dates, a wide one gives each a single line. Week measures each lane's narrowest width and its
 * width for single lines in the compact style of narrow lanes. A day whose lanes are short takes
 * what room the week has spare, up to single lines, and the hours then grow as far as the lanes
 * as drawn need. Until measured, the widths follow the compact styles and the estimate of which
 * days need the room follows their line heights.
 */
const lanes = { narrow: 62, single: 88, hour: 50, axis: 70 }
/** Lanes this long show their code, dates and status. Shorter ones show at least the code. */
const fullLane = 50
function narrowHeight(e: Positioned, term: Term) {
  if (!e.choice) return 0
  if (e.end - e.start < fullLane) return 36
  const dates = e.meeting && partialDates(e.meeting, term) ? 25 : 0
  return 36 + dates + (flaggedStatus(e.choice.section) ? 13 : 0)
}
/** The hour height that a day's narrow lanes would need. */
function crowding(events: Positioned[], term: Term) {
  return Math.max(
    0,
    ...events.filter((e) => e.columns > 1).map((e) => (narrowHeight(e, term) * 60) / (e.end - e.start)),
  )
}
const laneKey = (e: Positioned, day: string) => [day, e.choice?.section.classNumber, e.start].join(' ')
/** Measured lane widths: the narrowest that keeps every word whole, and single lines. */
type LaneWidths = Record<string, [number, number]>

/**
 * Minimum day widths: 113 pixels or what the day's other events need to show their course codes
 * whole, and narrow lanes everywhere, at least 62 pixels each. Then single-line lanes for the
 * days that need them most, as far as `space` allows without scrolling sideways. Days that hold
 * the same lanes, such as a pair meeting on Tuesday and Thursday, take the same width, so their
 * lanes look alike.
 */
function dayWidths(
  columns: { label: string; events: Positioned[] }[],
  term: Term,
  measured: LaneWidths,
  codes: Record<string, number>,
  space?: number,
) {
  const fit = ({ label, events }: (typeof columns)[number], single: boolean) =>
    Math.max(
      113,
      codes[label] ?? 0,
      ...events
        .filter((e) => e.columns > 1)
        .map((e) => {
          const [narrow, wide] = measured[laneKey(e, label)] ?? [lanes.narrow, lanes.single]
          // Each day's left border takes a pixel from its lanes.
          return e.columns * Math.max(lanes.narrow, single ? wide : narrow) + 1
        }),
    )
  const alike = new Map<string, number[]>()
  columns.forEach(({ events }, i) => {
    const key = events
      .filter((e) => e.columns > 1)
      .map((e) => [e.choice?.section.classNumber, e.start, e.end, e.lane, e.columns].join(' '))
      .join()
    alike.set(key || String(i), [...(alike.get(key || String(i)) ?? []), i])
  })
  const groups = [...alike.values()].map((days) => ({
    days,
    narrow: Math.max(...days.map((i) => fit(columns[i], false))),
    single: Math.max(...days.map((i) => fit(columns[i], true))),
    need: Math.max(...days.map((i) => crowding(columns[i].events, term))),
  }))
  const widths: number[] = []
  for (const { days, narrow } of groups) for (const i of days) widths[i] = narrow
  let spare = (space ?? Infinity) - widths.reduce((a, b) => a + b, lanes.axis)
  const crowded = groups.filter(({ need }) => need > lanes.hour).sort((a, b) => b.need - a.need)
  for (const { days, narrow, single } of crowded) {
    const extra = Math.max(0, Math.min(spare / days.length, single - narrow))
    for (const i of days) widths[i] += extra
    spare -= extra * days.length
  }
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

/**
 * Scrolls a focused event sideways as far as the scroll padding asks, clear of the sticky time
 * axis and the fades. Focus scrolls an event only into the area, which leaves one under the axis
 * where it is. Vertical scrolling is left to the browser.
 */
function reveal(area: HTMLElement, event: HTMLElement) {
  const style = getComputedStyle(area)
  const view = area.getBoundingClientRect()
  const own = event.getBoundingClientRect()
  const start = view.left + area.clientLeft + (parseFloat(style.scrollPaddingLeft) || 0)
  const end =
    view.left + area.clientLeft + area.clientWidth - (parseFloat(style.scrollPaddingRight) || 0)
  if (own.left < start) area.scrollLeft -= start - own.left
  else if (own.right > end) area.scrollLeft += Math.min(own.right - end, own.left - start)
}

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

/**
 * Measures the lanes as drawn: the widths of those in the compact style, keeping earlier widths
 * of lanes now wide enough for the full style, and the hour height that shows each lane's code,
 * dates and status, or a short one's code.
 */
function measureLanes(area: HTMLElement, earlier: LaneWidths) {
  const all = [...area.querySelectorAll<HTMLElement>('button.lane')].map((lane) => {
    const box = lane.firstElementChild as HTMLElement
    const style = getComputedStyle(box)
    return {
      lane,
      box,
      compact: style.getPropertyValue('--compact') === '1',
      chrome: chrome(getComputedStyle(lane), style),
      parts: [
        box.querySelector<HTMLElement>('strong > span')!,
        box.querySelector<HTMLElement>('.event-dates'),
        box.querySelector<HTMLElement>(':scope > .flag'),
      ] as const,
    }
  })
  const widths: LaneWidths = { ...earlier }
  const compact = all.filter((lane) => lane.compact)
  // Intrinsic widths are read with each part's width set for a moment, before anything is painted.
  const intrinsic = (size: string) => {
    for (const { parts } of compact)
      for (const part of parts) {
        part?.style.setProperty('width', size)
        part?.style.setProperty('max-width', 'none')
      }
    return compact.map(
      ({ parts, chrome }) =>
        // A pixel more absorbs the rounding of lane widths.
        Math.ceil(chrome + Math.max(...parts.map((part) => part?.getBoundingClientRect().width ?? 0))) +
        1,
    )
  }
  const [narrow, single] = [intrinsic('min-content'), intrinsic('max-content')]
  for (const { parts } of compact)
    for (const part of parts) {
      part?.style.removeProperty('width')
      part?.style.removeProperty('max-width')
    }
  compact.forEach(({ lane }, i) => (widths[lane.dataset.lane!] = [narrow[i], single[i]]))
  let hour = lanes.hour
  for (const { lane, box, parts } of all) {
    const minutes = Number(lane.dataset.minutes)
    const shown = (minutes >= fullLane ? [...parts] : [parts[0]]).filter((part) => part !== null)
    const [outer, inner] = [getComputedStyle(lane), getComputedStyle(box)]
    const height =
      total(shown.map((part) => part.getBoundingClientRect().height)) +
      (shown.length - 1) * (parseFloat(inner.rowGap) || 0) +
      total([outer.paddingTop, outer.paddingBottom, inner.paddingTop, inner.paddingBottom])
    // A pixel more absorbs the rounding of event positions.
    hour = Math.max(hour, Math.ceil(((height + 1) * 60) / minutes))
  }
  return { widths, hour }
}

/**
 * One meeting in the week grid. Its accessible name comes from its content, which keeps every
 * detail as visually hidden text when the event is too short to show it. Every visible word is
 * part of the name, which starts with the course label shown and equals the tooltip.
 */
function Event({
  event: e,
  choice: { course, section: s, color },
  day,
  term,
  style,
  open,
}: {
  event: Positioned
  choice: Choice
  day: string
  term: Term
  style: CSSProperties
  open: (c: Course) => void
}) {
  const length = e.end - e.start
  const when = e.meeting ? partialDates(e.meeting, term) : ''
  const place = e.meeting?.room || knownMode(s)
  const flagged = flaggedStatus(s)
  // Part-of-term dates take their own line when they do not fit beside the time.
  const extra = when ? 25 : 0
  // From 45 minutes the time has a line, as a single line below 70 and free to wrap once
  // every other line fits.
  const layout = length < 70 ? ' single' : length >= 125 + extra ? ' wraps' : ''
  // A lane shows every line that fits its height, so there a time may wrap only after its dash
  // and dates only beside theirs, which thin spaces keep narrow.
  const lane = e.columns > 1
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
    instructorNames(s),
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
      data-minutes={lane ? length : undefined}
      data-lane={lane ? laneKey(e, day) : undefined}
      onClick={() => open(course)}
    >
      <span className={'event-box ' + s.status.toLowerCase() + (lane ? ' lane' : '')}>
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
            <span>{layout === ' wraps' || lane ? range(e).replaceAll(' ', '\u00a0') : range(e)}</span>
            {when && (
              <>
                {hidden(' · ')}
                <span className="event-dates">
                  <CalendarRange />
                  <span>
                    {lane ? when.replace(/ (?=\d)/g, '\u00a0').replace(' – ', '\u2009–\u2009') : when}
                  </span>
                </span>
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
              <span>{place}</span>
            </>,
          )}
        {part(lane || length >= 100 + extra, 'event-people', instructorNames(s))}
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
  open,
}: {
  items: Choice[]
  term: Term
  blocked: Block[]
  open: (c: Course) => void
}) {
  const { start, end, columns } = layout(items, blocked)
  const scroll = useRef<HTMLDivElement>(null)
  // The width of the scrolling area, the hour height its lanes need and the widths that show
  // course codes whole, measured after every render and whenever a size changes.
  const [space, setSpace] = useState<number>()
  const [fit, setFit] = useState({
    widths: {} as LaneWidths,
    hour: lanes.hour,
    codes: {} as Record<string, number>,
  })
  const measure = useEffectEvent(() => {
    const area = scroll.current
    if (!area) return
    setSpace(area.clientWidth)
    const next = { ...measureLanes(area, fit.widths), codes: codeWidths(area) }
    if (JSON.stringify(next) !== JSON.stringify(fit)) setFit(next)
    edges(area)
  })
  const [resized] = useState(() => new ResizeObserver(() => measure()))
  useEffect(() => () => resized.disconnect(), [resized])
  useLayoutEffect(() => {
    measure()
    // Fonts and text spacing change the lines of each event without a render.
    resized.disconnect()
    resized.observe(scroll.current!)
    for (const part of scroll.current!.querySelectorAll('button.event .event-box > *'))
      resized.observe(part)
  })
  const widths = dayWidths(columns, term, fit.widths, fit.codes, space)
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
          onScroll={(e) => edges(e.currentTarget)}
          onFocus={(e) => {
            if (e.target.matches('button.event')) reveal(e.currentTarget, e.target)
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
                      // Screen readers hear when the block is, not just that it is busy.
                      const unavailable = 'Unavailable · ' + label + ' · ' + range(e)
                      return (
                        <div
                          key={'busy-' + i}
                          className="event busy"
                          style={position}
                          title={unavailable}
                        >
                          <span className="busy-label" aria-hidden="true">
                            Busy
                          </span>
                          {hidden(unavailable)}
                        </div>
                      )
                    }
                    return (
                      <Event
                        // Keyed by meeting, not position, so a dialog opened from this event
                        // never returns focus to a different course's event after re-rendering.
                        key={e.choice.section.classNumber + '-' + e.start}
                        event={e}
                        choice={e.choice}
                        day={label}
                        term={term}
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
      </div>
      {!!untimed.length && (
        <div className="async">
          <CalendarDays />
          No fixed time
          {untimed.map(({ course: c, section: s, color }) => (
            <button className={'c' + color} key={s.classNumber} onClick={() => open(c)}>
              {c.code} · {s.number} <StatusFlag section={s} />
            </button>
          ))}
        </div>
      )}
    </>
  )
}
