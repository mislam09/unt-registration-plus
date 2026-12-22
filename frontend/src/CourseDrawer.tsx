import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { Check, ExternalLink, MapPin, Pin, Plus, UsersRound, X } from 'lucide-react'
import type {
  Course,
  Coverage,
  Grades as GradeHistory,
  History,
  Plan,
  Section,
  Term,
} from '../../shared/model'
import type { Workspace } from './state'
import { outsideTerm, undatedSections } from './calendar'
import { creditText } from '../../shared/credits'
import {
  byGrade,
  codeMeaning,
  counted,
  coverageNote,
  formerCodeText,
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
  sameName,
  sharesText,
} from '../../shared/instructors'
import type { InstructorRecord } from '../../shared/instructors'
import type { Share } from '../../shared/grades'
import { seatsAsOf } from './export'
import { instructorLabel, listed, semesterRange } from './grades'
import { instructorsOf, recordOf, shortAverage, summaryText, taughtBy, useRecords } from './records'
import { Failure, Modal, TryAgain, gradesFailure } from './ui'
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

/** An instructor as the course lists them, with the labels that the grade records use for them. */
type Recorded = { name: string; labels: string[] }

/**
 * Grade outcomes by semester, or all semesters of one source, and recorded instructor. `person` opens
 * the records of one instructor and takes keyboard focus to say what is shown, first of all how the
 * records spell the name if they do so differently.
 */
