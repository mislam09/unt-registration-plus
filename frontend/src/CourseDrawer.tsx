import { useState } from 'react'
import { Check, ExternalLink, MapPin, Pin, Plus, UsersRound, X } from 'lucide-react'
import type { Course, History, Plan, Term } from '../../shared/model'
import { api } from '../../shared/api'
import type { Workspace } from './state'
import { changeSection, toggleCourse } from './state'
import { creditText } from './credits'
import { Failure, Modal, useResource } from './ui'
import { times, instructorNames, knownMode, locations, seatSummary } from './Week'

function Distribution({ records }: { records: History[] }) {
  const periods = [...new Set(records.map((r) => r.period))]
  const [period, setPeriod] = useState(periods[0])
  const [name, setName] = useState('')
  const cohort = records.filter((r) => r.period === period)
  const rows = cohort.filter((r) => !name || r.instructor === name)
  const totals = new Map<string, number>()
  for (const row of rows)
    for (const [key, n] of Object.entries(row.counts)) totals.set(key, (totals.get(key) || 0) + n)
  const sample = rows.reduce((sum, r) => sum + r.sample, 0)
  const grades = [
    'A',
    'B',
    'C',
    'D',
    'F',
    ...[...totals.keys()].filter((g) => !['A', 'B', 'C', 'D', 'F'].includes(g)).sort(),
  ]
  return (
    <section className="history">
      <p className="muted">
        Historical outcomes for {period}. Current sections and instructors may differ.
      </p>
      <div className="form-grid">
        <label>
          Semester
          <select
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value)
              setName('')
            }}
          >
            {periods.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Historical instructor
          <select value={name} onChange={(e) => setName(e.target.value)}>
            <option value="">All listed instructors</option>
            {cohort.map((r) => (
              <option key={r.instructor}>{r.instructor}</option>
            ))}
          </select>
        </label>
      </div>
      <h3>{sample.toLocaleString()} recorded outcomes</h3>
      <div className="bars" aria-label="Distribution of recorded grades">
        {grades.map((g) => {
          const count = totals.get(g) || 0,
            percent = (100 * count) / sample
          return (
            <div className="bar" key={g}>
              <b>{g}</b>
              <div>
                <div style={{ width: percent + '%' }} />
              </div>
              <span>{percent.toFixed(1)}%</span>
              <small>{count}</small>
            </div>
          )
        })}
      </div>
      <p className="muted">
        Includes withdrawals and incomplete grades. Coverage varies by semester. Names are shown as
        recorded and may be shared by different instructors.
      </p>
      <a href={cohort[0].url} target="_blank" rel="noreferrer">
        {cohort[0].source}
        <ExternalLink />
      </a>
    </section>
  )
}

function Grades({ code }: { code: string }) {
  const history = useResource(code, (signal) => api.grades(code, signal))
  if (history.error) return <Failure message={history.error} retry={history.retry} />
  if (!history.data) return <p role="status">Loading grade history…</p>
  if (!history.data.length) return <p>No verified historical grades are available for {code}.</p>
  return <Distribution records={history.data} />
}

