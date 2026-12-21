import { useEffect, useId, useRef, useState } from 'react'
import { Check, ExternalLink, MapPin, Pin, Plus, UsersRound, X } from 'lucide-react'
import type { Course, Coverage, Grades as GradeHistory, History, Plan, Term } from '../../shared/model'
import { api } from '../../shared/api'
import type { Workspace } from './state'
import { changeSection } from './state'
import { creditText } from '../../shared/credits'
import {
  codeMeaning,
  coverageNote,
  listedCodes,
  newestFirst,
  sameSeries,
  sourceLink,
  underFive,
} from '../../shared/grades'
import { instructorLabel, labelsFor, listed, periodLabel } from './grades'
import { Failure, Modal, useResource } from './ui'
import { times, instructorNames, knownMode, locations, seatSummary } from './Week'

/** One grade code's share of the outcomes. A group of codes is named for assistive technology. */
function Bar({
  label,
  count,
  sample,
  group,
  details,
}: {
  label: string
  count: number
  sample: number
  group?: string
  details?: string
}) {
  const percent = (100 * count) / sample
  return (
    <div className="bar" role={group && 'group'} aria-label={group} aria-describedby={details}>
      <b>{label}</b>
      <div>
        <div style={{ width: percent + '%' }} />
      </div>
      <span>{percent.toFixed(1)}%</span>
      <small>{count}</small>
    </div>
  )
}

type Slot = Pick<History, 'period' | 'source' | 'url' | 'convention'>
const ALL = 'all'

/**
 * Grade outcomes by semester, or all semesters of one source, and recorded instructor, with the
 * sections the import left out. `focus` opens the records of one name, which grade files may
 * spell differently, and takes keyboard focus to say what is shown.
 */
