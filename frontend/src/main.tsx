import { StrictMode, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  CalendarDays,
  ChevronDown,
  ClipboardList,
  List,
  Puzzle,
  Settings2,
  BookOpen,
  ArrowRight,
  X,
} from 'lucide-react'
import { api } from '../../shared/api'
import { equal } from '../../shared/equal'
import { unreadableMessage } from '../../shared/public'
import { inExtension, pages } from '../../shared/site'
import type { Course, Term } from '../../shared/model'
import { choices, classDays, undatedSections } from './calendar'
import { creditTotal } from '../../shared/credits'
import { choice, choiceKey, newest, openingTerm, readListings, savedDate } from './listings'
import type { Listings } from './listings'
import { removeListing } from './removal'
import { openExtensionStore, webStore } from './storage'
import type { Store } from './storage'
import {
  addCourses,
  changeSection,
  courseLimit,
  initial,
  startOwn,
  startedOwn,
  toggleCourse,
  toggleOptional,
  undoRemoval,
  websiteTerm,
  websiteTerms,
} from './state'
import type { Step, Workspace } from './state'
import { usePlannerWorkspace } from './workspace'
import { Discovery } from './Discovery'
import { Agenda, OwnDates, Week } from './Week'
import { Failure, Modal, TryAgain, beside, retrying, useResource } from './ui'
import { PreferencesDialog } from './PreferencesDialog'
import { Compare, Registration } from './PlanDialogs'
import { OptionBar, UnmetInstructors } from './OptionBar'
import { bestOf, unmet } from './ranking'
import { seatsAsOf } from './export'
import { AboutDialog } from './AboutDialog'
import { CourseDrawer } from './CourseDrawer'
import { ErrorBoundary } from './ErrorBoundary'
import {
  Brand,
  FirstRun,
  Message,
  NoticeGate,
  ServiceMessages,
  focusNext,
  useNextFocus,
} from './Opening'
import './styles.css'
import './opening.css'

type Dialog = 'settings' | 'open-only' | 'compare' | 'registration' | 'reset' | 'about' | null

const savedTab = '.discovery .tabs button:last-child'

/** Focuses the first of the selected elements that is on screen. */
function focusFirstShown(...selectors: string[]) {
  for (const selector of selectors) {
    const target = document.querySelector<HTMLElement>(selector)
    if (target?.checkVisibility()) return target.focus()
  }
}

/**
 * "Removed CSCE 1030 and its pinned and excluded sections." or "Started your own schedule with
 * CSCE 1030."
 */
function stepText(step: Step) {
  const { code, before, after } = step
  if (startedOwn(step)) return 'Started your own schedule with ' + code + '.'
  const cleared = (['pinned', 'excluded'] as const).map(
    (key) => before.prefs[key].length - after.prefs[key].length,
  )
  const kinds = ['pinned', 'excluded'].filter((_, i) => cleared[i] > 0)
  const count = cleared[0] + cleared[1]
  return (
    'Removed ' +
    code +
    (count ? ' and its ' + kinds.join(' and ') + (count === 1 ? ' section' : ' sections') : '') +
    '.'
  )
}

