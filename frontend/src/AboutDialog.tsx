import type { Term } from '../../shared/model'
import { contact, issues, pages, repository } from '../../shared/site'
import { version } from '../../shared/version'
import { detailsDate } from './export'
import { Modal } from './ui'

const links = [
  [pages.privacy, 'Privacy policy'],
  [pages.legal, 'Data sources and licenses'],
  [repository, 'Source code'],
  [issues, 'Report a problem'],
  ['mailto:' + contact, contact],
]

/** What the planner does, which release this is, how old the open term is and the public pages. */
export function AboutDialog({ term, local, close }: { term: Term; local: boolean; close: () => void }) {
  return (
    <Modal title="About UNT Registration Plus" close={close}>
      <div className="dialog-body">
        <p>
          UNT Registration Plus shows past grades for myUNT classes, saves the options you choose and
          builds schedules that fit together.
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
            : `${term.label} · Class details last ${local ? 'saved' : 'updated'} ${detailsDate(term)}`}
        </p>
      </div>
    </Modal>
  )
}
