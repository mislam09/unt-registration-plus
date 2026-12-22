import type { Term } from '../../shared/model'
import { contact, issues, pages, repository } from '../../shared/site'
import { version } from '../../shared/version'
import { longDate, savedTimes, updatedDate } from './export'
import { Modal, useResource } from './ui'

const links = [
  [pages.privacy, 'Privacy policy'],
  [pages.legal, 'Data sources and licenses'],
  [repository, 'Source code'],
  [issues, 'Report a problem'],
  ['mailto:' + contact, contact],
]

/** What the planner does, which release this is, how old the open term is and the public pages. */
export function AboutDialog({ term, local, close }: { term: Term; local: boolean; close: () => void }) {
  const saved = useResource(term.id, () => savedTimes(term)).data
  const [newest] = Object.values(saved ?? {})
  const age = local ? newest && 'saved ' + longDate(newest) : 'updated ' + updatedDate(term)
  return (
    <Modal title="About UNT Registration Plus" close={close}>
      <div className="dialog-body">
        <p>
          UNT Registration Plus shows past grades by instructor in myUNT class search, saves the sections
          you choose and builds schedules that fit together.
        </p>
        <ul className="links">
          {links.map(([href, label]) => (
            <li key={href}>
              <a href={href} target="_blank" rel="noreferrer">
                {label}
              </a>
            </li>
          ))}
        </ul>
        <p className="muted">Version {version}</p>
        <p className="muted">
          {term.kind === 'synthetic'
            ? 'The open term is a sample with fictional classes.'
            : [term.label, age && 'Class details last ' + age].filter(Boolean).join(' · ')}
        </p>
      </div>
    </Modal>
  )
}