function Planner({
  term,
  terms,
  selectTerm,
  store,
  local,
}: {
  term: Term
  terms: Term[]
  store: Store
  /** The term's courses saved from myUNT. Any other term comes from the service's catalog. */
  local?: Listings
  selectTerm: (id: string) => void
}) {
  const { ws, update, persisted, notice, setNotice, codes, optional, saved, courses, average, result } =
    usePlannerWorkspace(term, store, local)
  const [dialog, setDialog] = useState<Dialog>(null)
  /** The course whose details are open, and the class number of the section they open at. */
  const [opened, setOpened] = useState<{ course: Course; at?: string }>()
  const openDetails = (course: Course, at?: string) => setOpened({ course, at })
  // Details of a saved course follow its listing, which can be saved again or removed meanwhile.
  const detail = local ? local.courses.find((c) => c.code === opened?.course.code) : opened?.course
  const [view, setView] = useState<'week' | 'list'>(() => (window.innerWidth < 680 ? 'list' : 'week'))
  const [selected, setSelected] = useState(false)
  const [mobileBrowse, browse] = useState(false)
  const [step, setStep] = useState<Step>()
  const undoButton = useRef<HTMLButtonElement>(null)
  const restoredRow = useRef<string>(undefined)
  const undoAfterDetails = useRef(false)
  const { prefs } = ws
  const failed = saved.error ? saved : result.error ? result : undefined
  // These mean that the service refused the saved courses or sections themselves: 422 for a course
  // that it no longer lists and 400 for a pinned section, among others. Any other failure, such as a
  // busy or unreachable service, leaves the last schedules on screen.
  const rejected = [400, 413, 422].includes(failed?.status ?? 0)
  if (rejected && result.previous) result.discardPrevious()
  const previous = result.previous?.plans.length ? result.previous : undefined
  const shown = codes.length && !rejected ? (result.data ?? previous) : undefined
  const stale = !!failed && !!shown
  const updating = (saved.loading || result.loading) && !!shown && !failed
  const plans = shown?.plans || []
  const index = Math.min(ws.option, Math.max(0, plans.length - 1))
  const plan = plans[index]
  const scheduled = shown?.courses ?? courses
  // Pending edits update the requested credit total. A failed update describes the last result.
  const summary = stale ? scheduled : courses
  // Classes that take their time all term until their dates are known, three of them at most.
  const undated = undatedSections(
    scheduled.flatMap((course) => course.sections.map((section) => ({ course, section, color: 0 }))),
  )
    .filter(({ section }) => !(shown?.prefs ?? prefs).excluded.includes(section.classNumber))
    .slice(0, 3)
  const count = stale ? scheduled.length : codes.length
  const omitted = (plan?.omitted ?? []).filter((code) => stale || optional.includes(code))
  const unavailable = omitted.flatMap((code) => shown?.unavailable?.[code] ?? [])
  // The last schedules can still have a course that was removed since, which keeps its color there.
  const items = choices(scheduled, plan, { ...shown?.colors, ...ws.colors })
  const days = classDays(items)
  const credits = creditTotal(summary.filter((c) => !omitted.includes(c.code)))
  const pending = (saved.loading || result.loading) && !shown
  const problem = failed?.error
  const current = !problem || stale
  const canRegister = !!items.length && !updating && !failed
  const canCompare = !!plan && !updating
  const close = () => setDialog(null)
  useNextFocus()
  // Details whose listing is gone stay closed when the course is saved again. The row that opened
  // them goes with the listing.
  useEffect(() => {
    if (!opened || detail) return
    setOpened(undefined)
    if (document.activeElement === document.body) focusFirstShown('#schedule-title', savedTab)
  }, [opened, detail])
  // Another tab can change the workspace while a dialog is open.
  useEffect(() => {
    if ((dialog === 'registration' && !canRegister) || (dialog === 'compare' && !canCompare)) {
      setDialog(null)
      focusFirstShown('#schedule-title', savedTab)
    }
  }, [dialog, canRegister, canCompare])
  const editedOpenOnly = useRef(false)
  useEffect(() => {
    // The line that led to this setting goes once the setting is changed, and the focus with it.
    if (editedOpenOnly.current && document.activeElement === document.body)
      focusFirstShown(savedTab, '#schedule-title')
    editedOpenOnly.current = dialog === 'open-only'
  }, [dialog])
  function setIndex(option: number) {
    update({ ...ws, option })
  }
  // A course that the example does not have starts the student's own schedule in its place. That offers
  // an undo, and so does a removal, which also clears the course's pins and exclusions.
  function change({ code }: Course, edit: (ws: Workspace) => Workspace) {
    const had = ws.codes.includes(code)
    const starting = ws.example && !had
    const next = edit(starting ? startOwn(term, ws) : ws)
    // The example's schedules do not stand in for the new ones, not even while those load.
    if (starting) result.discardPrevious()
    update(next)
    if (starting || (had && !next.codes.includes(code))) setStep({ code, before: ws, after: next })
  }
  const toggleSaved = (c: Course) => change(c, (ws) => toggleCourse(ws, c))
  // The example can come back until the new schedule is changed. A removed course can while its
  // listing is still saved and the schedule has room. Later changes, such as saving another course, keep
  // that offer, since undoing merges with them.
  const undoable =
    step &&
    (startedOwn(step)
      ? equal({ ...ws, option: 0 }, step.after)
      : !codes.includes(step.code) &&
        ws.codes.length < courseLimit &&
        (!local || local.courses.some((c) => c.code === step.code)))
      ? step
      : undefined
  const removal = undoable && !startedOwn(undoable)
  function undo(step: Step) {
    if (startedOwn(step)) result.discardPrevious()
    update(startedOwn(step) ? step.before : undoRemoval(ws, step))
    setStep(undefined)
    restoredRow.current = step.code
  }
  useEffect(() => {
    // A row removed from the courses in the schedule takes the focus with it, so it moves to Undo.
    if (step && document.activeElement === document.body) undoButton.current?.focus()
  }, [step])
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
    const row = '.course-row[data-course="' + CSS.escape(code) + '"] .add'
    if (!document.querySelector(row) && saved.loading) return
    restoredRow.current = undefined
    focusFirstShown(row, savedTab, '#schedule-title')
  }, [ws, courses, saved.loading])
  function dismissUndo() {
    setStep(undefined)
    // The notice takes its buttons away, so the focus moves to the tab of the courses or the schedule.
    focusFirstShown(savedTab, '#schedule-title')
  }
  const unplanned = local?.courses.filter((c) => !codes.includes(c.code)).map((c) => c.code) ?? []
  // The offer to add these courses goes once they are added, so the focus moves to what they changed.
  function addUnplanned() {
    update(addCourses(ws, unplanned))
    focusFirstShown('#schedule-title', savedTab)
  }
  // The button that leads to the search can go with what it replaces, so the search takes the focus.
  function explore() {
    flushSync(() => {
      setSelected(false)
      browse(true)
    })
    document.querySelector<HTMLInputElement>('.search input')?.focus()
  }
  // The button goes with the empty schedule, so the focus moves to the heading that names the example.
  function loadExample() {
    flushSync(() => update(initial(term)))
    focusFirstShown('#schedule-title')
  }
  // A retry takes away the notice or result that offered it, so the focus moves to the heading.
  function retry(resource: { retry: () => void }) {
    retrying(() => {
      document.getElementById('schedule-title')?.focus()
      resource.retry()
    })
  }
  function review() {
    setSelected(true)
    browse(true)
  }
  // The courses are not kept by the browser, so what the service no longer lists is dropped with a
  // notice before the schedules are made again.
  function updateCourses() {
    retry(saved)
    result.retry()
  }
  function reset() {
    setStep(undefined)
    update(ws.example ? startOwn(term, ws) : initial(term, false))
    close()
    explore()
  }
  return (
    <div className="app">
      <a
        className="skip"
        href="#schedule-title"
        onClick={(e) => {
          e.preventDefault()
          flushSync(() => browse(false))
          document.getElementById('schedule-title')?.focus()
        }}
      >
        Skip to schedule
      </a>
      <header className="app-header">
        <Brand about={() => setDialog('about')} />
        {terms.length === 1 ? (
          <span className="term-select">
            <CalendarDays />
            <span>{term.label}</span>
          </span>
        ) : (
          <label className="term-select">
            <CalendarDays />
            <select
              aria-label="Term"
              value={term.id}
              onChange={(e) => {
                focusNext('.term-select select')
                selectTerm(e.target.value)
              }}
            >
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
        )}
        <div className="top-actions">
          {!local && (
            <a className="extension-link" href={pages.home}>
              <Puzzle />
              <span>Chrome extension</span>
            </a>
          )}
          <button
            className="secondary"
            aria-label="Preferences"
            title="Preferences"
            onClick={() => setDialog('settings')}
          >
            <Settings2 />
            <span>Preferences</span>
          </button>
          <button
            className="primary"
            aria-label="Registration list"
            title="Registration list"
            disabled={!canRegister}
            onClick={() => setDialog('registration')}
          >
            <ClipboardList />
            <span>Registration list</span>
          </button>
        </div>
      </header>
      {!persisted && (
        <div role="alert" className="warning">
          This browser is not saving changes. They last until this tab closes.
        </div>
      )}
      {notice && (
        <div role="status" className="notice">
          <span>{notice}</span>
          <button className="icon" aria-label="Dismiss" onClick={() => setNotice('')}>
            <X />
          </button>
        </div>
      )}
      {/* The status stays in place so that its texts are announced, without the buttons' names. */}
      <div className={undoable && (removal ? 'notice removal' : 'notice')}>
        <span role="status">{undoable && stepText(undoable)}</span>
        {undoable && (
          <span className="notice-actions">
            <button ref={undoButton} className="text" onClick={() => undo(undoable)}>
              Undo
              <span className="visually-hidden">
                {removal ? ' removing ' + undoable.code : ' and show the example again'}
              </span>
            </button>
            <button className="icon" aria-label="Dismiss" onClick={dismissUndo}>
              <X />
            </button>
          </span>
        )}
      </div>
      <nav aria-label="Planner views" className="mobile-nav">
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
          colors={ws.colors}
          room={courseLimit - ws.codes.length}
          saved={courses}
          savedState={{
            loading: saved.loading && !saved.previous,
            error: saved.error,
            retry: saved.retry,
          }}
          open={(course) => openDetails(course)}
          prefs={prefs}
          editOpenOnly={() => setDialog('open-only')}
          optional={optional}
          toggleOptional={(code) => update(toggleOptional(ws, code))}
          selected={selected}
          setSelected={setSelected}
          toggle={toggleSaved}
          unplanned={unplanned}
          addUnplanned={addUnplanned}
          reset={() => (ws.example ? reset() : setDialog('reset'))}
        />
        <section className="schedule" aria-label="Schedule planner">
          <div className="schedule-head">
            <div>
              <h1 id="schedule-title" tabIndex={-1}>
                {ws.example ? 'Example schedule' : 'Weekly schedule'}
              </h1>
              <p>
                {omitted.length > 0 && count - omitted.length + ' of '}
                {count} {count === 1 ? 'course' : 'courses'}
                {count > 0 && summary.length === count && credits && ' · ' + credits}
                {plan && ' · ' + days + ' class ' + (days === 1 ? 'day' : 'days')}
              </p>
            </div>
            {ws.example && (
              <button className="secondary own" onClick={reset}>
                Start my own
              </button>
            )}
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
                best={bestOf(shown!)}
                items={items}
                term={term}
                updating={updating}
                average={average}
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
            <div role="status" className="unmet-status">
              {!!codes.length && !pending && current && plan && (
                <UnmetInstructors
                  unmet={unmet(shown!, term)}
                  open={(code) => {
                    const course = courses.find((c) => c.code === code)
                    if (course) openDetails(course)
                  }}
                />
              )}
            </div>
            {stale && (
              <p role="alert" className="warning">
                Could not update schedules. {beside(problem!)} Showing the last results.{' '}
                <TryAgain className="text" retry={() => retry(failed)}>
                  Try again
                </TryAgain>
              </p>
            )}
            {shown?.truncated && plan && !stale && !updating && (
              <p role="status" className="unmet">
                {shown.busy
                  ? 'The planner is busy, so some schedules may be missing. '
                  : 'There are too many combinations to check them all. Pin a section to narrow them down.'}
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
                {unplanned.length > 0 ? (
                  <>
                    <p>
                      Start with the {unplanned.length === 1 ? 'course' : 'courses'} you saved from
                      myUNT.
                    </p>
                    <button className="primary" onClick={addUnplanned}>
                      {unplanned.length === 1
                        ? 'Add ' + unplanned[0]
                        : 'Add ' + Math.min(unplanned.length, courseLimit) + ' saved courses'}
                      <ArrowRight />
                    </button>
                    {unplanned.length > 1 && (
                      <button className="secondary" onClick={explore}>
                        Choose courses
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <p>Add a course to see schedules.</p>
                    <button className="primary" onClick={explore}>
                      Find courses
                      <ArrowRight />
                    </button>
                  </>
                )}
                {term.example && (
                  <button className="text" onClick={loadExample}>
                    Load example schedule
                  </button>
                )}
                {!local && (
                  <p>
                    The <a href={pages.home}>Chrome extension</a> plans with the classes you save from
                    myUNT.
                  </p>
                )}
              </div>
            ) : problem && !stale ? (
              <div className="empty">
                {rejected ? (
                  <Refusal
                    message={problem}
                    unlisted={failed!.status === 422}
                    update={local || failed!.status === 413 ? undefined : updateCourses}
                    review={review}
                    preferences={() => setDialog('settings')}
                    clear={() => setDialog('reset')}
                  />
                ) : (
                  <Failure message={problem} retry={() => retry(failed!)} />
                )}
              </div>
            ) : pending ? (
              <div className="empty" role="status">
                Building schedules…
              </div>
            ) : !plan ? (
              <div className="empty">
                <CalendarDays />
                <h2>
                  {shown?.busy
                    ? 'The planner is busy'
                    : shown?.truncated
                      ? 'Too many combinations'
                      : 'No schedule fits'}
                </h2>
                {shown?.truncated && !shown.busy && <p>Pin a section to narrow them down.</p>}
                {shown?.reasons.map((reason) => (
                  <p key={reason}>{reason}</p>
                ))}
                <OwnDates items={undated} />
                {!shown?.truncated && codes.length > 1 && optional.length < codes.length && (
                  <p>Mark a course optional to see schedules that leave it out.</p>
                )}
                {!shown?.truncated && local && (
                  <p>
                    Schedules use the options you saved. Save more of a course in myUNT to add choices.
                  </p>
                )}
                {shown?.busy && (
                  <button className="primary" onClick={() => retry(result)}>
                    Try again
                  </button>
                )}
                <button className={shown?.busy ? 'secondary' : 'primary'} onClick={review}>
                  Review courses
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
                  <Week
                    items={items}
                    term={term}
                    blocked={(shown?.prefs ?? prefs).blocked}
                    average={average}
                    open={openDetails}
                  />
                ) : (
                  <Agenda items={items} term={term} average={average} open={openDetails} />
                )}
              </div>
            )}
          </div>
          <footer>
            {!local && <span className="footer-seats">{seatsAsOf(term)}</span>}
            <span className="footer-links">
              <button onClick={() => setDialog('about')}>About</button>
              <a href={pages.privacy} target="_blank" rel="noreferrer">
                Privacy
              </a>
            </span>
          </footer>
        </section>
      </main>
      {detail && (
        <CourseDrawer
          key={detail.code}
          course={detail}
          at={opened?.at}
          saved={local && savedDate(local.savedAt[detail.code]).text}
          close={() => {
            undoAfterDetails.current = !!removal && undoable.code === detail.code
            setOpened(undefined)
          }}
          workspace={ws}
          mark={(id, action) => change(detail, (ws) => changeSection(ws, detail, id, action))}
          toggle={toggleSaved}
          plan={plan}
          term={term}
          done={
            undoable?.code === detail.code
              ? { text: stepText(undoable), undo: () => undo(undoable) }
              : undefined
          }
          returnFocus={() =>
            document.querySelector<HTMLElement>(
              '.course-row[data-course="' + CSS.escape(detail.code) + '"] .course-link',
            ) ?? document.getElementById('schedule-title')
          }
        />
      )}
      {(dialog === 'settings' || dialog === 'open-only') && (
        <PreferencesDialog
          first={dialog === 'open-only' ? 'openOnly' : undefined}
          prefs={prefs}
          courses={courses}
          close={close}
          apply={(prefs) => update({ ...ws, prefs, option: 0 })}
        />
      )}
      {dialog === 'compare' && canCompare && (
        <Compare
          plans={plans}
          courses={scheduled}
          term={term}
          index={index}
          prefs={shown!.prefs}
          stale={stale}
          average={average}
          select={setIndex}
          close={close}
        />
      )}
      {dialog === 'registration' && canRegister && (
        <Registration items={items} term={term} close={close} />
      )}
      {dialog === 'reset' && (
        <Modal title="Clear this schedule?" close={close}>
          <div className="dialog-body">
            This removes its courses, pinned and excluded sections, and preferences.
            {local && ' Your saved courses stay saved.'}
          </div>
          <div className="dialog-actions">
            <button onClick={close}>Cancel</button>
            <button className="primary" onClick={reset}>
              Clear schedule
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'about' && <AboutDialog term={term} local={!!local} close={close} />}
    </div>
  )
}

