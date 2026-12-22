import { useState } from 'react'
import { Check, Clipboard, Download, ExternalLink } from 'lucide-react'
import type { Course, Plan, Preferences, Term } from '../../shared/model'
import { choices, clock, duration, partTerm, undatedSections } from './calendar'
import type { Choice } from './calendar'
import { listedCredits } from '../../shared/credits'
import {
  calendarFile,
  calendarReady,
  classList,
  listedDates,
  registrationNote,
  savedTimes,
  saveFile,
} from './export'
import { listed } from './grades'
import { InstructorAverage } from './OptionBar'
import { taughtBy } from './records'
import type { AverageOf } from './records'
import { Modal, useResource } from './ui'
import { OwnDates, StartedFlag, StatusFlag, timesAndCampus, wholeDates } from './Week'

/** What a schedule could do better by these preferences, in the order the student set them. */
function shortcomings(plan: Plan, plans: Plan[], prefs: Preferences) {
  const { outsideHours, gaps, transfers, longDays, instructors, days } = plan.breakdown
  return [
    outsideHours > 0 && 'classes before ' + clock(prefs.earliest) + ' or after ' + clock(prefs.latest),
    gaps > 0 && 'gaps',
    transfers > 0 && 'campus changes',
    longDays > 0 && 'days longer than eight hours',
    instructors > 0 && 'preferred instructors',
    // Every schedule has class days, so they count only where another has fewer.
    plans.some((other) => other.breakdown.days < days) && 'class days',
  ].filter((part) => part !== false)
}

