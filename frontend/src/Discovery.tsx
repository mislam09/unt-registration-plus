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
import type { Course, Filters, Term } from '../../shared/model'
import { days, timeValue, toMinutes } from './calendar'
import { creditText } from '../../shared/credits'
import { Failure, Modal, useResource } from './ui'

type PanelProps = {
  local?: Course[]
  term: Term
  codes: string[]
  saved: Course[]
  savedState: { loading: boolean; error?: string; retry: () => void }
  optional: string[]
  toggleOptional: (code: string) => void
  toggle: (c: Course) => void
  open: (c: Course) => void
  reset: () => void
  sample: boolean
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
              End time must be after start time.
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

export function Discovery({
  local,
  term,
  codes,
  saved,
  savedState,
  optional,
  toggleOptional,
  toggle,
  open,
  reset,
  sample,
  selected,
  setSelected,
}: PanelProps) {
  const [filters, setFilters] = useState<Filters>({})
  const [offset, setOffset] = useState(0)
  const [filtering, setFiltering] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const query = useResource(
    JSON.stringify([term.id, filters, offset]),
    (signal) =>
      local
        ? Promise.resolve(filterLocal(local, filters, offset))
        : api.search(term.id, filters, offset, signal),
    170,
  )
  const count = Object.entries(filters).filter(([key, v]) => key !== 'q' && v).length
  const courses = selected ? saved : query.data?.items || []
  function change(next: Filters) {
    setFilters(next)
    setOffset(0)
    list.current?.scrollTo(0, 0)
  }
  return (
    <aside className="discovery" aria-label="Course catalog">
      <nav className="tabs" aria-label="Course panels">
        <button aria-pressed={!selected} onClick={() => setSelected(false)}>
          Explore
        </button>
        <button aria-pressed={selected} onClick={() => setSelected(true)}>
          Saved <span>{codes.length}</span>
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
      <div className="course-list" ref={list}>
        {!selected && query.loading && (
          <div className="hint" role="status">
            Finding courses…
          </div>
        )}
        {!selected && query.error && <Failure message={query.error} retry={query.retry} />}
        {selected && savedState.loading && codes.length > 0 && (
          <div className="hint" role="status">
            Loading saved courses…
          </div>
        )}
        {selected && savedState.error && <Failure message={savedState.error} retry={savedState.retry} />}
        {!courses.length && (selected ? !codes.length : query.data) && (
          <div className="hint">
            <strong>{selected ? 'No saved courses' : 'No courses found'}</strong>
            <p>
              {selected
                ? 'Explore the catalog and add a course to your schedule.'
                : 'Try a different course code or clear your filters.'}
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
          </div>
        )}
        {courses.map((c) => {
          const index = codes.indexOf(c.code)
          const matching = c.matches.length
            ? c.sections.filter((s) => c.matches.includes(s.classNumber))
            : c.sections
          const openCount = matching.filter((s) => s.status === 'Open').length
          return (
            <div
              className={'course-row ' + (index >= 0 ? 'c' + index : '')}
              data-course={c.code}
              key={c.code}
            >
              <button className="course-link" onClick={() => open(c)}>
                <strong>
                  {index >= 0 && <i />}
                  {c.code}
                </strong>
                <span>{c.title}</span>
                <small>
                  {creditText(c)} <span>·</span>{' '}
                  {openCount
                    ? openCount + ' open ' + (openCount === 1 ? 'section' : 'sections')
                    : 'No open sections'}
                </small>
              </button>
              {selected && index >= 0 && codes.length > 1 && (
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
                className={'add icon' + (index >= 0 ? ' included' : '')}
                aria-label={(index >= 0 ? 'Remove ' : 'Save ') + c.code}
                disabled={index < 0 && codes.length >= 10}
                onClick={() => toggle(c)}
              >
                {index >= 0 ? <Check /> : <Plus />}
              </button>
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
      {codes.length >= 10 && <p className="hint">Ten courses saved. Remove one to add another.</p>}
      {local && (
        <div className="sample-note">
          <span>
            <b>Saved from myUNT</b>
            <small>Only captured options appear. Recheck seats, times and campuses in myUNT.</small>
          </span>
          <a
            href="https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL"
            target="_blank"
            rel="noreferrer"
          >
            Search
          </a>
        </div>
      )}
      {term.kind === 'synthetic' && (
        <div className="sample-note">
          <span>
            <b>Demo catalog</b>
            <small>Fictional classes and seats</small>
          </span>
          {sample && (
            <button className="text" onClick={reset}>
              Start empty
            </button>
          )}
        </div>
      )}
      {filtering && <FilterDialog filters={filters} close={() => setFiltering(false)} apply={change} />}
    </aside>
  )
}