/** What the service says about courses or sections that it refuses, with what the student can change. */
function Refusal({
  message,
  unlisted,
  update,
  review,
  preferences,
  clear,
}: {
  message: string
  /** Whether a course is no longer listed, which only `update` or a new schedule settles. */
  unlisted: boolean
  /** Loads the courses again and drops what is no longer listed, such as a pinned section. */
  update?: () => void
  review: () => void
  preferences: () => void
  clear: () => void
}) {
  return (
    <>
      <p role="alert">{message}</p>
      {update && (
        <button className="primary" onClick={update}>
          Update courses
        </button>
      )}
      {!unlisted && (
        <>
          <button className={update ? 'secondary' : 'primary'} onClick={review}>
            Review courses
          </button>
          <button className="secondary" onClick={preferences}>
            Edit preferences
          </button>
        </>
      )}
      <button className="text" onClick={clear}>
        Clear schedule
      </button>
    </>
  )
}

/** The website's planner, for the terms of the service's catalogs. */
function Website() {
  // The term to open is read once, since what the student does there changes what is kept.
  const source = useResource('terms', async (signal) => {
    const terms = websiteTerms(await api.terms(signal))
    return { terms, opened: websiteTerm(terms, webStore.read) }
  })
  const { terms = [], opened } = source.data ?? {}
  const [chosen, setChosen] = useState<string>()
  const term = terms.find((t) => t.id === chosen) ?? opened
  function choose(id: string) {
    setChosen(id)
    void webStore.write(choiceKey, choice(id))
  }
  return (
    <div className="page">
      <ServiceMessages />
      {term ? (
        <Planner key={term.id} term={term} terms={terms} store={webStore} selectTerm={choose} />
      ) : (
        <main className="startup">
          <Brand />
          {source.loading ? (
            <p role="status">Loading the Schedule Planner…</p>
          ) : (
            <Failure
              message={source.error || 'The Schedule Planner has no classes at the moment.'}
              retry={source.retry}
            />
          )}
        </main>
      )}
    </div>
  )
}

