import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CalendarDays,
  ChevronDown,
  ClipboardList,
  List,
  Settings2,
  BookOpen,
  ArrowRight,
  X,
} from 'lucide-react'
import { api } from '../../shared/api'
import { captures, collections } from '../../shared/public'
import type { Course, Term } from '../../shared/model'
import { choices, classDays } from './calendar'
import { creditTotal } from '../../shared/credits'
import { initial, toggleCourse, toggleOptional, undoRemoval } from './state'
import type { Removal } from './state'
import { usePlannerWorkspace } from './workspace'
import { Discovery } from './Discovery'
import { Agenda, Week } from './Week'
import { Failure, Modal, useResource } from './ui'
import { PreferencesDialog } from './PreferencesDialog'
import { Compare, Registration } from './PlanDialogs'
import { OptionBar } from './OptionBar'
import { AboutDialog } from './AboutDialog'
import { CourseDrawer } from './CourseDrawer'
import './styles.css'

type Dialog = 'settings' | 'compare' | 'registration' | 'reset' | 'about' | null

/**
 * The app's name, which opens the about dialog under its title once the planner is open. Before
 * then, as while terms load or fail to, it is plain text.
 */
function Brand({ about }: { about?: () => void }) {
  const name = (
    <>
      <img src="./mark.svg" width="33" height="33" alt="" />{' '}
      <span>
        UNT <b>Course Planner</b>
      </span>
    </>
  )
  if (!about) return <div className="brand">{name}</div>
  return (
    <button
      className="brand"
      onClick={about}
      aria-label="UNT Course Planner · About this independent student tool"
    >
      {name}
    </button>
  )
}

const savedTab = '.discovery .tabs button:last-child'

/** Focuses the first of the selected elements that is on screen. */
function focusFirstShown(...selectors: string[]) {
  for (const selector of selectors) {
    const target = document.querySelector<HTMLElement>(selector)
    if (target?.checkVisibility()) return target.focus()
  }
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
  const { ws, update, persisted, notice, setNotice, optional, saved, courses, result } =
    usePlannerWorkspace(term, local)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [detail, setDetail] = useState<Course>()
  const [view, setView] = useState<'week' | 'list'>(() => (window.innerWidth < 680 ? 'list' : 'week'))
  const [selected, setSelected] = useState(false)
  const [mobileBrowse, browse] = useState(false)
  const [removed, setRemoved] = useState<Removal>()
  const undoButton = useRef<HTMLButtonElement>(null)
  const restoredRow = useRef<string>(undefined)
  const undoAfterDetails = useRef(false)
  const { codes, prefs } = ws
  const failed = saved.error ? saved : result.error ? result : undefined
  // 400 and 422 mean the service refused the saved courses or sections themselves. Any other
  // failure, such as a busy or unreachable service, leaves the last schedules on screen.
  const rejected = failed?.status === 400 || failed?.status === 422
  const kept = result.data ?? (result.loading || failed ? result.previous : undefined)
  // Without schedules to keep, a failure shows on its own rather than beside an earlier empty
  // result whose reasons and advice may no longer apply.
  const shown = rejected || (failed && !kept?.plans.length) ? undefined : kept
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
  // A failure shows beside its own Try again button, so a message's closing advice to try again,
  // as in "Scheduling is busy. Try again shortly.", would repeat it.
  const message = problem?.replace(/ ?Try again[^.]*\.$/, '') || problem
  const current = !problem || stale
  const close = () => setDialog(null)
  function setIndex(option: number) {
    update({ ...ws, option })
  }
  // Removing a course also clears its pins and exclusions, so the removal offers an undo. Later
  // changes, such as saving another course, keep the offer, since undoing merges with them.
  function toggleSaved(c: Course) {
    const next = toggleCourse(ws, c)
    update(next)
    if (ws.codes.includes(c.code)) setRemoved({ code: c.code, before: ws, after: next })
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
    // Course details are a modal dialog, so a removal made there offers Undo once they close.
    if (!detail && undoAfterDetails.current) undoButton.current?.focus()
    undoAfterDetails.current = false
  }, [detail])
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
    ;(row ?? document.querySelector<HTMLElement>(savedTab))?.focus()
  }, [ws, courses, saved.loading])
  function dismissUndo() {
    setRemoved(undefined)
    // The notice takes its buttons away, so the focus moves to the saved courses or the schedule.
    focusFirstShown(savedTab, '#schedule-title')
  }
  // A retry takes away the notice or result that offered it, so the focus moves to the heading.
  function retry(resource: { retry: () => void }) {
    document.getElementById('schedule-title')?.focus()
    resource.retry()
  }
  function reset() {
    setRemoved(undefined)
    update(initial(term, false))
    setSelected(false)
    browse(true)
    close()
  }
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
          {/* Schedules kept after a failed update may miss the latest changes, so they are not
              offered for registration. */}
          <button
            className="primary"
            aria-label="Registration list"
            disabled={!items.length || stale}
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
      {/* The status stays in place so that removals are announced, without the buttons' names. */}
      <div className={undoable ? 'notice' : undefined}>
        <span role="status">{undoable && removalText(undoable)}</span>
        {undoable && (
          <span className="notice-actions">
            <button ref={undoButton} className="text" onClick={() => undo(undoable)}>
              Undo<span className="visually-hidden"> removing {undoable.code}</span>
            </button>
            <button className="icon" aria-label="Dismiss removal notice" onClick={dismissUndo}>
              <X />
            </button>
          </span>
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
              <OptionBar
                plan={plan}
                index={index}
                count={plans.length}
                items={items}
                term={term}
                updating={updating}
                select={setIndex}
                compare={() => setDialog('compare')}
              />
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
                Could not update schedules. {message} Showing the last results.{' '}
                <button className="text" onClick={() => retry(failed)}>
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
                  <button className="text" onClick={() => retry(result)}>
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
                <Failure message={message!} retry={() => retry(failed!)} />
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
                  <button className="primary" onClick={() => retry(result)}>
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
          close={() => {
            undoAfterDetails.current = undoable?.code === detail.code
            setDetail(undefined)
          }}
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
          stale={stale}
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
      {dialog === 'about' && <AboutDialog term={term} local={!!local} close={close} />}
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
