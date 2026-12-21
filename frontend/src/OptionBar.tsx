import { ArrowLeftRight, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Plan, Term } from '../../shared/model'
import { duration, partTerm } from './calendar'
import type { Choice } from './calendar'

/** Steps through the ranked schedules and summarizes the one shown above the calendar. */
export function OptionBar({
  plan,
  index,
  count,
  items,
  term,
  updating,
  select,
  compare,
}: {
  plan: Plan
  index: number
  count: number
  items: Choice[]
  term: Term
  updating: boolean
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
          Option {index + 1} <span>of {count}</span>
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
