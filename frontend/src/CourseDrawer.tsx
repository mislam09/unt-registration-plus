import { useEffect, useId, useRef, useState } from 'react'
import { Check, ExternalLink, MapPin, Pin, Plus, UsersRound, X } from 'lucide-react'
import type { Course, Coverage, Grades as GradeHistory, History, Plan, Term } from '../../shared/model'
import type { Workspace } from './state'
import { outsideTerm, undatedSections } from './calendar'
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
import { classSearch, gradeCredit, pages } from '../../shared/site'
import {
  averageGpa,
  barShares,
  gpaText,
  instructorText,
  recordedAs,
  reviewsUrl,
  sharesText,
} from '../../shared/instructors'
import type { InstructorRecord } from '../../shared/instructors'
import type { Share } from '../../shared/grades'
import { seatsAsOf } from './export'
import { instructorLabel, listed, semesterRange } from './grades'
import { optionCount } from './listings'
import { instructorsOf, recordOf, summaryText, taughtBy, useRecords } from './records'
import { Failure, Modal, TryAgain, beside } from './ui'
import { OwnDates, StartedFlag, times, knownMode, locations, seatSummary } from './Week'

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
  const average = averageGpa(Object.fromEntries(totals))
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
            {sample.toLocaleString()} students · {semesterRange(rows.map((r) => r.period))}
          </h3>
          {average !== null && (
            <p className="average">
              Average GPA <b>{gpaText(average)}</b>
            </p>
          )}
          <div className="bars" role="group" aria-label="Grades">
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

function Grades({
  code,
  history,
  error,
  retry,
  focus,
}: {
  code: string
  history?: GradeHistory
  error?: string
  retry: () => void
  focus?: string[]
}) {
  if (error) return <Failure message={error} retry={retry} />
  if (!history) return <p role="status">Loading grade history…</p>
  const { records, coverage } = history
  if (!records.length && !coverage.length) return <p>No grade history for {code}.</p>
  return <Distribution key={focus?.join('\n')} records={records} coverage={coverage} focus={focus} />
}

/**
 * A grade spread in one line: A, B, C, D, F, W and all other codes together. Each part wide enough
 * names its grade, and the label gives every percentage.
 */
function Spread({ shares }: { shares: Share[] }) {
  const text = sharesText(shares)
  return (
    <span className="spread" role="img" aria-label={text} title={text}>
      {barShares(shares).map(
        ([grade, percent]) =>
          percent > 0 && (
            <span key={grade} className={'grade-' + grade.toLowerCase()} style={{ flexGrow: percent }}>
              {percent >= 8 && grade !== 'Other' && grade}
            </span>
          ),
      )}
    </span>
  )
}

/**
 * One instructor of a section with the grades recorded under the name. `matches` are the labels the
 * records use for it. An instructor new to the course has the records of other courses instead.
 */
