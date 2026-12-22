import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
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
import type { Course, CourseGrades, Filters, Preferences, Term } from '../../shared/model'
import { days, timeValue, toMinutes } from './calendar'
import { creditText } from '../../shared/credits'
import { classSearch, pages } from '../../shared/site'
import { seatsAsOf } from './export'
import { leftOut, savedDate } from './listings'
import type { Listings } from './listings'
import { instructorsInShort, instructorsOf, shortAverage, useRecords, useSummaries } from './records'
import { averageText, totals } from '../../shared/instructors'
import type { InstructorRecord } from '../../shared/instructors'
import { counted } from '../../shared/grades'
import { Failure, Modal, TryAgain, gradesFailure, useResource } from './ui'
import { knownMode } from './Week'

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
  prefs: Pick<Preferences, 'openOnly' | 'pinned' | 'excluded'>
  /** Opens the preference to use only open sections. */
  editOpenOnly: () => void
  reset: () => void
  selected: boolean
  setSelected: (show: boolean) => void
}

/** The filters that are set, without the search text. */
const chosen = (filters: Filters) =>
  Object.entries(filters).filter(([key, value]) => key !== 'q' && value.trim())

function FilterDialog({
  filters,
  modes,
  close,
  apply,
}: {
  filters: Filters
  modes: string[]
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
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              placeholder="Any credits"
              {...field('credits')}
            />
          </label>
          <label>
            Instructor
            <input placeholder="Any instructor" maxLength={80} {...field('instructor')} />
          </label>
          <label>
            Status
            <select {...field('status')}>
              <option value="">Any status</option>
              {['Open', 'Closed', 'Waitlist'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Campus
            <select {...field('campus')}>
              <option value="">Any campus</option>
              {campusNames.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            Instruction mode
            <select {...field('mode')}>
              <option value="">Any mode</option>
              {modes.map((mode) => (
                <option key={mode}>{mode}</option>
              ))}
            </select>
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
          <button
            type="button"
            disabled={!chosen(form).length}
            onClick={() => {
              apply({ q: filters.q })
              close()
            }}
          >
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
      {others > 0 && <span>{counted(others, shown.length ? 'more instructor' : 'instructor')}</span>}
    </small>
  )
}

/** Facts on one line, such as "3 credits · 5 open sections", which wraps only between them. */
function Facts({ children }: { children: ReactNode[] }) {
  return (
    <small className="facts">
      {children.filter(Boolean).map((fact, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          <span>{fact}</span>
        </Fragment>
      ))}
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

/** What stands in place of courses when none matches a search, with the way back to some. */
function NoCourses({
  term,
  local,
  filters: { q = '', ...filters },
  clear,
}: {
  term: Term
  local: boolean
  filters: Filters
  /** Clears the filters alone, or everything. */
  clear: (what: 'filters' | 'search') => void
}) {
  const filtered = chosen(filters).length > 0
  const text = q.trim()
  return (
    <div className="hint">
      <strong>{text ? 'No courses match “' + text + '”' : 'No courses match these filters'}</strong>
      <p>
        {filtered
          ? 'Try fewer filters.'
          : term.scope
            ? 'The planner covers ' + term.scope + '.'
            : 'Try another course code, class number or instructor.'}
      </p>
      <button className="secondary" onClick={() => clear(filtered ? 'filters' : 'search')}>
        {filtered ? 'Clear filters' : 'Clear search'}
      </button>
      {!local && (
        <p>
          The <a href={pages.home}>Chrome extension</a> plans any other UNT class.
        </p>
      )}
    </div>
  )
}

/** The courses that the service and the saved listings give at a time. */
const pageLength = 12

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
  prefs,
  editOpenOnly,
  reset,
  selected,
  setSelected,
}: PanelProps) {
  const [filters, setFilters] = useState<Filters>({})
  const [offset, setOffset] = useState(0)
  const [filtering, setFiltering] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const query = useResource(
    JSON.stringify([term.id, filters, offset]),
    async (signal) => ({ filters, offset, ...(await api.search(term.id, filters, offset, signal)) }),
    170,
    !local,
  )
  const loading = !local && query.loading
  // The last results stay while the next ones load, and a failure takes their place. Saved courses
  // are at hand, so a course that is no longer saved goes at once.
  const found = local
    ? { filters, offset, ...filterLocal(local.courses, filters, offset) }
    : (query.data ?? (query.error ? undefined : query.previous))
  useEffect(() => {
    // Neither a retry nor another search brings back the results from before a failure.
    if (query.error) query.discardPrevious()
  }, [query.error])
  // The last page of saved courses goes with the last of its courses.
  if (local && offset && !found?.items.length) setOffset(offset - pageLength)
  // Open only has a check box of its own beside the count.
  const count = chosen(filters).filter(([key, value]) => key !== 'status' || value !== 'Open').length
  const courses = selected ? saved : (found?.items ?? [])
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
  // Both tabs share this element, so each would open where the other was scrolled to.
  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0)
  }, [selected])
  /** Searches anew from a button that goes with what it replaces, so the search takes the focus. */
  function searchFor(next: Filters) {
    flushSync(() => {
      change(next)
      setSelected(false)
    })
    search.current?.focus()
  }
  /** What a button of the pager does. It keeps the focus while a page loads and at either end. */
  const turn = (pages: number, possible: boolean) => ({
    'aria-disabled': loading || !possible,
    onClick() {
      if (loading || !possible) return
      setOffset(offset + pages * pageLength)
      list.current?.scrollTo(0, 0)
    },
  })
  return (
    <aside className="discovery" aria-label="Courses">
      <nav className="tabs" aria-label="Course lists">
        <button aria-pressed={!selected} onClick={() => setSelected(false)}>
          {local ? 'Saved courses' : 'Explore'}
        </button>
        <button aria-pressed={selected} onClick={() => setSelected(true)}>
          In schedule <span>{codes.length}</span>
        </button>
      </nav>
      {selected ? (
        codes.length > 0 && (
          <div className="saved-head">
            {codes.length > 1 && (
              <small>Schedules include every course unless you mark it optional.</small>
            )}
            <button className="text" onClick={reset}>
              <Trash2 />
              Clear schedule
            </button>
          </div>
        )
      ) : (
        <div className="search-panel">
          <label className="search">
            <Search />
            <input
              ref={search}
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
      <div className="course-list" ref={list} aria-busy={!selected && loading}>
        {!selected && loading && !found && (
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
        {selected && !codes.length && (
          <div className="hint">
            <strong>No courses added</strong>
            <button className="secondary" onClick={() => searchFor({})}>
              {local ? 'Saved courses' : 'Find courses'}
            </button>
          </div>
        )}
        {!selected && found && !found.items.length && (
          <NoCourses
            term={term}
            local={!!local}
            filters={found.filters}
            clear={(what) => searchFor(what === 'filters' ? { q: filters.q } : {})}
          />
        )}
        {gradesError && (
          <p className="hint grades-failed" role="status">
            {gradesFailure(gradesError)}{' '}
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
          const missing = local && added && prefs.openOnly && leftOut(c)
          const numbers = c.sections.map((s) => s.classNumber)
          const marked = (['pinned', 'excluded'] as const).map((mark) => {
            const count = added ? prefs[mark].filter((id) => numbers.includes(id)).length : 0
            return count > 0 && count + ' ' + mark
          })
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
                <Facts>
                  {[creditText(c), openCount ? counted(openCount, 'open section') : 'No open sections']}
                </Facts>
                {marked.some(Boolean) && <Facts>{marked}</Facts>}
                {age && <small className={age.old ? 'saved-date old' : 'saved-date'}>{age.text}</small>}
                {!local && <PastGrades grades={summaries.of(c.code)} />}
                <Instructors course={c} records={recordsOf(c)} />
              </button>
              <button
                className={'add icon' + (added && !selected ? ' included' : '')}
                aria-label={(added ? 'Remove ' : 'Add ') + c.code}
                title={(added ? 'Remove ' : 'Add ') + c.code}
                disabled={!added && room <= 0}
                onClick={() => toggle(c)}
              >
                {selected ? <X /> : added ? <Check /> : <Plus />}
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
              {missing && (
                <p className="left-out">
                  {missing}{' '}
                  <button className="text" onClick={editOpenOnly}>
                    Change setting<span className="visually-hidden">, only use open sections</span>
                  </button>
                </p>
              )}
            </div>
          )
        })}
        {!selected && (offset > 0 || !!found?.offset || found?.hasMore) && (
          <div className="pager">
            <button {...turn(-1, offset > 0)}>
              <ChevronLeft />
              Previous
            </button>
            <span>Page {offset / pageLength + 1}</span>
            <button {...turn(1, !!found?.hasMore)}>
              Next
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      {room <= 0 && <p className="hint">Ten courses chosen. Remove one to add another.</p>}
      {local && (
        <div className="list-note">
          <small>Open a course in myUNT to save more options and update its seats.</small>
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
      {filtering && (
        <FilterDialog
          filters={filters}
          modes={
            local
              ? [...new Set(local.courses.flatMap((c) => c.sections.map(knownMode)))].filter(Boolean)
              : ['In person', 'Hybrid', 'Online']
          }
          close={() => setFiltering(false)}
          apply={change}
        />
      )}
    </aside>
  )
}
