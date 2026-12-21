import { useEffect, useId, useRef, useState } from 'react'
import { Check, ExternalLink, MapPin, Pin, Plus, UsersRound, X } from 'lucide-react'
import type { Course, Coverage, Grades as GradeHistory, History, Plan, Term } from '../../shared/model'
import { api } from '../../shared/api'
import type { Workspace } from './state'
import { changeSection } from './state'
import { creditText } from '../../shared/credits'
import {
  byGrade,
  codeMeaning,
  coverageNote,
  listedCodes,
  newestFirst,
  periodLabel,
  sameSeries,
} from '../../shared/grades'
import { gradeCredit, pages } from '../../shared/site'
import { instructorLabel, labelsFor, listed, semesterRange } from './grades'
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

/**
 * How many of the course's sections the chart is of, and why others are left out. Without a chart
 * the reasons show at once.
 */
function SectionCount({
  note: { graded, left, text, items, ungraded },
  charted,
}: {
  note: NonNullable<ReturnType<typeof coverageNote>>
  charted: boolean
}) {
  const included = graded - left
  const from = `Grades from ${included} ${included === 1 ? 'section' : 'sections'} of this course`
  if (charted && !left) return <p className="coverage">{from}</p>
  const reasons = (
    <>
      {text && <p>{text}</p>}
      {items.length > 0 && (
        <ul>
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
      {ungraded && <p>{ungraded}</p>}
    </>
  )
  if (!charted) return <div className="coverage">{reasons}</div>
  return (
    <details className="coverage">
      <summary>
        {from} · {left} left out
      </summary>
      {reasons}
    </details>
  )
}

type Slot = Pick<History, 'period' | 'source' | 'url' | 'convention'>
const ALL = 'all'

/**
 * Grade outcomes by semester, or all semesters of one source, and recorded instructor. `focus`
 * opens the records of one name, which grade files may spell differently, and takes keyboard focus
 * to say what is shown.
 */
function Distribution({
  records,
  coverage,
  focus = [],
  fictional,
}: {
  records: History[]
  coverage: Coverage[]
  focus?: string[]
  fictional: boolean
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
      '“' + label + '” in ' + listed(periods.filter((p) => recorded(label, p)).map(periodLabel)),
  )
  const note = useRef<HTMLParagraphElement>(null)
  useEffect(() => note.current?.focus(), [])
  const shown = slots.filter((r) => all || r.period === period)
  const sources = shown.filter((r, i) => shown.findIndex((s) => sameSeries(s, r)) === i)
  const semesters = (source: Slot) =>
    semesterRange(shown.filter((r) => sameSeries(r, source)).map((r) => r.period))
  // Releases cover different years, so their semesters tell them apart unless two share them.
  const sourceLabel = (source: Slot) =>
    sources.filter((s) => semesters(s) === semesters(source)).length > 1
      ? [semesters(source), source.source, source.convention].join(' · ')
      : semesters(source)
  const cohort = records.filter((r) => (all || r.period === period) && sameSeries(r, series))
  const labels = [...new Set(cohort.map((r) => r.instructor))]
  const rows = cohort.filter((r) => !name || r.instructor === name)
  const totals = new Map<string, number>()
  for (const row of rows)
    for (const [key, n] of Object.entries(row.counts)) totals.set(key, (totals.get(key) || 0) + n)
  const sample = rows.reduce((sum, r) => sum + r.sample, 0)
  // A chart always has the letters, also those that no student received.
  const codes = [...new Set(['A', 'B', 'C', 'D', 'F', ...totals.keys()])].sort(byGrade)
  const grades = codes.filter((g) => listedCodes.has(g))
  // Codes outside UNT's grading list share one bar, and the note below it names each.
  const others = codes.filter((g) => !listedCodes.has(g))
  const otherCodes = useId()
  // Coverage counts the sections of a whole course, so it does not describe one instructor's grades.
  // Semesters imported before coverage was recorded have none, so a count would leave them out.
  const covered = coverage.filter((c) => (all || c.period === period) && sameSeries(c, series))
  const counted = !name && cohort.every((r) => covered.some((c) => c.period === r.period))
  const sections = counted && coverageNote(covered)
  return (
    <section className="history">
      {following && (
        <p className="note" role="note" tabIndex={-1} ref={note}>
          Grades recorded under the name {where.join(' and ')}.
        </p>
      )}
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
            Years
            <select
              value={sources.findIndex((r) => sameSeries(r, series))}
              onChange={(e) => {
                setSeries(sources[Number(e.target.value)])
                setName('')
              }}
            >
              {sources.map((r, i) => (
                <option key={i} value={i}>
                  {sourceLabel(r)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="span">
          Instructor
          <select value={name} onChange={(e) => setName(e.target.value)}>
            <option value="">All instructors</option>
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
          <h3>
            {sample.toLocaleString()} students{fictional && ' at UNT'} ·{' '}
            {semesterRange(rows.map((r) => r.period))}
          </h3>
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
        <h3>No grades shown for {semesters(series)}</h3>
      )}
      {sections && <SectionCount note={sections} charted={sample > 0} />}
      <a href={pages.gradeData} target="_blank" rel="noreferrer">
        {gradeCredit}
        <ExternalLink />
      </a>
    </section>
  )
}

type Records = { data?: GradeHistory; error?: string; retry: () => void }

function Grades({
  code,
  history,
  focus,
  fictional,
}: {
  code: string
  history: Records
  focus?: string[]
  /** The term is a sample whose courses borrow the codes of real ones, which the records are of. */
  fictional: boolean
}) {
  if (history.error) return <Failure message={history.error} retry={history.retry} />
  if (!history.data) return <p role="status">Loading grade history…</p>
  const { records, coverage } = history.data
  if (!records.length && !coverage.length) return <p>No grade history for {code}.</p>
  return (
    <>
      {fictional && (
        <p className="note">
          Past grades and instructors of the real {code} at UNT. The classes in this sample term are
          fictional.
        </p>
      )}
      <Distribution
        key={focus?.join('\n')}
        records={records}
        coverage={coverage}
        focus={focus}
        fictional={fictional}
      />
    </>
  )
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
  // A course saved from myUNT is already saved and has to be added. A catalog calls that step saving.
  const captured = term.kind === 'public'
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
          {synthetic ? ' · Fictional classes' : ''}
        </p>
        <button className={saved ? 'secondary' : 'primary'} disabled={full} onClick={() => toggle(c)}>
          {saved ? (
            <>
              <Check />
              {captured ? 'Remove from schedule' : 'Remove from saved'}
            </>
          ) : (
            <>
              <Plus />
              {captured ? 'Add to schedule' : 'Save course'}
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
          <Grades code={c.code} history={history} focus={focus} fictional={synthetic} />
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
                : captured
                  ? 'Pin a section to add the course with that section. Add the course to exclude sections.'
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
                              <span>{i.name}</span>
                              <a
                                href={
                                  'https://www.ratemyprofessors.com/search/professors?q=' +
                                  encodeURIComponent(i.name + ' University of North Texas')
                                }
                                target="_blank"
                                rel="noreferrer"
                              >
                                Rate My Professors
                                <span className="visually-hidden">: search for {i.name}</span>
                                <ExternalLink />
                              </a>
                              {matches[n].length > 0 && (
                                <button
                                  className="text"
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
