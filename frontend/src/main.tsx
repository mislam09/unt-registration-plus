import { StrictMode, useEffect, useEffectEvent, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeftRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  List,
  Settings2,
  BookOpen,
  ArrowRight,
  X,
} from 'lucide-react'
import { api } from '../../shared/api'
import { captures, collections, preview } from '../../shared/public'
import type { Course, Term, Results } from '../../shared/model'
import { choices, classDays, duration, partTerm } from './calendar'
import { creditTotal } from '../../shared/credits'
import {
  initial,
  parseWorkspace,
  readWorkspace,
  reconcile,
  saveWorkspace,
  storageKey,
  toggleCourse,
  toggleOptional,
  undoRemoval,
} from './state'
import type { Removal, Workspace } from './state'
import { Discovery } from './Discovery'
import { Agenda, Week } from './Week'
import { Failure, Modal, useResource } from './ui'
import { PreferencesDialog } from './PreferencesDialog'
import { Compare, Registration } from './PlanDialogs'
import { CourseDrawer } from './CourseDrawer'
import './styles.css'

type Dialog = 'settings' | 'compare' | 'registration' | 'reset' | 'about' | null

function Brand({ about }: { about?: () => void }) {
  return (
    <button className="brand" onClick={about} aria-label="About UNT Course Planner">
      <img src="./mark.svg" width="33" height="33" alt="" />{' '}
      <span>
        UNT <b>Course Planner</b>
      </span>
    </button>
  )
}

/** "Removed CSCE 1030, clearing its pinned and excluded sections." */
function removalText({ code, before, after }: Removal) {
  const cleared = (['pinned', 'excluded'] as const).map(
    (key) => before.prefs[key].length - after.prefs[key].length,
  )
  const kinds = ['pinned', 'excluded'].filter((_, i) => cleared[i] > 0)
  const count = cleared[0] + cleared[1]
  return (
    'Removed ' +
    code +
    (count ? ', clearing its ' + kinds.join(' and ') + (count === 1 ? ' section' : ' sections') : '') +
    '.'
  )
}

