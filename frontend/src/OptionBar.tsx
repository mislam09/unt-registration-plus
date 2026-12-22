import { Fragment, useLayoutEffect, useRef } from 'react'
import { ArrowLeftRight, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Plan, Term } from '../../shared/model'
import { duration, partTerm } from './calendar'
import type { Choice } from './calendar'
import { instructorAverage } from './records'
import type { AverageOf } from './records'
import type { Unmet } from './ranking'
import { counted } from '../../shared/grades'
import { gpaText } from '../../shared/instructors'

/**
 * The mean of the averages that a schedule's instructors have in its courses. Fewer instructors than
 * the schedule has are counted, and a dash stands for none.
 */
export function InstructorAverage({ items, average }: { items: Choice[]; average: AverageOf }) {
  const { mean, known, named, loading } = instructorAverage(items, average)
  if (mean === null)
    return (
      <>
        <span aria-hidden="true">{loading ? '…' : '–'}</span>
        <span className="visually-hidden">{loading ? 'loading' : 'unknown'}</span>
      </>
    )
  return (
    <>
      {gpaText(mean)}
      <span className="spelled"> GPA</span>
      {known < named && !loading && (
        <small>
          {' '}
          ({known} of {named}
          <span className="spelled"> instructors</span>)
        </small>
      )}
    </>
  )
}

/** Steps through the ranked schedules and summarizes the one shown above the calendar. */
export function OptionBar({
  plan,
  index,
  count,
  best,
  items,
  term,
  updating,
  average,
  select,
  compare,
}: {
  plan: Plan
  index: number
  count: number
  /** Of how many these are the best, when others fit too. */
  best: string
  items: Choice[]
  term: Term
  updating: boolean
  average: AverageOf
  select: (option: number) => void
  compare: () => void
}) {
  const { mean, loading } = instructorAverage(items, average)
  return (
    <div className="option-bar" aria-busy={updating}>
      <div className="arrows">
        <button
          className="icon"
          aria-label="Previous schedule"
          title="Previous schedule"
          disabled={updating || index === 0}
          onClick={() => select(index - 1)}
        >
          <ChevronLeft />
        </button>
        <div>
          <b aria-live="polite">
            Schedule {index + 1} <span>of {count}</span>
          </b>
          {best && <small>{best}</small>}
        </div>
        <button
          className="icon"
          aria-label="Next schedule"
          title="Next schedule"
          disabled={updating || index === count - 1}
          onClick={() => select(index + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="summary">
        <div className="measures">
          {(mean !== null || loading) && (
            <span
              className="instructor-average"
              title="Average GPA of these instructors in these courses"
            >
              Instructor average{' '}
              <strong>
                <InstructorAverage items={items} average={average} />
              </strong>
            </span>
          )}
          {updating ? (
            <span className="updating">Updating…</span>
          ) : (
            <>
              <span>{plan.gapMinutes ? duration(plan.gapMinutes) + ' in gaps' : 'No gaps'}</span>
              <span>
                {plan.transfers ? counted(plan.transfers, 'campus change') : 'No campus changes'}
              </span>
              {partTerm(items, term) && <small>(weekly average)</small>}
            </>
          )}
        </div>
      </div>
      {count > 1 && (
        <button className="text compare" disabled={updating} onClick={compare}>
          <ArrowLeftRight />
          Compare<span> schedules</span>
        </button>
      )}
    </div>
  )
}

/** Opens a course. A pin made there can take this button away, so the focus moves to the schedule. */
function DetailsButton({ code, open }: { code: string; open: (code: string) => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const own = button.current
    return () => {
      if (document.activeElement === own) document.getElementById('schedule-title')?.focus()
    }
  }, [])
  return (
    <button ref={button} className="text" onClick={() => open(code)}>
      {code}
    </button>
  )
}

/** The most instructors that a sentence names, so that the line stays short. */
const namesShown = 3

/** Says which preferred instructors none of the schedules has and how to see one that does. */
export function UnmetInstructors({ unmet, open }: { unmet: Unmet[]; open: (code: string) => void }) {
  if (!unmet.length) return null
  return (
    <p className="unmet">
      {unmet.map(({ teachers, pins, blocked }, i) => {
        const named = teachers.slice(0, namesShown)
        const others = teachers.length - named.length
        return (
          <Fragment key={teachers[0].code + teachers[0].ids[0]}>
            {i > 0 && ' '}
            {blocked ? 'No schedule with ' : 'No schedule shown has '}
            {named.map(({ code, name, ids }, i) => (
              <Fragment key={code + ids[0]}>
                {i > 0 && (i === named.length - 1 && !others ? ' or ' : ', ')}
                <b>{name}</b>{' '}
                <span>
                  (
                  <DetailsButton code={code} open={open} />)
                </span>
              </Fragment>
            ))}
            {others > 0 && ` or ${others} more of your preferred instructors`}
            {blocked ? ' fits. ' : '. '}
            {!pins.length
              ? 'Their class times are not announced yet.'
              : (teachers.length === 1 && pins.length <= 3
                  ? 'Pin section ' + pins.join(' or ')
                  : 'Pin one of their sections') + (blocked ? ' to see why.' : ' to see one that does.')}
          </Fragment>
        )
      })}
    </p>
  )
}