const listingPrefix = 'listing:'

/** The extension's planner, for the courses that the student saved from myUNT. */
function Extension() {
  const opened = useResource('opened', async () => ({
    store: await openExtensionStore(),
    listings: await readListings(),
  }))
  const [refreshed, setRefreshed] = useState<Awaited<ReturnType<typeof readListings>>>()
  const listings = refreshed ?? opened.data?.listings
  const unread = unreadableMessage(listings?.unread ?? [])
  // The offer goes with the listings, so the focus moves to the page they leave.
  function removeUnread() {
    // A listing that stays because a removal failed keeps its place in the message.
    void Promise.allSettled(listings!.unread.map((item) => removeListing(item.key)))
    document.querySelector('h1')?.focus()
  }
  const [dismissed, dismiss] = useState('')
  useEffect(() => {
    // A course saved, changed or removed on another page appears here without a reload. Options are
    // saved one by one, so a reading that a later one overtook is left out.
    let latest = 0
    const changed = (changes: object) => {
      if (!Object.keys(changes).some((key) => key.startsWith(listingPrefix))) return
      const reading = ++latest
      void readListings().then((read) => reading === latest && setRefreshed(read))
    }
    chrome.storage.local.onChanged.addListener(changed)
    return () => chrome.storage.local.onChanged.removeListener(changed)
  }, [])
  return (
    <div className="page">
      <ServiceMessages />
      <Message text={unread !== dismissed && unread} dismiss={() => dismiss(unread)}>
        <button className="text" onClick={removeUnread}>
          Remove them
        </button>
      </Message>
      {opened.data && listings ? (
        <SavedTerms store={opened.data.store} saved={listings.saved} />
      ) : (
        opened.error && (
          <main className="startup">
            <Brand />
            <Failure message="Could not open your saved courses." retry={opened.retry} />
          </main>
        )
      )}
    </div>
  )
}