export function Compare({
  plans,
  index,
  prefs,
  stale = false,
  close,
  select,
  courses,
  term,
  average,
}: {
  plans: Plan[]
  index: number
  /** The preferences that the schedules were made with. */
  prefs: Preferences
  /** The schedules are the last that loaded before an update failed. */
  stale?: boolean
  close: () => void
  select: (n: number) => void
  courses: Course[]
  term: Term
  average: AverageOf
}) {
  const [selected, setOption] = useState(index)
  const option = Math.min(selected, plans.length - 1)
  const plan = plans[option]
  const omitting = plans.some((p) => p.omitted?.length)
  const lacking = shortcomings(plan, plans, prefs)
  return (
    <Modal title="Compare schedules" close={close} wide>
      <div className="dialog-body">
        {stale && (
          <p className="warning">
            These are the last schedules that loaded. They do not include your latest changes.
          </p>
        )}
        <p className="muted">
          Best first. Select one to see its classes.
          {omitting && ' Schedules with more of your optional courses come first.'}
        </p>
        <div className="table-scroll">
          <table className="comparison">
            <thead>
              <tr>
                <th>Schedule</th>
                <th>Instructor average</th>
                <th>Days</th>
                <th>Total gaps</th>
                <th>Longest day</th>
                <th>Campus changes</th>
                {omitting && <th>Not scheduled</th>}
              </tr>
            </thead>
            <tbody>
              {plans.map((p, i) => (
                <tr key={i} className={option === i ? 'chosen' : ''} onClick={() => setOption(i)}>
                  <td>
                    <button aria-pressed={option === i} onClick={() => setOption(i)}>
                      <span>
                        <span>Schedule </span>
                        {i + 1}
                      </span>
                      {option === i && <Check />}
                    </button>
                  </td>
                  <td>
                    <InstructorAverage items={choices(courses, p)} average={average} />
                  </td>
                  <td>{p.days}</td>
                  <td>
                    <span className="duration">{duration(p.gapMinutes)}</span>
                  </td>
                  <td>
                    <span className="duration">{duration(p.longestDay)}</span>
                  </td>
                  <td>{p.transfers}</td>
                  {omitting && <td>{p.omitted?.join(', ') || 'None'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>Classes in schedule {option + 1}</h3>
        {courses.map((c) => (
          <div key={c.code} className="compare-line">
            <strong>{c.code}</strong>
            <div>
              {plan.omitted?.includes(c.code) && <span className="muted">Optional · not scheduled</span>}
              {c.sections
                .filter((s) => plan.classes[c.code]?.includes(s.classNumber))
                .map((s) => (
                  <p key={s.classNumber}>
                    {s.component} {s.number} · {wholeDates(timesAndCampus(s, term))}{' '}
                    <StatusFlag section={s} /> <StartedFlag section={s} term={term} />
                    <small>{taughtBy(c.code, [s], average)}</small>
                  </p>
                ))}
            </div>
          </div>
        ))}
        <p className="muted ranking">
          {lacking.length ? 'Could be better: ' + listed(lacking) + '.' : 'Meets all your preferences.'}
        </p>
        {plans.some((p) => partTerm(choices(courses, p), term)) && (
          <p className="muted">
            Some classes run only part of the term, so days, gaps and campus changes are weekly averages.
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          onClick={() => {
            select(option)
            close()
          }}
        >
          Use schedule {option + 1}
        </button>
      </div>
    </Modal>
  )
}

export function Registration({
  items,
  term,
  close,
}: {
  items: Choice[]
  term: Term
  close: () => void
}) {
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const numbers = items.map((c) => c.section.classNumber).join(', ')
  const credits = listedCredits(items)
  const saved = useResource(term.id, () => savedTimes(term)).data
  const dates = listedDates(items, saved)
  const calendar = calendarReady(items, term)
  const undated = undatedSections(items)
  const untimed = items.filter(({ section }) => !section.meetings.length)
  async function copy() {
    const copied = await navigator.clipboard.writeText(numbers).then(
      () => true,
      () => false,
    )
    setFailed(!copied)
    setMessage(copied ? 'Copied.' : 'Could not copy. Select the numbers below.')
  }
  function save(name: string, type: string, text: string, message: string) {
    saveFile('UNT ' + term.label + ' ' + name, type, text)
    setFailed(false)
    setMessage(message)
  }
  return (
    <Modal title="Registration list" close={close}>
      <div className="dialog-body">
        <p className="registration-note">{registrationNote(term)}</p>
        <div className="exports">
          <button className="secondary" onClick={copy}>
            <Clipboard />
            Copy class numbers
          </button>
          <button
            className="secondary"
            onClick={() =>
              save('classes.txt', 'text/plain', classList(items, term, saved), 'Downloaded the list.')
            }
          >
            <Download />
            Download list
          </button>
          {calendar && (
            <button
              className="secondary"
              onClick={() =>
                save(
                  'schedule.ics',
                  'text/calendar',
                  calendarFile(items, term),
                  'Downloaded the calendar.',
                )
              }
            >
              <Download />
              Download calendar
            </button>
          )}
        </div>
        <p role="status" className={message ? '' : 'visually-hidden'}>
          {message}
        </p>
        {failed && <p className="class-numbers">{numbers}</p>}
        {items.map(({ course: c, section: s }, i) => (
          <div key={s.classNumber} className="compare-line">
            <span>
              <strong>{c.code}</strong>
              {credits[i] && ' · ' + credits[i]} · {s.component} {s.number} <StatusFlag section={s} />{' '}
              <StartedFlag section={s} term={term} />
              <small>{wholeDates(timesAndCampus(s, term))}</small>
              {dates[i] && <small>{dates[i]}</small>}
            </span>
            <b>#{s.classNumber}</b>
          </div>
        ))}
        {calendar
          ? (untimed.length > 0 || undated.length > 0) && (
              <p className="muted">
                Classes without set{' '}
                {[untimed.length && 'times', undated.length && 'dates'].filter(Boolean).join(' or ')} are
                not in the calendar file.
              </p>
            )
          : items.length > untimed.length && (
              <p className="muted">Some classes have no dates yet, so there is no calendar file.</p>
            )}
        <OwnDates items={undated} />
      </div>
      <div className="dialog-actions">
        <button onClick={close}>Done</button>
        <a className="primary" href="https://my.unt.edu/" target="_blank" rel="noreferrer">
          Open myUNT <ExternalLink />
        </a>
      </div>
    </Modal>
  )
}
