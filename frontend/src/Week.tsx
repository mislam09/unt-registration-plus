import { CalendarDays, CircleAlert, Clock3, MapPin } from 'lucide-react'
import { clock, days, layout, partialDates, range, sectionDates } from './calendar'
import type { Choice } from './calendar'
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

export function locations(s: Section) {
  const places = [
    ...new Set(s.meetings.map((m) => [m.room, m.campus].filter(Boolean).join(' · ')).filter(Boolean)),
  ].join(', ')
  if (places) return places
  if (s.timing === 'async' || /online|internet|web|remote/i.test(s.mode)) return s.mode
  return (s.mode ? s.mode + ' · ' : '') + 'Location to be announced'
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
  const hours = Array.from({ length: (end - start) / 60 }, (_, i) => start + i * 60)
  const untimed = items.filter((c) => !c.section.meetings.length)
  const percent = (minutes: number) => (100 * minutes) / (end - start) + '%'
  return (
    <>
      <div className="calendar-scroll" tabIndex={0} role="region" aria-label="Weekly schedule">
        <div className="week" style={{ minWidth: columns.length * 113 + 70 }}>
          <div className="week-head">
            <span>
              <Clock3 aria-label="Central Time" />
            </span>
            {columns.map((c) => (
              <span key={c.label}>{c.label}</span>
            ))}
          </div>
          <div className="week-body" style={{ minHeight: hours.length * 50 }}>
            <div className="axis">
              {hours.map((h) => (
                <span key={h} style={{ top: percent(h - start) }}>
                  {clock(h, true)}
                </span>
              ))}
            </div>
            {columns.map(({ label, events }) => (
              <div key={label} className="day">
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
                  if (!e.choice)
                    return (
                      <div
                        key={'busy-' + i}
                        className="event busy"
                        style={position}
                        title={'Unavailable ' + range(e)}
                      >
                        <span>Busy</span>
                      </div>
                    )
                  const { course, section: s, color } = e.choice
                  const when = e.meeting ? partialDates(e.meeting, term) : ''
                  // Dates take the place of the time in short events, and push later lines down.
                  const length = e.end - e.start,
                    extra = when ? 25 : 0
                  const detail = [
                    course.code,
                    s.component + ' ' + s.number,
                    label,
                    range(e),
                    when,
                    e.meeting?.room,
                    instructorNames(s),
                    s.status === 'Closed' || s.status === 'Waitlist' ? s.status : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <button
                      className={'event c' + color}
                      // Keyed by meeting, not position, so a dialog opened from this event
                      // never returns focus to a different course's event after re-rendering.
                      key={s.classNumber + '-' + e.start}
                      style={position}
                      title={detail}
                      aria-label={detail}
                      onClick={() => open(course)}
                    >
                      <span className={'event-box ' + s.status.toLowerCase()}>
                        <strong>
                          {course.code}
                          {s.component !== 'Lecture' && (
                            <small> {s.component === 'Recitation' ? 'Rec' : s.component}</small>
                          )}
                        </strong>
                        <StatusFlag section={s} />
                        {length >= 45 + extra && <span>{range(e)}</span>}
                        {when && length >= 45 && <span className="event-dates">{when}</span>}
                        {length >= 70 + extra && (
                          <span className="event-room">
                            <MapPin />
                            {e.meeting?.room || s.mode}
                          </span>
                        )}
                        {length >= 100 + extra && <span>{instructorNames(s)}</span>}
                      </span>
                    </button>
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
