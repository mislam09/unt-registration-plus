import { useRef, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  SlidersHorizontal,
  X,
  Trash2,
} from 'lucide-react'
import { api } from '../../shared/api'
import { campusNames, filterLocal } from '../../shared/public'
import type { Course, CourseGrades, Filters, Term } from '../../shared/model'
import { days, timeValue, toMinutes } from './calendar'
import { creditText } from '../../shared/credits'
import { classSearch, pages } from '../../shared/site'
import { seatsAsOf } from './export'
import { leftOut, optionCount, savedDate } from './listings'
import type { Listings } from './listings'
import { instructorsInShort, instructorsOf, shortAverage, useRecords, useSummaries } from './records'
import { averageText, totals } from '../../shared/instructors'
import type { InstructorRecord } from '../../shared/instructors'
import { counted } from '../../shared/grades'
import { Failure, Modal, TryAgain, beside, useResource } from './ui'

type PanelProps = {
  local?: Listings
  term: Term
  codes: string[]
  colors: Record<string, number>
  /** How many more courses the schedule takes. */
  room: number
  saved: Course[]
  savedState: { loading: boolean; error?: string; retry: () => void }
  optional: string[]
  toggleOptional: (code: string) => void
  toggle: (c: Course) => void
  /** Courses saved from myUNT that are not on the schedule. */
  unplanned: string[]
  addUnplanned: () => void
  open: (c: Course) => void
  /** Whether schedules use only open sections, and the way to that preference. */
  openOnly: boolean
  editOpenOnly: () => void
  reset: () => void
  selected: boolean
  setSelected: (show: boolean) => void
}

