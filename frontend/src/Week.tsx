import { CalendarDays, CalendarRange, CircleAlert, Clock3, MapPin } from 'lucide-react'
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
 * each shows its course code, dates and seat status whole. A narrow lane wraps the code and the
 * dates onto two lines each, a wide one gives each a single line. A meeting too short for the
 * wrapped lines widens its day's lanes, and one too short even for single lines makes every
 * hour taller. The pixel heights follow the .lane styles.
 */
const lanes = { narrow: 62, wide: 88, hour: 50 }
function laneHeight(e: Positioned, term: Term, wide: boolean) {
  if (!e.choice) return 0
  const dates = e.meeting && partialDates(e.meeting, term) ? 1 + (wide ? 12 : 24) : 0
  return 8 + (wide ? 14 : 28) + dates + (flaggedStatus(e.choice.section) ? 13 : 0)
}
function laneWidth(e: Positioned, term: Term) {
  const room = ((e.end - e.start) * lanes.hour) / 60
  return e.columns > 1 && laneHeight(e, term, false) > room ? lanes.wide : lanes.narrow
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
        {part(!lane && length >= 100 + extra, 'event-people', instructorNames(s))}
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
  const widths = columns.map(({ events }) =>
    Math.max(113, ...events.map((e) => e.columns * laneWidth(e, term))),
  )
  const hour = Math.max(
    lanes.hour,
    ...columns.flatMap(({ events }) =>
      events
        .filter((e) => e.columns > 1)
        .map((e) => (laneHeight(e, term, laneWidth(e, term) === lanes.wide) * 60) / (e.end - e.start)),
    ),
  )
  const hours = Array.from({ length: (end - start) / 60 }, (_, i) => start + i * 60)
  const untimed = items.filter((c) => !c.section.meetings.length)
  const percent = (minutes: number) => (100 * minutes) / (end - start) + '%'
  return (
    <>
      <div className="calendar-scroll" tabIndex={0} role="region" aria-label="Weekly schedule">
        <div className="week" style={{ minWidth: widths.reduce((a, b) => a + b, 70) }}>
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
          <div className="week-body" style={{ minHeight: hours.length * hour }}>
            <div className="axis">
              {hours.map((h) => (
                <span key={h} style={{ top: percent(h - start) }}>
                  {clock(h, true)}
                </span>
              ))}
            </div>
            {columns.map(({ label, events }, i) => (
              <div key={label} className="day" style={{ minWidth: widths[i] }}>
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
                      <div key={'busy-' + i} className="event busy" style={position} title={unavailable}>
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