function SavedTerms({ store, saved }: { store: Store; saved: Listings[] }) {
  const [asked] = useState(() => new URLSearchParams(location.search).get('term'))
  const [chosen, setChosen] = useState(() => openingTerm(saved, asked, store.read(choiceKey)))
  const [seen, setSeen] = useState(() => (saved[0] ? newest(saved[0]).at : ''))
  const listings = saved.find((s) => s.term.id === chosen) ?? saved[0]
  const opened = listings?.term.id
  const elsewhere = saved.find((s) => s.term.id !== opened)
  const arrived = opened && elsewhere && newest(elsewhere).at > seen ? elsewhere : undefined
  useEffect(() => {
    // The planner stays in its term when a course of another one is saved.
    if (opened) setChosen(opened)
    if (opened && opened === asked) void store.write(choiceKey, choice(opened))
  }, [opened, asked, store])
  const markSeen = () => saved[0] && setSeen(newest(saved[0]).at)
  function choose(id: string) {
    setChosen(id)
    markSeen()
    void store.write(choiceKey, choice(id))
  }
  if (!listings) return <FirstRun />
  return (
    <>
      <Message
        text={arrived && newest(arrived).code + ' saved for ' + arrived.term.label + '.'}
        dismiss={markSeen}
      >
        <button
          className="text"
          onClick={() => {
            focusNext('#schedule-title')
            choose(arrived!.term.id)
          }}
        >
          Open {arrived?.term.label}
        </button>
      </Message>
      <Planner
        key={opened}
        term={listings.term}
        terms={saved.map((s) => s.term)}
        store={store}
        local={listings}
        selectTerm={choose}
      />
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {inExtension ? (
        <NoticeGate>
          <Extension />
        </NoticeGate>
      ) : (
        <Website />
      )}
    </ErrorBoundary>
  </StrictMode>,
)
