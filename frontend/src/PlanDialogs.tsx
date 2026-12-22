import { useState } from 'react'
import { Check, Clipboard, Download, ExternalLink } from 'lucide-react'
import type { Plan, Term, Course } from '../../shared/model'
import { choices, duration, partTerm, undatedSections } from './calendar'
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
import { InstructorAverage } from './OptionBar'
import { taughtBy } from './records'
import type { AverageOf } from './records'
import { Modal, useResource } from './ui'
import { OwnDates, SessionDates, StatusFlag } from './Week'

export function Compare({
  plans,
  index,
  best,
  stale = false,
  close,
  select,
  courses,
  term,
  average,
}: {
  plans: Plan[]
  index: number
  /** Of how many these are the best, when others fit too. */
  best: string
  /** The schedules are the last that loaded before an update failed. */
  stale?: boolean
  close: () => void
  select: (n: number) => void
  courses: Course[]
  term: Term
  /** Without it, as for the invented instructors of a demo, no average is shown. */
  average?: AverageOf
}) {
  const [selected, setOption] = useState(index)
  const option = Math.min(selected, plans.length - 1)
  const plan = plans[option]
  const omitting = plans.some((p) => p.omitted?.length)
  const costs = plan.breakdown
  const reasons = [
    costs.outsideHours && costs.outsideHours + ' for early or late meetings',
    costs.gaps && costs.gaps + ' for gaps',
    costs.days && costs.days + ' for class days',
    costs.transfers && costs.transfers + ' for campus changes',
    costs.longDays && costs.longDays + ' for long days',
    costs.instructors && costs.instructors + ' for instructor choices',
  ].filter(Boolean)
  return (
    <Modal title="Compare schedules" close={close} wide>
      <div className="dialog-body">
        {stale && (
          <p className="warning">
            These are the last schedules that loaded. They do not include your latest changes.
          </p>
        )}
        <p className="muted">
          {best &&
            `These are the ${plans.length} ${best}. Pin a section to see the best schedules with it. `}
          Select a schedule to inspect its sections. Lower penalties fit your preferences better.
          {omitting &&
            ' Schedules that leave out fewer optional courses come first, whatever their penalty.'}
          {average &&
            ' Instructor average is the mean of the average GPAs that the instructors of a schedule have in its courses.'}
        </p>
        <div className="table-scroll">
          <table className="comparison">
            <thead>
              <tr>
                <th>Schedule</th>
                {average && <th>Instructor average</th>}
                <th>Days</th>
                <th>Total gaps</th>
                <th>Longest day</th>
                <th>Campus changes</th>
                <th>Penalty</th>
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
                  {average && (
                    <td>
                      <InstructorAverage items={choices(courses, p)} average={average} />
                    </td>
                  )}
                  <td>{p.days}</td>
                  <td>
                    <span className="duration">{duration(p.gapMinutes)}</span>
                  </td>
                  <td>
                    <span className="duration">{duration(p.longestDay)}</span>
                  </td>
                  <td>{p.transfers}</td>
                  <td>{p.penalty}</td>
                  {omitting && <td>{p.omitted?.join(', ') || 'None'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>Schedule {option + 1} · Section numbers</h3>
        {courses.map((c) => {
          const sections = c.sections.filter((s) => plan.classes[c.code]?.includes(s.classNumber))
          return (
            <div key={c.code} className="compare-line">
              <strong>{c.code}</strong>
              <span>
                {plan.omitted?.includes(c.code) && (
                  <span className="muted">Optional · not scheduled</span>
                )}
                {sections.map((s, i) => (
                  <span key={s.classNumber}>
                    {i > 0 && ' + '}
                    {s.component} {s.number} <SessionDates section={s} term={term} />
                    <StatusFlag section={s} />
                  </span>
                ))}
                {sections.length > 0 && <small>{taughtBy(c.code, sections, average)}</small>}
              </span>
            </div>
          )
        })}
        <p className="muted ranking">
          <b>{plan.penalty} penalty points</b>{' '}
          {reasons.length ? ' · ' + reasons.join(' · ') : ' · All preferences met'}
        </p>
        {plans.some((p) => partTerm(choices(courses, p), term)) && (
          <p className="muted">
            Some sessions meet for part of the term, so penalties and figures are averaged over the
            term’s weeks. The longest day is the longest in any week.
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
  const numbers = items.map((c) => c.section.classNumber).join(', ')
  const credits = listedCredits(items)
  const saved = useResource(term.id, () => savedTimes(term)).data
  const dates = listedDates(items, saved)
  const calendar = calendarReady(items, term)
  const undated = undatedSections(items)
  const synthetic = term.kind === 'synthetic'
  async function copy() {
    try {
      await navigator.clipboard.writeText(numbers)
      setMessage('Copied class numbers.')
    } catch {
      setMessage('Select the class numbers below and copy them manually.')
    }
  }
  return (
    <Modal title="Registration list" close={close}>
      <div className="dialog-body">
        <p className={synthetic ? 'note' : undefined}>{registrationNote(term)}</p>
        {items.map(({ course: c, section: s }, i) => (
          <div key={s.classNumber} className="compare-line">
            <span>
              <strong>{c.code}</strong>
              {credits[i] && ' · ' + credits[i]} · {s.component} {s.number}{' '}
              <SessionDates section={s} term={term} />
              <StatusFlag section={s} />
              {dates[i] && <small>{dates[i]}</small>}
            </span>
            <b>#{s.classNumber}</b>
          </div>
        ))}
        <div className="exports">
          <button className="secondary" onClick={copy}>
            <Clipboard />
            Copy numbers
          </button>
          <button
            className="secondary"
            onClick={() => saveFile('courses.txt', 'text/plain', classList(items, term, saved))}
          >
            <Download />
            Course list
          </button>
          {calendar && (
            <button
              className="secondary"
              onClick={() => saveFile('schedule.ics', 'text/calendar', calendarFile(items, term))}
            >
              <Download />
              Calendar
            </button>
          )}
        </div>
        <p role="status" className={message ? '' : 'visually-hidden'}>
          {message && message + ' ' + numbers}
        </p>
        {calendar ? (
          <p className="muted">
            The calendar file repeats each class every week between its dates, in Central Time.
          </p>
        ) : (
          items.some((i) => i.section.meetings.length > 0) &&
          !undated.length && (
            <p className="muted">
              Some meetings in this schedule have no dates, so it has no calendar export.
            </p>
          )
        )}
        <OwnDates items={undated}>
          {calendar
            ? `Then the calendar file has ${undated.length > 1 ? 'them' : 'it'} too.`
            : 'Then there is a calendar file.'}
        </OwnDates>
      </div>
      <div className="dialog-actions">
        {/* Demo class numbers have nothing to register in myUNT, so it is not offered. */}
        <button className={synthetic ? 'primary' : undefined} onClick={close}>
          Done
        </button>
        {!synthetic && (
          <a className="primary" href="https://my.unt.edu/" target="_blank" rel="noreferrer">
            Open myUNT <ExternalLink />
          </a>
        )}
      </div>
    </Modal>
  )
}