function Distribution({
  records,
  coverage,
  person,
}: {
  records: History[]
  coverage: Coverage[]
  person?: Recorded
}) {
  const focus = person?.labels ?? []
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
  const spellings = focus.map(instructorLabel).filter((label) => label !== person!.name)
  const note = useRef<HTMLParagraphElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const announce = useEffectEvent(() => person && (note.current ?? heading.current)?.focus())
  useEffect(() => void announce(), [])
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
  // A semester can have grades without coverage, so a count would leave it out.
  const covered = coverage.filter((c) => (all || c.period === period) && sameSeries(c, series))
  const wholeCourse = !name && cohort.every((r) => covered.some((c) => c.period === r.period))
  const sections = wholeCourse && coverageNote(covered)
  return (
    <section className="history">
      {following && spellings.length > 0 && (
        <p className="note" role="note" tabIndex={-1} ref={note}>
          Also recorded as {listed(spellings.map((label) => '“' + label + '”'))}.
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
          <h3 tabIndex={-1} ref={heading}>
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
              Other codes:{' '}
              {others
                .map((g) => {
                  const meaning = codeMeaning(g)
                  return g + ' ' + totals.get(g) + (meaning ? ' (' + meaning + ')' : '')
                })
                .join(', ')}
              .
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
  person,
}: {
  code: string
  history?: GradeHistory
  error?: string
  retry: () => void
  person?: Recorded
}) {
  if (error) return <Failure message={gradesFailure(error)} retry={retry} />
  if (!history) return <p role="status">Loading grade history…</p>
  const { records, coverage, formerCode } = history
  if (!records.length && !coverage.length) return <p>No grade history for {code}.</p>
  return (
    <>
      {formerCode && <p className="muted">{formerCodeText(formerCode)}</p>}
      <Distribution key={person?.name} records={records} coverage={coverage} person={person} />
    </>
  )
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
        <a
          href={reviewsUrl(name)}
          target="_blank"
          rel="noreferrer"
          aria-label={'Reviews of ' + name + ' on Rate My Professors'}
        >
          Reviews
          <ExternalLink />
        </a>
      </div>
    </div>
  )
}

/** "section 303", "sections 303 and 304", or "Lab 302 and Lab 303" where the parts of a course have names. */
function sectionNames(sections: Section[]) {
  if (sections.some((s) => s.component !== 'Section'))
    return listed(sections.map((s) => s.component + ' ' + s.number))
  return (sections.length === 1 ? 'section ' : 'sections ') + listed(sections.map((s) => s.number))
}

/** A course with more sections than this can show those of one instructor, or the open ones. */
const listedAtOnce = 8

export function CourseDrawer({
  course: c,
  at,
  saved,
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
  /** The class number of the section to show first, which was selected in the schedule. */
  at?: string
  /** When a course from myUNT was saved, such as "Saved today". */
  saved?: string
  close: () => void
  workspace: Workspace
  /** Pins or excludes a section, or takes that back. */
  mark: (id: string, action: 'pinned' | 'excluded') => void
  /** Adds the course to the schedule, or removes it with an undo. */
  toggle: (c: Course) => void
  plan?: Plan
  term: Term
  /** What adding or removing this course did, while that can be undone. */
  done?: { text: string; undo: () => void }
  returnFocus?: () => HTMLElement | null
}) {
  const [grades, setGrades] = useState(false)
  const [person, setPerson] = useState<Recorded>()
  const records = useRecords([c])
  const history = records.grades(c.code)
  const known = records.of(c.code)
  const added = ws.codes.includes(c.code)
  const full = !added && ws.codes.length >= 10
  const selected = plan?.classes[c.code] || []
  const searched = c.matches.length > 0 && c.matches.length < c.sections.length
  // The place of a section is set when the details open, so that a pin does not move it: first those
  // that are pinned or in the schedule, then the ones that the search found.
  const [places] = useState(
    () =>
      new Map(
        c.sections.map(({ classNumber: id }) => [
          id,
          selected.includes(id) || ws.prefs.pinned.includes(id)
            ? 0
            : searched && c.matches.includes(id)
              ? 1
              : 2,
        ]),
      ),
  )
  const place = (s: Section) => places.get(s.classNumber) ?? 2
  const [instructor, setInstructor] = useState('')
  const [openOnly, setOpenOnly] = useState(false)
  const filter = useRef<HTMLSelectElement>(null)
  const filterable = c.sections.length > listedAtOnce
  const names = known?.instructors.map((record) => record.name) ?? instructorsOf(c)
  // An option saved or removed on another page can take the chosen name away.
  const chosen = filterable ? names.find((name) => sameName(name, instructor)) : undefined
  const sections = c.sections
    .filter((s) => !chosen || s.instructors.some(({ name }) => sameName(name, chosen)))
    .filter((s) => !(filterable && openOnly) || s.status === 'Open')
    .toSorted((a, b) => place(a) - place(b))
  const toggleButton = useRef<HTMLButtonElement>(null)
  const reveal = useEffectEvent(
    () => at && document.getElementById('section-' + at)?.scrollIntoView({ block: 'start' }),
  )
  useEffect(() => void reveal(), [])
  return (
    <Modal title={c.code} drawer close={close} returnFocus={returnFocus}>
      <div className="drawer-title">
        <h3>{c.title}</h3>
        <p>
          {[creditText(c), saved].filter(Boolean).join(' · ')}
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
        <button
          ref={toggleButton}
          className={added ? 'secondary' : 'primary'}
          disabled={full}
          onClick={() => toggle(c)}
        >
          {added ? (
            <>
              <X />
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
        <div className={done && 'done'}>
          <span role="status">{done?.text}</span>
          {done && (
            <button
              className="text"
              onClick={() => {
                // Undo goes with what it takes back, so the focus moves first.
                toggleButton.current?.focus()
                done.undo()
              }}
            >
              Undo
            </button>
          )}
        </div>
      </div>
      <nav className="tabs" aria-label="Course details">
        <button aria-pressed={!grades} onClick={() => setGrades(false)}>
          Sections
        </button>
        <button
          aria-pressed={grades}
          onClick={() => {
            setPerson(undefined)
            setGrades(true)
          }}
        >
          Grade history
        </button>
      </nav>
      {/* Each tab starts at its top. */}
      <div className="dialog-body" key={grades ? 'grades' : 'sections'}>
        {grades ? (
          <Grades
            code={c.code}
            history={history}
            error={records.error}
            retry={records.retry}
            person={person}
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
            <h4 className="sections-title" aria-live={filterable ? 'polite' : undefined}>
              {chosen || (filterable && openOnly) ? sections.length + ' of ' : ''}
              {counted(c.sections.length, 'section')}
            </h4>
            <p className="muted">
              {added
                ? 'Pin a section to keep it in every schedule. Exclude a section to leave it out.'
                : 'Pin a section to add the course with it.'}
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
                {gradesFailure(records.error)}{' '}
                <TryAgain className="text" retry={records.retry}>
                  Try again
                </TryAgain>
              </p>
            )}
            {filterable && (
              <div className="form-grid section-filter">
                <label>
                  Instructor
                  <select
                    ref={filter}
                    value={chosen ?? ''}
                    onChange={(e) => setInstructor(e.target.value)}
                  >
                    <option value="">All instructors</option>
                    {names.map((name) => {
                      const record = recordOf(known, name)
                      return (
                        <option key={name} value={name}>
                          {[name, record && shortAverage(record)].filter(Boolean).join(' · ')}
                        </option>
                      )
                    })}
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={openOnly}
                    onChange={(e) => setOpenOnly(e.target.checked)}
                  />
                  Open only
                </label>
              </div>
            )}
            {!sections.length && (
              <p className="section-row">
                <span>
                  No section matches.{' '}
                  <button
                    className="text"
                    onClick={() => {
                      setInstructor('')
                      setOpenOnly(false)
                      filter.current?.focus()
                    }}
                  >
                    Show all
                  </button>
                </span>
              </p>
            )}
            {sections.map((s) => {
              const id = s.classNumber,
                pinned = ws.prefs.pinned.includes(id),
                excluded = ws.prefs.excluded.includes(id)
              const links = new Set(c.options.filter((o) => o.includes(id)).flat())
              const linked = c.sections.filter((x) => x.classNumber !== id && links.has(x.classNumber))
              const unpinnable = s.timing === 'unknown'
              return (
                <section key={id} id={'section-' + id} className="section-row">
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
                    (searched && c.matches.includes(id))) && (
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
                      {searched && c.matches.includes(id) && <span>Search match</span>}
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
                              setPerson({ name, labels })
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
                  {linked.length > 0 && <small>Goes with {sectionNames(linked)}</small>}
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
