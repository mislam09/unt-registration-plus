import type { Term } from '../../shared/model'
import { Modal } from './ui'

/** Says that the tool is independent, where the term's data comes from and what leaves the browser. */
export function AboutDialog({ term, local, close }: { term: Term; local: boolean; close: () => void }) {
  return (
    <Modal title="About this independent student tool" close={close}>
      <div className="dialog-body">
        <p>
          This independent student tool is unaffiliated with the University of North Texas. It cannot
          register you for classes.
        </p>
        <p>
          {term.source} · Snapshot dated {term.collected}.{' '}
          {term.kind === 'synthetic'
            ? 'All sections, availability and instructors in this catalog are fictional.'
            : ''}
        </p>
        <p>
          Selections stay in this browser.{' '}
          {local
            ? 'The scheduler receives temporary references, timing constraints, and preferences. Grade history requests use the course code.'
            : 'The planner sends course selections and preferences to the scheduling service to calculate options.'}
        </p>
        <p>
          Grade history covers selected sections in 2017–18 and 2023–25 when imported. Check the source
          and semester in each course’s grade history.
        </p>
      </div>
    </Modal>
  )
}