function Planner({
  term,
  terms,
  selectTerm,
  local,
}: {
  term: Term
  terms: Term[]
  local?: Course[]
  selectTerm: (id: string) => void
}) {
  const [ws, update] = useState<Workspace>(() => {
    const prior = readWorkspace(term)
    if (!local) return prior
    const add = new URLSearchParams(location.search).get('add')
    const codes = prior.codes.filter((code) => local.some((c) => c.code === code))
    if (add && !codes.includes(add) && codes.length < 10 && local.some((c) => c.code === add))
      codes.push(add)
    const ids = new Set(
      local.filter((c) => codes.includes(c.code)).flatMap((c) => c.sections.map((s) => s.classNumber)),
    )
    const prefs = {
      ...prior.prefs,
      pinned: prior.prefs.pinned.filter((id) => ids.has(id)),
      excluded: prior.prefs.excluded.filter((id) => ids.has(id)),
    }
    return {
      ...prior,
      codes,
      optional: prior.optional.filter((code) => codes.includes(code)),
      prefs,
      option: codes.length === prior.codes.length ? prior.option : 0,
    }
  })
  const [persisted, setPersisted] = useState(true)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [detail, setDetail] = useState<Course>()
  const [view, setView] = useState<'week' | 'list'>(() => (window.innerWidth < 680 ? 'list' : 'week'))
  const [selected, setSelected] = useState(false)
  const [mobileBrowse, browse] = useState(false)
  const [notice, setNotice] = useState('')
  const [removed, setRemoved] = useState<Removal>()
  const undoButton = useRef<HTMLButtonElement>(null)
  const restoredRow = useRef<string>(undefined)
  const { codes, prefs } = ws
  const optional = codes.filter((code) => ws.optional.includes(code))
  const key = JSON.stringify([term.id, codes])
  const selectedLocal = local ? codes.flatMap((code) => local.filter((c) => c.code === code)) : []
  const saved = useResource(key, (signal) =>
    local
      ? Promise.resolve(selectedLocal)
      : codes.length
        ? api.batch(term.id, codes, signal)
        : Promise.resolve([]),
  )
  const loaded = saved.data ?? saved.previous ?? []
  const courses = codes.flatMap((code) => loaded.filter((c) => c.code === code))
  // Solve only once the saved courses are known to exist with their pinned sections.
  const consistent = !!local || (!!saved.data && reconcile(ws, saved.data).ws === ws)
  const result = useResource<Results>(
    JSON.stringify([key, optional, prefs]),
    (signal) =>
      codes.length
        ? local
          ? preview(selectedLocal, prefs, signal, optional)
          : api.solve(term.id, codes, optional, prefs, signal)
        : Promise.resolve({ plans: [], reasons: [], truncated: false }),
    80,
    consistent || !codes.length,
  )
  const reconcileSaved = useEffectEvent((offered: Course[]) => {
    const next = reconcile(ws, offered)
    if (next.ws === ws) return
    update(next.ws)
    setNotice(
      [
        next.missing.length &&
          'Removed ' + next.missing.join(', ') + ' because ' + term.label + ' no longer lists it.',
        next.stale && 'Cleared pinned or excluded sections that are no longer listed.',
      ]
        .filter(Boolean)
        .join(' '),
    )
  })
  useEffect(() => {
    if (!local && saved.data) reconcileSaved(saved.data)
  }, [local, saved.data])
  // Keep planner tabs for the same term in step instead of letting the last write win.
  const adopt = useEffectEvent((stored: string | null) => {
    const next = parseWorkspace(term, stored)
    if (next && JSON.stringify(next) !== JSON.stringify(ws)) update(next)
  })
  useEffect(() => {
    const listener = (e: StorageEvent) => {
      if (e.key === storageKey(term)) adopt(e.newValue)
    }
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  }, [term])
  const failed = saved.error ? saved : result.error ? result : undefined
  // 400 and 422 mean the service refused the saved courses or sections themselves. Any other
  // failure, such as a busy or unreachable service, leaves the last schedules on screen.
  const rejected = failed?.status === 400 || failed?.status === 422
  const shown = rejected
    ? undefined
    : (result.data ?? (result.loading || failed ? result.previous : undefined))
  const stale = !!failed && !!shown
  const updating = result.loading && !!shown && !failed
  const plans = shown?.plans || []
  const index = Math.min(ws.option, Math.max(0, plans.length - 1))
  const plan = plans[index]
  // A previous plan stays on screen while the next loads, so it may leave out courses no longer optional.
  const omitted = (plan?.omitted ?? []).filter((code) => optional.includes(code))
  const unavailable = omitted.flatMap((code) => shown?.unavailable?.[code] ?? [])
  const items = choices(courses, plan)
  const days = classDays(items)
  const credits = creditTotal(courses.filter((c) => !omitted.includes(c.code)))
  const pending = (saved.loading || result.loading) && !shown
  const problem = failed?.error
  const current = !problem || stale
  const close = () => setDialog(null)
  function setIndex(option: number) {
    update({ ...ws, option })
  }
  // Removing a course also clears its pins and exclusions, so the removal offers an undo.
  function toggleSaved(c: Course) {
    const next = toggleCourse(ws, c)
    update(next)
    setRemoved(ws.codes.includes(c.code) ? { code: c.code, before: ws, after: next } : undefined)
  }
  const undoable = removed && !codes.includes(removed.code) && codes.length < 10 ? removed : undefined
  function undo(removal: Removal) {
    update(undoRemoval(ws, removal))
    setRemoved(undefined)
    restoredRow.current = removal.code
  }
  useEffect(() => {
    // A row removed from the Saved list takes the focus with it, so the focus moves to Undo.
    if (removed && document.activeElement === document.body) undoButton.current?.focus()
  }, [removed])
  useEffect(() => {
    // Undo takes its button away, so the focus moves to the restored row once it is listed.
    const code = restoredRow.current
    if (!code) return
    if (document.activeElement !== document.body) {
      restoredRow.current = undefined
      return
    }
    const row = document.querySelector<HTMLElement>(
      '.course-row[data-course="' + CSS.escape(code) + '"] .add',
    )
    if (!row && saved.loading) return
    restoredRow.current = undefined
    ;(row ?? document.querySelector<HTMLElement>('.discovery .tabs button:last-child'))?.focus()
  }, [ws, courses, saved.loading])
  function reset() {
    setRemoved(undefined)
    update(initial(term, false))
    setSelected(false)
    browse(true)
    close()
  }
  useEffect(() => {
    setPersisted(saveWorkspace(term, ws))
    if (local && location.search) history.replaceState(null, '', location.pathname)
  }, [term, ws])
  return (
    <div className="app">
      <header className="app-header">
        <Brand about={() => setDialog('about')} />
        <label className="term-select">
          <CalendarDays />
          <select
            aria-label="Academic term"
            value={term.id}
            onChange={(e) => selectTerm(e.target.value)}
          >
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
                {t.kind === 'synthetic' ? ' · Demo' : ''}
              </option>
            ))}
          </select>
          <ChevronDown />
        </label>
        <div className="top-actions">
          <button className="secondary" aria-label="Preferences" onClick={() => setDialog('settings')}>
            <Settings2 />
            <span>Preferences</span>
          </button>
          <button
            className="primary"
            aria-label="Registration list"
            disabled={!items.length}
            onClick={() => setDialog('registration')}
          >
            <ClipboardList />
            <span>Registration list</span>
          </button>
        </div>
      </header>
      {!persisted && (
        <div role="alert" className="warning">
          Local storage is unavailable. Your changes will last only in this tab.
        </div>
      )}
      {notice && (
        <div role="status" className="notice">
          <span>{notice}</span>
          <button className="icon" aria-label="Dismiss notice" onClick={() => setNotice('')}>
            <X />
          </button>
        </div>
      )}
      <div role="status">
        {undoable && (
          <div className="notice">
            <span>{removalText(undoable)}</span>
            <span className="notice-actions">
              <button ref={undoButton} className="text" onClick={() => undo(undoable)}>
                Undo<span className="visually-hidden"> removing {undoable.code}</span>
              </button>
              <button className="icon" aria-label="Dismiss" onClick={() => setRemoved(undefined)}>
                <X />
              </button>
            </span>
          </div>
        )}
      </div>
      <nav aria-label="Mobile navigation" className="mobile-nav">
        <button aria-pressed={mobileBrowse} onClick={() => browse(true)}>
          <BookOpen />
          Courses ({codes.length})
        </button>
        <button aria-pressed={!mobileBrowse} onClick={() => browse(false)}>
          <CalendarDays />
          Schedule
        </button>
      </nav>
      <main className={'workspace ' + (mobileBrowse ? 'browsing' : 'planning')}>
        <Discovery
          local={local}
          term={term}
          codes={codes}
          saved={courses}
          savedState={{
            loading: saved.loading && !saved.previous,
            error: saved.error,
            retry: saved.retry,
          }}
          open={setDetail}
          optional={optional}
          toggleOptional={(code) => update(toggleOptional(ws, code))}
          sample={ws.sample}
          selected={selected}
          setSelected={setSelected}
          toggle={toggleSaved}
          reset={() => (ws.sample ? reset() : setDialog('reset'))}
        />
        <section className="schedule" aria-label="Schedule planner">
          <div className="schedule-head">
            <div>
              <h1 id="schedule-title" tabIndex={-1}>
                Weekly schedule
              </h1>
              <p>
                {omitted.length > 0 && codes.length - omitted.length + ' of '}
                {codes.length} {codes.length === 1 ? 'course' : 'courses'}
                {codes.length > 0 && courses.length === codes.length && credits && ' · ' + credits}
                {plan && ' · ' + days + ' class ' + (days === 1 ? 'day' : 'days')}
              </p>
            </div>
            <div className="segment" role="group" aria-label="Schedule view">
              <button aria-pressed={view === 'week'} onClick={() => setView('week')}>
                <CalendarDays />
                Week
              </button>
              <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
                <List />
                List
              </button>
            </div>
          </div>
          <div className="schedule-board">
            {!!codes.length && !pending && current && plan && (
              <div className="option-bar" aria-busy={updating}>
                <div className="arrows">
                  <button
                    className="icon"
                    aria-label="Previous schedule"
                    disabled={index === 0}
                    onClick={() => setIndex(index - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  <b aria-live="polite">
                    Option {index + 1} <span>of {plans.length}</span>
                  </b>
                  <button
                    className="icon"
                    aria-label="Next schedule"
                    disabled={index === plans.length - 1}
                    onClick={() => setIndex(index + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <div className="summary">
                  {updating ? (
                    <span className="updating">Updating…</span>
                  ) : (
                    <>
                      <span>{duration(plan.gapMinutes)} in gaps</span>
                      <span>
                        {plan.transfers} campus {plan.transfers === 1 ? 'change' : 'changes'}
                      </span>
                      {partTerm(items, term) && <small>(averaged over the term’s weeks)</small>}
                    </>
                  )}
                </div>
                <button className="text compare" onClick={() => setDialog('compare')}>
                  <ArrowLeftRight />
                  Compare<span> schedules</span>
                </button>
              </div>
            )}
            <div role="status" className="omitted-status">
              {!!codes.length && !pending && current && omitted.length > 0 && (
                <div className="omitted">
                  <p>
                    <b>
                      {omitted.length === 1
                        ? 'Optional course not scheduled:'
                        : 'Optional courses not scheduled:'}
                    </b>{' '}
                    {omitted.join(', ')}
                  </p>
                  {unavailable.map((reason) => (
                    <p key={reason}>{reason}</p>
                  ))}
                </div>
              )}
            </div>
            {stale && (
              <p role="alert" className="warning">
                Could not update schedules. {problem} Showing the last results.{' '}
                <button className="text" onClick={failed.retry}>
                  Try again
                </button>
              </p>
            )}
            {shown?.truncated && !stale && (
              <p role="status" className="warning">
                {shown.busy
                  ? 'The planner was busy, so the search stopped early. Results may be incomplete. '
                  : 'Search limit reached. Pin sections to narrow the search. Results may be incomplete.'}
                {shown.busy && (
                  <button className="text" onClick={() => result.retry()}>
                    Try again
                  </button>
                )}
              </p>
            )}
            {!codes.length ? (
              <div className="empty">
                <CalendarDays />
                <h2>Build your week</h2>
                <p>
                  Save a course to generate schedules. You can pin a section or leave the choice open.
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    setSelected(false)
                    browse(true)
                    document.querySelector<HTMLInputElement>('.search input')?.focus()
                  }}
                >
                  Explore courses
                  <ArrowRight />
                </button>
                {term.id === 'demo-2027' && (
                  <button className="text" onClick={() => update(initial(term))}>
                    Load sample schedule
                  </button>
                )}
              </div>
            ) : problem && !stale ? (
              <div className="empty">
                <Failure message={problem} retry={failed!.retry} />
                {rejected && (
                  <button className="text" onClick={() => setDialog('reset')}>
                    Clear saved selections
                  </button>
                )}
              </div>
            ) : pending ? (
              <div className="empty" role="status">
                Generating schedules…
              </div>
            ) : !plan ? (
              <div className="empty">
                <CalendarDays />
                <h2>
                  {shown?.busy
                    ? 'Try again shortly'
                    : shown?.truncated
                      ? 'Try a narrower search'
                      : 'No compatible schedule'}
                </h2>
                {shown?.reasons.map((reason) => (
                  <p key={reason}>{reason}</p>
                ))}
                {!shown?.truncated && codes.length > 1 && optional.length < codes.length && (
                  <p>Mark a saved course optional to see schedules that leave it out.</p>
                )}
                {shown?.busy && (
                  <button className="primary" onClick={() => result.retry()}>
                    Try again
                  </button>
                )}
                <button
                  className={shown?.busy ? 'secondary' : 'primary'}
                  onClick={() => {
                    setSelected(true)
                    browse(true)
                  }}
                >
                  Review saved courses
                </button>
                <button className="secondary" onClick={() => setDialog('settings')}>
                  Edit preferences
                </button>
              </div>
            ) : (
              <div
                className={'plan-view' + (updating ? ' updating' : stale ? ' stale' : '')}
                aria-busy={updating}
              >
                {view === 'week' ? (
                  <Week items={items} term={term} blocked={prefs.blocked} open={setDetail} />
                ) : (
                  <Agenda items={items} term={term} open={setDetail} />
                )}
              </div>
            )}
          </div>
          <footer>
            <span>Times shown in Central Time</span>
            <button onClick={() => setDialog('about')}>Independent student tool · About</button>
          </footer>
        </section>
      </main>
      {detail && (
        <CourseDrawer
          key={detail.code}
          course={detail}
          close={() => setDetail(undefined)}
          workspace={ws}
          update={update}
          toggle={toggleSaved}
          plan={plan}
          term={term}
          returnFocus={() =>
            document.querySelector<HTMLElement>(
              '.course-row[data-course="' + CSS.escape(detail.code) + '"] .course-link',
            ) ?? document.getElementById('schedule-title')
          }
        />
      )}
      {dialog === 'settings' && (
        <PreferencesDialog
          prefs={prefs}
          courses={courses}
          close={close}
          apply={(prefs) => update({ ...ws, prefs, option: 0, sample: false })}
        />
      )}
      {dialog === 'compare' && plan && (
        <Compare
          plans={plans}
          courses={courses}
          term={term}
          index={index}
          select={setIndex}
          close={close}
        />
      )}
      {dialog === 'registration' && <Registration items={items} term={term} close={close} />}
      {dialog === 'reset' && (
        <Modal title="Clear this term?" close={close}>
          <div className="dialog-body">
            Remove saved courses, pinned sections and preferences for {term.label} on this device.
          </div>
          <div className="dialog-actions">
            <button onClick={close}>Cancel</button>
            <button className="primary" onClick={reset}>
              Clear this term
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'about' && (
        <Modal title="About this independent student tool" close={close}>
          <div className="dialog-body">
            <p>
              This independent student tool is unaffiliated with the University of North Texas. It cannot
              register you for classes.
            </p>
            <p>
              {term.source} · Snapshot dated {term.collected}.{' '}
              {term.kind === 'synthetic'
                ? 'All sections, availability and instructors in this catalog are fictional.'
                : ''}
            </p>
            <p>
              Selections stay in this browser.{' '}
              {local
                ? 'The scheduler receives temporary references, timing constraints, and preferences. Grade history requests use the course code.'
                : 'The planner sends course selections and preferences to the scheduling service to calculate options.'}
            </p>
            <p>
              Grade history covers selected sections in 2017–18 and 2023–25 when imported. Check the
              source and semester in each course’s grade history.
            </p>
          </div>
        </Modal>
      )}
    </div>
  )
}

function App() {
  const source = useResource('terms', async (signal) => {
    const local = collections(await captures())
    let remote: Term[] = []
    try {
      remote = await api.terms(signal)
    } catch (error) {
      if (!local.size) throw error
    }
    return { local, terms: [...[...local.values()].map((v) => v.term), ...remote] }
  })
  const [active, selectTerm] = useState(() => {
    try {
      return new URLSearchParams(location.search).get('term') || localStorage.getItem('planner:term')
    } catch {
      return null
    }
  })
  const terms = source.data?.terms ?? []
  const term = terms.find((t) => t.id === active) ?? terms[0]
  if (!term)
    return (
      <main className="startup">
        <Brand />
        {source.loading ? (
          <p role="status">Loading terms…</p>
        ) : (
          <Failure
            message={source.error || 'No terms are available. Import a catalog to begin.'}
            retry={source.retry}
          />
        )}
      </main>
    )
  return (
    <Planner
      key={term.id}
      term={term}
      terms={terms}
      local={source.data?.local.get(term.id)?.courses}
      selectTerm={selectTerm}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
