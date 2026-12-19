import { CalendarDays, Clock3, MapPin } from 'lucide-react'
import { clock, days, layout, range } from './calendar'
import type { Choice } from './calendar'
import type { Block, Course, Section } from '../../shared/model'

export function times(s: Section) {
  if (!s.meetings.length) return s.timing === 'async' ? 'Asynchronous' : 'Time unconfirmed'
  const patterns = new Map<string, string[]>()
  for (const m of s.meetings) {
    const time = range(m)
    patterns.set(time, [...(patterns.get(time) ?? []), days[m.day - 1].slice(0, 3)])
  }
  return [...patterns].map(([time, names]) => names.join(' / ') + ' · ' + time).join(' • ')
}

export function instructorNames(s: Section) {
  return s.instructors.map((i) => i.name).join(', ') || 'Instructor to be announced'
}

export function locations(s: Section) {
  return (
    [
      ...new Set(s.meetings.map((m) => [m.room, m.campus].filter(Boolean).join(' · ')).filter(Boolean)),
    ].join(', ') || (s.timing === 'async' ? s.mode : 'Location to be announced')
  )
}

export function Agenda({ items, open }: { items: Choice[]; open: (course: Course) => void }) {
  return (
    <div className="agenda">
      {items.map(({ course: c, section: s, color }) => (
        <button key={s.classNumber} className={'agenda-row c' + color} onClick={() => open(c)}>
          <span>
            <strong>
              {c.code} · {s.number}
            </strong>
            <small>
              {s.component} · #{s.classNumber}
            </small>
          </span>
          <span>
            <strong>{times(s)}</strong>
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
  blocked,
  open,
}: {
  items: Choice[]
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
              <Clock3 aria-label="Local time" />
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
                        key={i}
                        className="event busy"
                        style={position}
                        title={'Unavailable ' + range(e)}
                      >
                        <span>Busy</span>
                      </div>
                    )
                  const { course, section: s, color } = e.choice
                  const detail = [
                    course.code,
                    s.component + ' ' + s.number,
                    label,
                    range(e),
                    e.meeting?.room,
                    instructorNames(s),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <button
                      className={'event c' + color}
                      key={i}
                      style={position}
                      title={detail}
                      aria-label={detail}
                      onClick={() => open(course)}
                    >
                      <span className="event-box">
                        <strong>
                          {course.code}
                          {s.component !== 'Lecture' && (
                            <small> {s.component === 'Recitation' ? 'Rec' : s.component}</small>
                          )}
                        </strong>
                        {e.end - e.start >= 45 && <span>{range(e)}</span>}
                        {e.end - e.start >= 70 && (
                          <span className="event-room">
                            <MapPin />
                            {e.meeting?.room || s.mode}
                          </span>
                        )}
                        {e.end - e.start >= 100 && <span>{instructorNames(s)}</span>}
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
              {c.code} · {s.number}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