function FilterDialog({
  filters,
  close,
  apply,
}: {
  filters: Filters
  close: () => void
  apply: (filters: Filters) => void
}) {
  const [form, setForm] = useState(filters)
  function field(key: keyof Filters) {
    return {
      value: form[key] ?? '',
      onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
    }
  }
  const invalid = !!(form.from && form.to && +form.from >= +form.to)
  return (
    <Modal title="Filter courses" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          apply(form)
          close()
        }}
      >
        <div className="dialog-body form-grid">
          <label>
            Subject
            <input
              placeholder="Any subject"
              pattern="[A-Za-z]{2,8}"
              title="Letters only, such as CSCE"
              {...field('subject')}
            />
          </label>
          <label>
            Credits
            <input type="number" min={0} max={30} step={0.5} placeholder="Any" {...field('credits')} />
          </label>
          <label>
            Instructor
            <input placeholder="Any instructor" maxLength={80} {...field('instructor')} />
          </label>
          <label>
            Availability
            <select {...field('status')}>
              <option value="">Any status</option>
              {['Open', 'Closed', 'Waitlist', 'Unknown'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Campus
            <input list="campuses" placeholder="Any campus" {...field('campus')} />
            <datalist id="campuses">
              {campusNames.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </datalist>
          </label>
          <label>
            Instruction
            <input list="modes" placeholder="Any method" {...field('mode')} />
            <datalist id="modes">
              <option>In person</option>
              <option>Hybrid</option>
              <option>Online</option>
            </datalist>
          </label>
          <label className="span">
            Meeting day
            <select {...field('day')}>
              <option value="">Any day</option>
              {days.map((day, i) => (
                <option key={day} value={i + 1}>
                  {day}
                </option>
              ))}
            </select>
          </label>
          {(['from', 'to'] as const).map((k) => (
            <label key={k}>
              {k === 'from' ? 'Starts at or after' : 'Ends at or before'}
              <input
                type="time"
                value={form[k] ? timeValue(+form[k]) : ''}
                onChange={(e) =>
                  setForm({ ...form, [k]: e.target.value ? String(toMinutes(e.target.value)) : '' })
                }
              />
            </label>
          ))}
          {invalid && (
            <p className="span warning" role="alert">
              The end time must be after the start time.
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={() => setForm({ q: filters.q })}>
            Clear filters
          </button>
          <button className="primary" disabled={invalid}>
            Apply filters
          </button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * How many instructors a course names in the list before the line that counts the others, which its
 * details name. A single other takes that line itself.
 */
const namedInstructors = 3

/**
 * The instructors of a course's sections with their averages, the highest first. Until those have
 * loaded, the names keep the room for them. Records of only some instructors leave the others to the
 * line that counts them.
 */
function Instructors({ course, records }: { course: Course; records?: InstructorRecord[] }) {
  const all = instructorsOf(course)
  if (!all.length) return null
  const named = all.length === namedInstructors + 1 ? all.length : namedInstructors
  const shown = (records?.map((record) => record.name) ?? all).slice(0, named)
  const others = all.length - shown.length
  return (
    <small className="staff">
      <span className="visually-hidden">Instructors: </span>
      {shown.map((name) => {
        const record = records?.find((record) => record.name === name)
        return (
          <span key={name}>
            {name} {record ? <b>{shortAverage(record)}</b> : <b aria-hidden="true">&nbsp;</b>}
          </span>
        )
      })}
      {others > 0 && <span>{shown.length ? others + ' more' : counted(others, 'instructor')}</span>}
    </small>
  )
}

/** The average of all past classes of a course. The line keeps its room until that is known. */
function PastGrades({ grades }: { grades?: CourseGrades | null }) {
  if (grades === undefined) return <small>&nbsp;</small>
  if (!grades) return <small>No grades yet</small>
  const [average] = averageText(totals([grades])).split(' · ')
  return (
    <small className="past-grades">
      Past grades <b>{average}</b>
    </small>
  )
}

export function Discovery({
  local,
  term,
  codes,
  colors,
  room,
  saved,
  savedState,
  optional,
  toggleOptional,
  toggle,
  unplanned,
  addUnplanned,
  open,
  openOnly,
  editOpenOnly,
  reset,
  selected,
  setSelected,
}: PanelProps) {
  const [filters, setFilters] = useState<Filters>({})
  const [offset, setOffset] = useState(0)
  const [filtering, setFiltering] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const query = useResource(
    JSON.stringify([term.id, local?.contents, filters, offset]),
    (signal) =>
      local
        ? Promise.resolve(filterLocal(local.courses, filters, offset))
        : api.search(term.id, filters, offset, signal),
    170,
  )
  const count = Object.entries(filters).filter(([key, v]) => key !== 'q' && v).length
  const courses = selected ? saved : query.data?.items || []
  // A catalog has many courses, so those outside the plan show what the summaries say of instructors.
  const complete = courses.filter((c) => local || codes.includes(c.code))
  const records = useRecords(complete)
  const summaries = useSummaries(local ? [] : courses.map((c) => c.code))
  const gradesError = records.error || summaries.error
  function recordsOf(course: Course) {
    if (complete.includes(course)) return records.of(course.code)?.instructors
    const summary = summaries.of(course.code)
    return summary === undefined ? undefined : instructorsInShort(course, summary)
  }
  function change(next: Filters) {
    setFilters(next)
    setOffset(0)
    list.current?.scrollTo(0, 0)
  }
  return (
    <aside className="discovery" aria-label="Courses">
      <nav className="tabs" aria-label="Course lists">
        <button aria-pressed={!selected} onClick={() => setSelected(false)}>
          {local ? 'From myUNT' : 'Explore'}
        </button>
        <button aria-pressed={selected} onClick={() => setSelected(true)}>
          My courses <span>{codes.length}</span>
        </button>
      </nav>
      {selected ? (
        <div className="saved-head">
          <b>My courses</b>
          {codes.length > 0 && (
            <button className="text" onClick={reset}>
              <Trash2 />
              Clear all
            </button>
          )}
          {codes.length > 1 && (
            <small>Schedules include every course unless you mark it optional.</small>
          )}
        </div>
      ) : (
        <div className="search-panel">
          <label className="search">
            <Search />
            <input
              aria-label="Find courses"
              placeholder="Course, class number or instructor"
              maxLength={80}
              value={filters.q || ''}
              onChange={(e) => change({ ...filters, q: e.target.value })}
            />
            {filters.q && (
              <button
                aria-label="Clear search"
                className="icon"
                onClick={() => change({ ...filters, q: '' })}
              >
                <X />
              </button>
            )}
          </label>
          <div className="filter-row">
            <button
              className={'secondary' + (count ? ' active' : '')}
              onClick={() => setFiltering(true)}
            >
              <SlidersHorizontal />
              Filters {count > 0 && '(' + count + ')'}
            </button>
            <label className="check">
              <input
                type="checkbox"
                checked={filters.status === 'Open'}
                onChange={(e) => change({ ...filters, status: e.target.checked ? 'Open' : '' })}
              />{' '}
              Open only
            </label>
          </div>
        </div>
      )}
      {unplanned.length > 1 && room > 0 && (
        <div className="unplanned">
          <span>{unplanned.length} saved courses to add</span>
          <button className="text" onClick={addUnplanned}>
            <Plus />
            {unplanned.length <= room ? 'Add all' : 'Add ' + room}
          </button>
        </div>
      )}
      <div className="course-list" ref={list}>
        {!selected && query.loading && (
          <div className="hint" role="status">
            Finding courses…
          </div>
        )}
        {!selected && query.error && <Failure message={query.error} retry={query.retry} />}
        {selected && savedState.loading && codes.length > 0 && (
          <div className="hint" role="status">
            Loading your courses…
          </div>
        )}
        {selected && savedState.error && <Failure message={savedState.error} retry={savedState.retry} />}
        {!courses.length && (selected ? !codes.length : query.data) && (
          <div className="hint">
            <strong>{selected ? 'No courses added' : 'No courses found'}</strong>
            <p>
              {!selected
                ? (term.scope ? 'The planner covers ' + term.scope + '. ' : '') +
                  'Try a different course code or clear your filters.'
                : local
                  ? 'Add a course you saved from myUNT to your schedule.'
                  : 'Explore the catalog and add a course to your schedule.'}
            </p>
            <button
              className="secondary"
              onClick={() => {
                change({})
                setSelected(false)
              }}
            >
              {selected ? 'Explore courses' : 'Reset search'}
            </button>
            {!selected && !local && (
              <p>
                The <a href={pages.home}>Chrome extension</a> plans any other UNT class.
              </p>
            )}
          </div>
        )}
        {gradesError && (
          <p className="hint grades-failed" role="status">
            Grades did not load. {beside(gradesError)}{' '}
            <TryAgain
              className="text"
              retry={() => {
                if (records.error) records.retry()
                if (summaries.error) summaries.retry()
              }}
            >
              Try again
            </TryAgain>
          </p>
        )}
        {courses.map((c) => {
          const added = codes.includes(c.code)
          const matching = c.matches.length
            ? c.sections.filter((s) => c.matches.includes(s.classNumber))
            : c.sections
          const openCount = matching.filter((s) => s.status === 'Open').length
          const age = local && savedDate(local.savedAt[c.code])
          const missing = local && added && openOnly && leftOut(c)
          return (
            <div
              className={'course-row' + (added ? ' c' + colors[c.code] : '')}
              data-course={c.code}
              key={c.code}
            >
              <button className="course-link" onClick={() => open(c)}>
                <strong>
                  {added && <i />}
                  {c.code}
                </strong>
                <span>{c.title}</span>
                <small>
                  {creditText(c)} <span>·</span>{' '}
                  {openCount
                    ? openCount + ' open ' + (openCount === 1 ? 'section' : 'sections')
                    : 'No open sections'}
                </small>
                {age && (
                  <small>
                    {optionCount(c, term)} <span>·</span>{' '}
                    <span className={age.old ? 'saved-date old' : 'saved-date'}>{age.text}</span>
                  </small>
                )}
                {!local && <PastGrades grades={summaries.of(c.code)} />}
                <Instructors course={c} records={recordsOf(c)} />
              </button>
              {selected && added && codes.length > 1 && (
                <label className="check optional">
                  <input
                    type="checkbox"
                    checked={optional.includes(c.code)}
                    onChange={() => toggleOptional(c.code)}
                  />
                  Optional<span className="visually-hidden"> {c.code}</span>
                </label>
              )}
              <button
                className={'add icon' + (added ? ' included' : '')}
                aria-label={(added ? 'Remove ' : 'Add ') + c.code}
                disabled={!added && room <= 0}
                onClick={() => toggle(c)}
              >
                {added ? <Check /> : <Plus />}
              </button>
              {missing && (
                <p className="left-out">
                  {missing}{' '}
                  <button className="text" onClick={editOpenOnly}>
                    Open-sections setting
                  </button>
                </p>
              )}
            </div>
          )
        })}
        {!selected && (offset > 0 || query.data?.hasMore) && (
          <div className="pager">
            <button
              disabled={!offset}
              onClick={() => {
                setOffset(offset - 12)
                list.current?.scrollTo(0, 0)
              }}
            >
              <ChevronLeft />
              Previous
            </button>
            <span>Page {offset / 12 + 1}</span>
            <button
              disabled={!query.data?.hasMore}
              onClick={() => {
                setOffset(offset + 12)
                list.current?.scrollTo(0, 0)
              }}
            >
              Next
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      {room <= 0 && <p className="hint">Ten courses chosen. Remove one to add another.</p>}
      {local && (
        <div className="list-note">
          <span>
            <b>Saved from myUNT</b>
            <small>Open a course there to save more options and update its seats.</small>
          </span>
          <a href={classSearch} target="_blank" rel="noreferrer">
            Open class search
          </a>
        </div>
      )}
      {!local && (
        <div className="list-note">
          <span>
            <b>{term.scope ?? term.source}</b>
            <small>
              {seatsAsOf(term)}{' '}
              <a href={classSearch} target="_blank" rel="noreferrer">
                Check myUNT
              </a>
            </small>
          </span>
        </div>
      )}
      {filtering && <FilterDialog filters={filters} close={() => setFiltering(false)} apply={change} />}
    </aside>
  )
}