export function CourseDrawer({
  course: c,
  close,
  workspace: ws,
  update,
  plan,
  term,
  returnFocus,
}: {
  course: Course
  close: () => void
  workspace: Workspace
  update: (ws: Workspace) => void
  plan?: Plan
  term: Term
  returnFocus?: () => HTMLElement | null
}) {
  const [grades, setGrades] = useState(false)
  const synthetic = term.kind === 'synthetic'
  const saved = ws.codes.includes(c.code)
  const full = !saved && ws.codes.length >= 10
  const selected = plan?.classes[c.code] || []
  const filtered = c.matches.length > 0 && c.matches.length < c.sections.length
  return (
    <Modal title={c.code} drawer close={close} returnFocus={returnFocus}>
      <div className="drawer-title">
        <h3>{c.title}</h3>
        <p>
          {creditText(c)} · {c.options.length} {c.options.length === 1 ? 'option' : 'options'}
          {synthetic ? ' · Synthetic catalog' : ''}
        </p>
        <button
          className={saved ? 'secondary' : 'primary'}
          disabled={full}
          onClick={() => update(toggleCourse(ws, c))}
        >
          {saved ? (
            <>
              <Check />
              Remove from saved
            </>
          ) : (
            <>
              <Plus />
              Save course
            </>
          )}
        </button>
      </div>
      <nav className="tabs" aria-label="Course details">
        <button aria-pressed={!grades} onClick={() => setGrades(false)}>
          Sections
        </button>
        <button aria-pressed={grades} onClick={() => setGrades(true)}>
          Grade history
        </button>
      </nav>
      <div className="dialog-body">
        {grades ? (
          <Grades code={c.code} />
        ) : (
          <>
            {(c.description || c.prerequisites || c.corequisites) && (
              <section className="course-facts" aria-labelledby="course-facts">
                <h4 id="course-facts">About the course</h4>
                {c.description && <p>{c.description}</p>}
                {c.prerequisites && (
                  <p>
                    <b>Prerequisites</b> {c.prerequisites}
                  </p>
                )}
                {c.corequisites && (
                  <p>
                    <b>Corequisites</b> {c.corequisites}
                  </p>
                )}
              </section>
            )}
            <h4 className="sections-title">
              {c.sections.length} {c.sections.length === 1 ? 'section' : 'sections'}
            </h4>
            <p className="muted">
              {saved
                ? 'Pin a section to require it, or exclude it. Pinning an incompatible section replaces the previous pin.'
                : 'Pin a section to save the course with that section. Save the course to exclude sections.'}
            </p>
            {c.sections.map((s) => {
              const id = s.classNumber,
                pinned = ws.prefs.pinned.includes(id),
                excluded = ws.prefs.excluded.includes(id)
              const links = new Set(c.options.filter((o) => o.includes(id)).flat())
              const linked = c.sections.filter((x) => x.classNumber !== id && links.has(x.classNumber))
              return (
                <section key={id} className="section-row">
                  <div className="section-head">
                    <b>
                      {s.component} {s.number}
                    </b>
                    <span>#{id}</span>
                    <strong className={s.status === 'Open' ? 'open' : ''}>{seatSummary(s)}</strong>
                  </div>
                  {(selected.includes(id) ||
                    pinned ||
                    excluded ||
                    (filtered && c.matches.includes(id))) && (
                    <div className="match">
                      {selected.includes(id) && (
                        <span>
                          <Check />
                          In this schedule
                        </span>
                      )}
                      {pinned && (
                        <span>
                          <Pin />
                          Pinned
                        </span>
                      )}
                      {excluded && (
                        <span className="excluded">
                          <X />
                          Excluded
                        </span>
                      )}
                      {filtered && c.matches.includes(id) && <span>Search match</span>}
                    </div>
                  )}
                  <strong>{times(s, term)}</strong>
                  <div className="fact">
                    <MapPin />
                    {locations(s)}
                    {s.meetings.length > 0
                      ? ' · ' + (knownMode(s) || 'Instruction mode unconfirmed')
                      : ''}
                  </div>
                  <div className="fact">
                    <UsersRound />
                    {!synthetic && s.instructors.length
                      ? s.instructors.map((i) => (
                          <a
                            href={
                              'https://www.ratemyprofessors.com/search/professors?q=' +
                              encodeURIComponent(i.name + ' University of North Texas')
                            }
                            target="_blank"
                            rel="noreferrer"
                            key={i.id}
                          >
                            {i.name}
                            <ExternalLink />
                          </a>
                        ))
                      : instructorNames(s)}
                  </div>
                  {linked.length > 0 && (
                    <small>
                      Linked with {linked.map((x) => x.component + ' ' + x.number).join(', ')}
                    </small>
                  )}
                  <div className="section-actions">
                    <button
                      className="secondary"
                      aria-pressed={pinned}
                      disabled={full || s.timing === 'unknown'}
                      aria-label={'Pin section ' + s.number}
                      onClick={() => update(changeSection(ws, c, id, 'pinned'))}
                    >
                      <Pin />
                      Pin
                    </button>
                    <button
                      aria-pressed={excluded}
                      disabled={!saved}
                      aria-label={'Exclude section ' + s.number}
                      onClick={() => update(changeSection(ws, c, id, 'excluded'))}
                    >
                      <X />
                      Exclude
                    </button>
                  </div>
                </section>
              )
            })}
          </>
        )}
      </div>
    </Modal>
  )
}