function Distribution({
  records,
  coverage,
  focus = [],
}: {
  records: History[]
  coverage: Coverage[]
  focus?: string[]
}) {
  // A semester can have coverage and no records when every section was left out.
  const slots: Slot[] = [...records, ...coverage]
  const periods = [...new Set(slots.map((r) => r.period))].sort(newestFirst)
  const recorded = (label: string, p: string) =>
    records.some((r) => r.period === p && r.instructor === label)
  const spelling = (p: string) => focus.find((label) => recorded(label, p))
  const seriesFor = (p: string, label?: string): Slot =>
    records.find((r) => r.period === p && r.instructor === label) ?? slots.find((r) => r.period === p)!
  const [series, setSeries] = useState(() => {
    const initial = periods.find(spelling) ?? periods[0]
    return seriesFor(initial, spelling(initial))
  })
  const [all, setAll] = useState(false)
  const period = series.period
  const [name, setName] = useState(() => spelling(period) ?? '')
  const following = focus.includes(name)
  const where = focus.map(
    (label) =>
      '“' + label + '” for ' + listed(periods.filter((p) => recorded(label, p)).map(periodLabel)),
  )
  const note = useRef<HTMLParagraphElement>(null)
  useEffect(() => note.current?.focus(), [])
  const shown = (r: Slot) => all || r.period === period
  const sources = slots.filter(shown).filter((r, i, a) => a.findIndex((s) => sameSeries(s, r)) === i)
  const cohort = records.filter((r) => shown(r) && sameSeries(r, series))
  const labels = [...new Set(cohort.map((r) => r.instructor))]
  const inSeries = periods.filter((p) => slots.some((r) => r.period === p && sameSeries(r, series)))
  const [newest, oldest] = [inSeries[0], inSeries.at(-1)!]
  const range = all && newest !== oldest
  const span = range
    ? periodLabel(oldest) + ' to ' + periodLabel(newest)
    : periodLabel(all ? newest : period)
  const link = sourceLink(series.url)
  const rows = cohort.filter((r) => !name || r.instructor === name)
  const totals = new Map<string, number>()
  for (const row of rows)
    for (const [key, n] of Object.entries(row.counts)) totals.set(key, (totals.get(key) || 0) + n)
  const sample = rows.reduce((sum, r) => sum + r.sample, 0)
  const letters = ['A', 'B', 'C', 'D', 'F']
  const codes = [...totals.keys()]
  const grades = [...letters, ...codes.filter((g) => listedCodes.has(g) && !letters.includes(g)).sort()]
  // Codes outside UNT's grading list share one bar, and the note below it names each.
  const others = codes.filter((g) => !listedCodes.has(g)).sort()
  const otherCodes = useId()
  // Coverage counts the course's sections, whichever instructor is chosen.
  const covered = coverage.filter((c) => shown(c) && sameSeries(c, series))
  const left = coverageNote(covered)
  const unrecorded = (all ? inSeries : [period]).filter(
    (p) => cohort.some((r) => r.period === p) && !covered.some((c) => c.period === p),
  )
  const coverageTitle = useId()
  return (
    <section className="history">
      {following && (
        <p className="name-note" role="note" tabIndex={-1} ref={note}>
          Grades are recorded under {where.join(' and under ')}. The counts below cover the chosen
          {all ? ' semesters' : ' semester'}. The match is by name only, so these records may belong to a
          different person.
        </p>
      )}
      <p className="muted">
        Historical outcomes for {span}
        {range ? ' combined' : ''}. Current sections and instructors may differ.
      </p>
      <div className="form-grid">
        <label className="span">
          Semester
          <select
            value={all ? ALL : period}
            onChange={(e) => {
              const next = e.target.value
              if (next === ALL) {
                const has = (label: string) =>
                  records.some((r) => sameSeries(r, series) && r.instructor === label)
                setAll(true)
                setName((following ? focus.find(has) : has(name) && name) || '')
                return
              }
              const label = following ? spelling(next) : recorded(name, next) ? name : ''
              setAll(false)
              setSeries(seriesFor(next, label))
              setName(label ?? '')
            }}
          >
            <option value={ALL}>All semesters</option>
            {periods.map((p) => (
              <option key={p} value={p}>
                {periodLabel(p)}
              </option>
            ))}
          </select>
        </label>
        {sources.length > 1 && (
          <label className="span">
            Grade source
            <select
              value={sources.findIndex((r) => sameSeries(r, series))}
              onChange={(e) => {
                setSeries(sources[Number(e.target.value)])
                setName('')
              }}
            >
              {sources.map((r, i) => (
                <option key={i} value={i}>
                  {r.source} · {r.convention}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="span">
          Historical instructor
          <select value={name} onChange={(e) => setName(e.target.value)}>
            <option value="">All listed instructors</option>
            {labels.map((label) => (
              <option key={label} value={label}>
                {instructorLabel(label)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {sample ? (
        <>
          <h3>{sample.toLocaleString()} recorded outcomes</h3>
          <div className="bars" aria-label="Distribution of recorded grades">
            {grades.map((g) => (
              <Bar key={g} label={g} count={totals.get(g) || 0} sample={sample} />
            ))}
            {others.length > 0 && (
              <Bar
                label="Other"
                count={others.reduce((n, g) => n + totals.get(g)!, 0)}
                sample={sample}
                group="Other codes"
                details={otherCodes}
              />
            )}
          </div>
          {others.length > 0 && (
            <p className="muted" id={otherCodes}>
              Other codes: {others.map((g) => `${g} ${totals.get(g)} (${codeMeaning(g)})`).join(', ')}.
            </p>
          )}
        </>
      ) : (
        <h3>No recorded outcomes shown</h3>
      )}
      {(left || unrecorded.length > 0) && (
        <section className="coverage" aria-labelledby={coverageTitle}>
          <h4 id={coverageTitle}>
            Course sections {range ? 'from' : 'in'} {span}
          </h4>
          {left?.text && <p>{left.text}</p>}
          {left && left.items.length > 0 && (
            <ul>
              {left.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          {left?.ungraded && <p>{left.ungraded}</p>}
          {unrecorded.length > 0 && (
            <p>
              No count of left-out sections was recorded for {listed(unrecorded.map(periodLabel))}
              {left && `, so the counts above do not cover ${unrecorded.length === 1 ? 'it' : 'them'}`}.
            </p>
          )}
          <p>{underFive}</p>
        </section>
      )}
      <p className="muted">
        Includes withdrawals, incomplete grades and other codes as released. Names are shown as recorded
        and may be shared by different instructors.
      </p>
      {link ? (
        <a href={link} target="_blank" rel="noreferrer">
          {series.source}
          <ExternalLink />
        </a>
      ) : (
        series.source
      )}
    </section>
  )
}

type Records = { data?: GradeHistory; error?: string; retry: () => void }

function Grades({ code, history, focus }: { code: string; history: Records; focus?: string[] }) {
  if (history.error) return <Failure message={history.error} retry={history.retry} />
  if (!history.data) return <p role="status">Loading grade history…</p>
  const { records, coverage } = history.data
  if (!records.length && !coverage.length)
    return (
      <>
        <p>No verified historical grades are available for {code}.</p>
        <p>{underFive}</p>
      </>
    )
  return <Distribution key={focus?.join('\n')} records={records} coverage={coverage} focus={focus} />
}

export function CourseDrawer({
  course: c,
  close,
  workspace: ws,
  update,
  toggle,
  plan,
  term,
  removal,
  returnFocus,
}: {
  course: Course
  close: () => void
  workspace: Workspace
  update: (ws: Workspace) => void
  /** Saves the course, or removes it with an undo. */
  toggle: (c: Course) => void
  plan?: Plan
  term: Term
  /** What removing this course undid, while its removal can be undone. */
  removal?: string
  returnFocus?: () => HTMLElement | null
}) {
  const [grades, setGrades] = useState(false)
  const [focus, setFocus] = useState<string[]>()
  const synthetic = term.kind === 'synthetic'
  // Real terms load grade labels with the sections to offer exact instructor name matches.
  const history = useResource(c.code, (signal) => api.grades(c.code, signal), 0, grades || !synthetic)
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
        <button className={saved ? 'secondary' : 'primary'} disabled={full} onClick={() => toggle(c)}>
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
        {/* The page's own status is inert while these details are open, so they announce a
            removal made here. */}
        <div role="status" className="removed">
          {removal}
        </div>
      </div>
      <nav className="tabs" aria-label="Course details">
        <button aria-pressed={!grades} onClick={() => setGrades(false)}>
          Sections
        </button>
        <button
          aria-pressed={grades}
          onClick={() => {
            setFocus(undefined)
            setGrades(true)
          }}
        >
          Grade history
        </button>
      </nav>
      <div className="dialog-body">
        {grades ? (
          <Grades code={c.code} history={history} focus={focus} />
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
              const records = synthetic ? undefined : history.data?.records
              const matches = s.instructors.map((i) => (records ? labelsFor(i.name, records) : []))
              const note = 'name-match-' + id
              const unpinnable = s.timing === 'unknown'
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
                  <div className="fact people">
                    <UsersRound />
                    <span className="instructors">
                      {!synthetic && s.instructors.length
                        ? s.instructors.map((i, n) => (
                            <span key={i.id} className="instructor">
                              <a
                                href={
                                  'https://www.ratemyprofessors.com/search/professors?q=' +
                                  encodeURIComponent(i.name + ' University of North Texas')
                                }
                                target="_blank"
                                rel="noreferrer"
                              >
                                {i.name}
                                <ExternalLink />
                              </a>
                              {matches[n].length > 0 && (
                                <button
                                  className="text"
                                  aria-describedby={note}
                                  onClick={() => {
                                    setFocus(matches[n])
                                    setGrades(true)
                                  }}
                                >
                                  Grade history under this name
                                  <span className="visually-hidden">({i.name})</span>
                                </button>
                              )}
                            </span>
                          ))
                        : instructorNames(s)}
                    </span>
                  </div>
                  {matches.some((labels) => labels.length > 0) && (
                    <small id={note}>
                      Past grades matched by name only. They may belong to a different person.
                    </small>
                  )}
                  {s.requirements && (
                    <p className="requirement">
                      <b>Section requirements</b> {s.requirements}
                    </p>
                  )}
                  {linked.length > 0 && (
                    <small>
                      Linked with {linked.map((x) => x.component + ' ' + x.number).join(', ')}
                    </small>
                  )}
                  {unpinnable && (
                    <small id={'pin-note-' + id}>
                      Schedules leave out sections without confirmed times, so this one cannot be pinned.
                    </small>
                  )}
                  <div className="section-actions">
                    <button
                      className="secondary"
                      aria-pressed={pinned}
                      disabled={full || unpinnable}
                      aria-label={'Pin section ' + s.number}
                      aria-describedby={unpinnable ? 'pin-note-' + id : undefined}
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