function SectionInstructor({
  name,
  record,
  loading,
  matches,
  showGrades,
}: {
  name: string
  record?: InstructorRecord
  loading: boolean
  matches: string[]
  showGrades: (labels: string[]) => void
}) {
  const others = record?.elsewhere?.courses ?? []
  const text = !record
    ? loading && 'Loading grades…'
    : record.here
      ? summaryText(record.here)
      : instructorText(record)
  return (
    <div className="instructor">
      <span>{name}</span>
      {others.length > 0 ? (
        <details>
          <summary>{text}</summary>
          <ul>
            {others.map((course) => (
              <li key={course.code}>
                <b>{course.code}</b> {course.title}
                <small>{summaryText(course)}</small>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        text && <p>{text}</p>
      )}
      {record?.here && <Spread shares={record.here.shares} />}
      <div className="instructor-links">
        {matches.length > 0 && (
          <button className="text" onClick={() => showGrades(matches)}>
            Grades by semester
            <span className="visually-hidden"> for {name}</span>
          </button>
        )}
        <a href={reviewsUrl(name)} target="_blank" rel="noreferrer">
          Rate My Professors
          <span className="visually-hidden">: search for {name}</span>
          <ExternalLink />
        </a>
      </div>
    </div>
  )
}

export function CourseDrawer({
  course: c,
  close,
  workspace: ws,
  mark,
  toggle,
  plan,
  term,
  done,
  returnFocus,
}: {
  course: Course
  close: () => void
  workspace: Workspace
  /** Pins or excludes a section, or takes that back. */
  mark: (id: string, action: 'pinned' | 'excluded') => void
  /** Adds the course to the schedule, or removes it with an undo. */
  toggle: (c: Course) => void
  plan?: Plan
  term: Term
  /** What adding or removing this course did, while that can be undone. */
  done?: string
  returnFocus?: () => HTMLElement | null
}) {
  const [grades, setGrades] = useState(false)
  const [focus, setFocus] = useState<string[]>()
  const records = useRecords([c])
  const history = records.grades(c.code)
  const known = records.of(c.code)
  const added = ws.codes.includes(c.code)
  const full = !added && ws.codes.length >= 10
  const selected = plan?.classes[c.code] || []
  const filtered = c.matches.length > 0 && c.matches.length < c.sections.length
  return (
    <Modal title={c.code} drawer close={close} returnFocus={returnFocus}>
      <div className="drawer-title">
        <h3>{c.title}</h3>
        <p>
          {creditText(c)} · {optionCount(c, term)}
          {c.credits == null && term.kind === 'public' && (
            <>
              <br />
              To add them, open Course Information on this course’s myUNT page.
            </>
          )}
        </p>
        {/* It stands above the part that scrolls, so that no count of seats is without its day. */}
        {term.kind !== 'public' && (
          <p className="seats-date">
            {seatsAsOf(term)} ·{' '}
            <a href={classSearch} target="_blank" rel="noreferrer">
              Check myUNT
            </a>
          </p>
        )}
        <button className={added ? 'secondary' : 'primary'} disabled={full} onClick={() => toggle(c)}>
          {added ? (
            <>
              <Check />
              Remove from schedule
            </>
          ) : (
            <>
              <Plus />
              Add to schedule
            </>
          )}
        </button>
        {/* The page's own status is inert while these details are open, so they announce what a
            change made here did. */}
        <div role="status" className="removed">
          {done}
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
          <Grades
            code={c.code}
            history={history}
            error={records.error}
            retry={records.retry}
            focus={focus}
          />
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
              {added
                ? 'Pin a section to require it, or exclude it. Pinning an incompatible section replaces the previous pin.'
                : 'Pin a section to add the course with that section. Add the course to exclude sections.'}
            </p>
            {known?.course && (
              <div className="whole-course">
                <b>Whole course</b>
                <p>{summaryText(known.course)}</p>
                <Spread shares={known.course.shares} />
              </div>
            )}
            {records.error && (
              <p role="status" className="warning">
                Grades did not load. {beside(records.error)}{' '}
                <TryAgain className="text" retry={records.retry}>
                  Try again
                </TryAgain>
              </p>
            )}
            {c.sections.map((s) => {
              const id = s.classNumber,
                pinned = ws.prefs.pinned.includes(id),
                excluded = ws.prefs.excluded.includes(id)
              const links = new Set(c.options.filter((o) => o.includes(id)).flat())
              const linked = c.sections.filter((x) => x.classNumber !== id && links.has(x.classNumber))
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
                  <strong>
                    {times(s, term)} <StartedFlag section={s} term={term} />
                  </strong>
                  <OwnDates items={undatedSections([{ course: c, section: s, color: 0 }])} />
                  {outsideTerm(s, term) &&
                    !pinned &&
                    !excluded &&
                    c.sections.some((other) => !outsideTerm(other, term)) && (
                      <p className="muted">
                        {s.ends! < term.starts ? 'Before' : 'After'} the term. Schedules use it only when
                        you pin it.
                      </p>
                    )}
                  <div className="fact">
                    <MapPin />
                    <span>
                      {locations(s)}
                      {s.meetings.length > 0 && knownMode(s) && ' · ' + knownMode(s)}
                    </span>
                  </div>
                  <div className="fact">
                    <UsersRound />
                    {s.instructors.length ? (
                      <div className="instructors">
                        {s.instructors.map(({ id, name }) => (
                          <SectionInstructor
                            key={id}
                            name={name}
                            record={recordOf(known, name)}
                            loading={records.loading}
                            matches={history ? recordedAs(name, history.records, instructorsOf(c)) : []}
                            showGrades={(labels) => {
                              setFocus(labels)
                              setGrades(true)
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <span>{taughtBy(c.code, [s])}</span>
                    )}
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
                      Its time is not announced yet, so it cannot be pinned.
                    </small>
                  )}
                  <div className="section-actions">
                    <button
                      className="secondary"
                      aria-pressed={pinned}
                      disabled={full || unpinnable}
                      aria-label={'Pin section ' + s.number}
                      aria-describedby={unpinnable ? 'pin-note-' + id : undefined}
                      onClick={() => mark(id, 'pinned')}
                    >
                      <Pin />
                      Pin
                    </button>
                    <button
                      aria-pressed={excluded}
                      disabled={!added}
                      aria-label={'Exclude section ' + s.number}
                      onClick={() => mark(id, 'excluded')}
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
