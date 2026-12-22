import { ArrowLeftRight, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Plan, Term } from '../../shared/model'
import { duration, partTerm } from './calendar'
import type { Choice } from './calendar'
import { instructorAverage } from './records'
import type { AverageOf } from './records'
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
      {known < named && !loading && (
        <small>
          {' '}
          <span>from </span>
          {known} of {named}
          <span className="visually-hidden"> instructors</span>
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
  items: Choice[]
  term: Term
  updating: boolean
  /** Without it, as for the invented instructors of a demo, no average is shown. */
  average?: AverageOf
  select: (option: number) => void
  compare: () => void
}) {
  return (
    <div className="option-bar" aria-busy={updating}>
      <div className="arrows">
        <button
          className="icon"
          aria-label="Previous schedule"
          disabled={updating || index === 0}
          onClick={() => select(index - 1)}
        >
          <ChevronLeft />
        </button>
        <b aria-live="polite">
          Schedule {index + 1} <span>of {count}</span>
        </b>
        <button
          className="icon"
          aria-label="Next schedule"
          disabled={updating || index === count - 1}
          onClick={() => select(index + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="summary">
        {average && (
          <span
            className="instructor-average"
            title="The mean of the average GPAs that these instructors have in these courses"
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
            <span>{duration(plan.gapMinutes)} in gaps</span>
            <span>
              {plan.transfers} campus {plan.transfers === 1 ? 'change' : 'changes'}
            </span>
            {partTerm(items, term) && <small>(averaged over the term’s weeks)</small>}
          </>
        )}
      </div>
      <button className="text compare" disabled={updating} onClick={compare}>
        <ArrowLeftRight />
        Compare<span> schedules</span>
      </button>
    </div>
  )
}
