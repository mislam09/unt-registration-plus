import { useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { heldDates } from '../../frontend/src/calendar'
import { creditText } from '../../shared/credits'
import type { Credits } from '../../shared/credits'
import {
  distinctNames,
  gpaText,
  instructorText,
  mainShare,
  sameName,
  shortNames,
} from '../../shared/instructors'
import type { InstructorRecord } from '../../shared/instructors'
import { counted, periodLabel } from '../../shared/grades'
import type { Section } from '../../shared/model'
import { unverifiedCampus } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { issues } from '../../shared/site'
import { failureText, fitText } from './fit'
import { groupsOf, optionKey, optionLimit, partOf, send, tooMany } from './messages'
import type { Chosen, Command, Fit } from './messages'
import type { OptionRow, Rest } from './parser'
import { cellOf } from './parser'
import { Place } from './place'
import { InstructorTable, Link, trusted, useOpen, useRecords } from './records'

/** The class options of a course as the page shows them. */
export type Listing = {
  code: string
  /** Null when none of the options could be read. */
  capture: Capture | null
  /** When each class was first read as it is now, by class number. */
  read: Map<string, string>
  unread: number
  /** The options that the page does not show yet. */
  rest: Rest | null
  rows: OptionRow[]
  /** The grid under the panel. It is missing for a moment while myUNT redraws the page. */
  grid: HTMLElement | null
}

type Props = {
  listing: Listing
  /** Reads the page again, for a click that comes before the script has seen a change. */
  latest: () => Listing | null
  /** Calls back whenever a listing was saved or removed anywhere. Returns a function that stops it. */
  subscribe: (listener: () => void) => () => void
}

/**
 * Whether a click counts. The second click of a double click does not, so that it cannot undo what the
 * first one did.
 */
const acts = (e: SyntheticEvent<Element, MouseEvent>) => trusted(e) && e.nativeEvent.detail < 2

/** Options with their sections, dated by the class among them that was read first. */
function dated(capture: Capture, options: string[][], read: Listing['read']): Capture {
  const part = partOf(capture, options)
  const dates = part.course.sections.map((s) => read.get(s.classNumber) ?? capture.collected)
  return { ...part, collected: dates.sort()[0] }
}

/**
 * The saved options of a course. A click shows at once. Its command goes out when the one before it has
 * been answered, and what storage holds replaces the picture when all of them have been.
 */
function useSaved(term: string | undefined, code: string) {
  const [stored, setStored] = useState<Chosen | null>()
  const [credits, setCredits] = useState<Credits | null>()
  const [wanted, want] = useState<Set<string>>()
  const [message, say] = useState('')
  const [failed, fail] = useState<{ key: string; text: string }>()
  const queue = useRef(Promise.resolve())
  const waiting = useRef(0)
  const turn = useRef(0)
  async function load() {
    if (!term) return
    const own = ++turn.current
    const reply = await send({ type: 'chosen', term, code })
    if (!reply.ok || own !== turn.current) return
    setStored(reply.chosen ?? null)
    setCredits(reply.credits ?? null)
  }
  function change(command: Command, after?: Set<string>, key?: string) {
    turn.current++
    waiting.current++
    if (after) {
      want(after)
      say('')
      fail(undefined)
    }
    queue.current = queue.current.then(async () => {
      const reply = await send(command)
      if (reply.ok) setStored(reply.chosen ?? null)
      else if (after) {
        say(reply.error)
        if (key) fail({ key, text: failureText(reply.error, command.type === 'drop') })
      }
      waiting.current--
      if (!reply.ok && !waiting.current) await load()
      if (!waiting.current) want(undefined)
    })
  }
  return {
    stored,
    credits,
    held: wanted ?? new Set(stored?.options.map(optionKey)),
    message,
    failed,
    say,
    load,
    change,
    settled: () => queue.current,
  }
}

/** How each option fits the other saved courses of the term, by option. */
function useFits(capture: Capture | null) {
  const [fits, setFits] = useState<Record<string, Fit | null>>({})
  const turn = useRef(0)
  async function load() {
    if (!capture) return
    const own = ++turn.current
    const groups = groupsOf(capture.course.options)
    const replies = await Promise.all(
      groups.map((options) => send({ type: 'fits', capture: partOf(capture, options) })),
    )
    if (own !== turn.current) return
    const answers = groups.flatMap((options, i) => {
      const reply = replies[i]
      const known = reply.ok ? reply.fits : undefined
      return known ? options.map((option, k) => [optionKey(option), known[k]]) : []
    })
    setFits(Object.fromEntries(answers))
  }
  return { fits, load }
}

// Every date takes the same width, in each locale's default calendar. The default format does not give
// that: the Persian calendar writes some days with one digit.
const dateParts = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
const dateText = (date: Date) => date.toLocaleDateString(undefined, dateParts)

/** Such as "2 of 7 options saved, plus 1 not listed". */
const countText = (saved: number, shown: number, hidden: number) =>
  `${saved} of ${counted(shown, 'option')} saved` + (hidden ? `, plus ${hidden} not listed` : '')

const seatsText = (date: Date) => 'Seats as of ' + dateText(date)

/** The longest message that can take the place of the notes. */
const longestMessage = 'UNT Registration Plus was updated. Reload this page to keep using it.'

/** Text that the page's find command does not search, in a space that does not depend on it. */
const Drawn = ({ text, size = text }: { text: string; size?: string }) => (
  <span className="drawn" data-text={text} data-size={size} />
)

/** What the page tells about the course beside its options, first how to get those that are missing. */
function courseNotes({ course }: Capture, rest: Rest | null) {
  return [
    ...(rest
      ? [
          rest.button
            ? 'Select “' + rest.button + '” under the list to see the rest'
            : `The page shows ${course.options.length} of ${rest.total} options`,
        ]
      : []),
    ...(course.credits === null ? [] : [creditText(course)]),
  ]
}

const howToAddCredits = 'Open Course Information above to save the credits too.'

/** What stands in place of the notes before the first save. It is longer than a date of seats. */
const howToSave = 'In the list below, select Save beside each option you want.'

/** What stands in place of credits that the page does not show. It asks for none that are saved. */
function creditNote(saved: Credits | null | undefined) {
  if (saved === undefined) return ''
  return saved ? creditText(saved) : howToAddCredits
}

/** Notes that depend on what is saved are drawn as one text, as far apart as the others. */
const together = (...notes: string[]) => notes.filter(Boolean).join('\u2003')

const sectionsOf = (capture: Capture, classes: string[]) =>
  classes.map((number) => capture.course.sections.find((s) => s.classNumber === number)!)

/** Such as "Save option 3, sections 400 and 305". */
function saveLabel(number: string, sections: Section[]) {
  const numbers = sections.map((s) => s.number)
  const last = numbers.pop()
  const listed = numbers.length ? `sections ${numbers.join(', ')} and ${last}` : 'section ' + last
  return `Save option ${number}, ${listed}`
}

/**
 * The exact dates of the classes that have some of their own, or where the page has them. Such as
 * "Jan 30 – 31, Feb 27 – 28", with the section before it where an option has more than one.
 */
const datesOf = (sections: Section[]) =>
  sections
    .filter((s) => s.detailDates)
    .map((s) => {
      const dates =
        s.detailDates === 'read'
          ? heldDates(s, s.meetings, { starts: '', ends: '' })
          : 'Exact dates under Meeting Information'
      return sections.length > 1 ? `Section ${s.number}: ${dates}` : dates
    })

/** The campuses of the rooms whose codes tell it. */
const campuses = (sections: Section[]) => [
  ...new Set(
    sections.flatMap((s) =>
      s.meetings.flatMap(({ campus }) => (campus && campus !== unverifiedCampus ? [campus] : [])),
    ),
  ),
]

/**
 * An instructor's average in a grid cell. Someone who teaches the option alone needs no name, since the
 * cell shows it above.
 */
function Person({ record, name }: { record?: InstructorRecord; name?: string }) {
  const { here, earlier, elsewhere } = record ?? {}
  const [average, rest] = here
    ? [
        here.gpa === null ? mainShare(here) : gpaText(here.gpa) + ' GPA',
        counted(here.students, 'student'),
      ]
    : elsewhere?.gpa != null
      ? name
        ? [gpaText(elsewhere.gpa), 'elsewhere']
        : [gpaText(elsewhere.gpa) + ' GPA', 'in other courses']
      : [null, earlier ? 'last taught ' + periodLabel(earlier) : 'no grades yet']
  return (
    <li className={name ? undefined : 'alone'} title={record && instructorText(record)}>
      {name && <span className="who">{name}</span>}
      {record && (
        <>
          {average && <b>{average}</b>}
          <span className={average && here ? 'count' : undefined}>{rest}</span>
        </>
      )}
    </li>
  )
}

/** The panel above a course's class options and what stands in the cells of each one. */
export function ClassOptions({ listing, latest, subscribe }: Props) {
  const { code, capture, read, unread, rest, rows, grid } = listing
  const names =
    capture &&
    distinctNames(capture.course.sections.flatMap((s) => s.instructors.map((i) => i.name))).filter(
      (name) => name.length <= 120,
    )
  const answer = useRecords(code, names ?? undefined)
  const [open, toggleOpen] = useOpen()
  const saved = useSaved(capture?.term, code)
  const { fits, load: loadFits } = useFits(capture)
  const { held, stored } = saved
  const [sure, ask] = useState(false)
  const [found, find] = useState<HTMLElement>()
  const saveAll = useRef<HTMLButtonElement>(null)
  const saveButtons = useRef(new Map<HTMLElement, HTMLButtonElement | null>())

  const load = useRef(() => {})
  load.current = () => {
    void saved.load()
    void loadFits()
  }
  useEffect(() => {
    load.current()
    return subscribe(() => load.current())
  }, [])
  // The page's options as they are now, apart from the time at which they were read.
  const shown = capture && JSON.stringify(capture.course)
  const compared = useRef(shown)
  useEffect(() => {
    if (compared.current !== shown) void loadFits()
    compared.current = shown
  }, [shown])
  // Once for each state of the page, the saved options that it shows take over what is new on it. A
  // class that reads as before keeps its saved seats, which another tab may have read since.
  const updated = useRef<string>(undefined)
  const before = useRef<Listing['read']>(new Map())
  useEffect(() => {
    if (!capture || !shown || stored === undefined || updated.current === shown) return
    updated.current = shown
    const kept = new Set(stored?.options.map(optionKey))
    const options = capture.course.options.filter((option) => kept.has(optionKey(option)))
    const shownClasses = [...new Set(options.flat())]
    const changed = shownClasses.filter((n) => read.get(n) !== before.current.get(n))
    before.current = read
    if (!options.length) return
    const dates = changed.map((n) => read.get(n)!).sort()
    const part = dated(capture, options, read)
    saved.change({
      type: 'refresh',
      capture: { ...part, collected: dates[0] ?? part.collected },
      changed,
    })
  }, [shown, stored === undefined])

  const options = capture?.course.options ?? []
  const count = options.filter((option) => held.has(optionKey(option))).length
  const all = options.map(optionKey)

  function toggle(key: string, row: HTMLElement) {
    // Changes in the grid can precede their observation. The option has to be where it was clicked.
    const now = latest()
    const here = now?.rows.find((one) => one.row === row)
    if (!now?.capture || !here || optionKey(here.classes) !== key) return
    const { term } = now.capture
    const after = new Set(held)
    if (after.delete(key))
      saved.change({ type: 'drop', term, code, options: [here.classes] }, after, key)
    else
      saved.change(
        { type: 'choose', capture: dated(now.capture, [here.classes], now.read) },
        after.add(key),
        key,
      )
  }
  function chooseAll() {
    const now = latest()
    if (!now?.capture) return
    const { options } = now.capture.course
    const after = new Set([...held, ...options.map(optionKey)])
    if (after.size > optionLimit) return saved.say(tooMany)
    saved.change({ type: 'choose', capture: dated(now.capture, options, now.read) }, after)
  }
  function removeAll() {
    if (!capture) return
    // The button goes with the last saved option, so the focus moves to the one that stays.
    saveAll.current?.focus()
    saved.change({ type: 'drop', term: capture.term, code }, new Set())
  }
  async function openPlanner() {
    await saved.settled()
    const course = held.size && capture ? { term: capture.term, code } : {}
    const reply = await send({ type: 'open', ...course })
    if (!reply.ok) saved.say(reply.error)
  }
  /** The options in which this instructor teaches a class. */
  function optionsOf(name: string) {
    const taught = rows.filter((row) =>
      sectionsOf(capture!, row.classes).some((s) => s.instructors.some((i) => sameName(i.name, name))),
    )
    return {
      numbers: taught.map(({ number }) => number),
      show() {
        const [{ row }] = taught
        row.scrollIntoView({ block: 'center' })
        saveButtons.current.get(row)?.focus({ preventScroll: true })
        find(row)
      },
    }
  }
  if (!grid) return null

  // Until the first save is stored, the date is that of the options on the page.
  const collected = stored?.collected ?? (capture && dated(capture, options, read).collected)
  const seats = collected ? seatsText(new Date(collected)) : ''
  const unknown = capture?.course.credits === null
  // The rest of a long list has its share of the saved options, as far as anyone can tell.
  const total = rest?.total ?? options.length
  const inTotal = rest ? Math.min(held.size, total) : count
  return (
    <>
      <Place at={grid} before>
        <div className="piece panel">
          <div className="head">
            <b>UNT Registration Plus</b>
            {capture && (
              <p role="status">
                <Drawn
                  text={countText(inTotal, total, held.size - inTotal)}
                  size={countText(total, total, 100)}
                />
              </p>
            )}
            <div className="actions">
              {capture && (
                <>
                  <button
                    className={!held.size ? 'plain gone' : sure ? 'plain ask' : 'plain'}
                    inert={!held.size}
                    onClick={(e) => acts(e) && (sure ? removeAll() : ask(true))}
                    onBlur={() => ask(false)}
                  >
                    <Drawn text={sure ? 'Confirm' : 'Remove all'} size="Remove all" />
                  </button>
                  <button
                    ref={saveAll}
                    className="plain"
                    aria-disabled={all.every((key) => held.has(key))}
                    onClick={(e) => acts(e) && all.some((key) => !held.has(key)) && chooseAll()}
                  >
                    {rest ? 'Save all shown' : 'Save all'}
                  </button>
                </>
              )}
              <button
                className={held.size ? 'primary' : undefined}
                onClick={(e) => acts(e) && void openPlanner()}
              >
                Open planner <span aria-hidden="true">↗</span>
              </button>
            </div>
          </div>
          {(!capture || unread > 0) && (
            <p className="warn">
              {!capture
                ? 'The class options on this page could not be read.'
                : counted(unread, 'option') + ' could not be read and cannot be saved.'}{' '}
              <Link href={issues}>Report this problem</Link>
            </p>
          )}
          <div className="notes">
            <p className={saved.message ? 'hint gone' : 'hint'} inert={!!saved.message}>
              {capture && (
                <>
                  {courseNotes(capture, rest).map((note) => (
                    <span key={note}>{note}</span>
                  ))}
                  <Drawn
                    text={
                      held.size ? together(unknown ? creditNote(saved.credits) : '', seats) : howToSave
                    }
                    size={
                      unknown ? together(howToAddCredits, seatsText(new Date(2000, 11, 28))) : howToSave
                    }
                  />
                </>
              )}
            </p>
            <p role="status">
              <Drawn text={saved.message} size={longestMessage} />
            </p>
          </div>
          {code && (
            <InstructorTable
              code={code}
              names={names ?? undefined}
              within={rest ? ` in the ${counted(rows.length, 'option')} shown` : ''}
              optionsOf={capture ? optionsOf : undefined}
              answer={answer}
              open={open}
              onToggle={toggleOpen}
            />
          )}
        </div>
      </Place>
      {capture &&
        rows.map((row, i) => {
          const key = optionKey(row.classes)
          const sections = sectionsOf(capture, row.classes)
          const people = distinctNames(sections.flatMap((s) => s.instructors.map((p) => p.name)))
          const short = people.length > 1 ? shortNames(people) : []
          const places = campuses(sections).join(', ')
          const dates = datesOf(sections)
          const problem = saved.failed?.key === key ? saved.failed.text : ''
          const fit = problem ? { text: problem, whole: problem, clash: true } : fitText(fits[key])
          const cells = {
            // Without a number, an option can still be saved beside its classes.
            save: cellOf(row, 'OPTION_DESCR') ?? cellOf(row, 'CMPNT_DESCR'),
            fits: cellOf(row, 'CMPNT_DESCR'),
            dates: dates.length ? cellOf(row, 'MTG_DT_LONG') : null,
            campus: places ? cellOf(row, 'MTG_LOC_LONG') : null,
            people: people.length ? cellOf(row, 'INSTR_LONG') : null,
          }
          // Two rows may list the same classes.
          const before = rows.slice(0, i).filter((other) => optionKey(other.classes) === key).length
          return [
            cells.save && (
              <Place key={key + ' save ' + before} at={cells.save}>
                <div className="piece cell">
                  <button
                    ref={(button) => void saveButtons.current.set(row.row, button)}
                    className={row.row === found ? 'save found' : 'save'}
                    onBlur={() => find(undefined)}
                    title={held.has(key) ? 'Select to remove' : undefined}
                    aria-label={saveLabel(row.number, sections)}
                    aria-pressed={held.has(key)}
                    aria-description={fit.whole || undefined}
                    onClick={(e) => acts(e) && toggle(key, row.row)}
                  >
                    <Drawn text={held.has(key) ? 'Saved' : 'Save'} size="Saved" />
                  </button>
                </div>
              </Place>
            ),
            cells.fits && (
              <Place key={key + ' fits ' + before} at={cells.fits}>
                <div className="piece cell fits">
                  <span
                    className={fit.clash ? 'warn' : undefined}
                    data-text={fit.text}
                    title={fit.whole}
                  />
                </div>
              </Place>
            ),
            cells.dates && (
              <Place key={key + ' dates ' + before} at={cells.dates}>
                <div className="piece cell dates">
                  {dates.map((text) => (
                    <p key={text}>{text}</p>
                  ))}
                </div>
              </Place>
            ),
            cells.campus && (
              <Place key={key + ' campus ' + before} at={cells.campus}>
                <div className="piece cell campus">{places}</div>
              </Place>
            ),
            cells.people && (
              <Place key={key + ' people ' + before} at={cells.people}>
                <div className="piece cell people">
                  <ul>
                    {people.map((name, i) => (
                      <Person
                        key={name}
                        name={short[i]}
                        record={answer.records?.instructors.find((r) => sameName(r.name, name))}
                      />
                    ))}
                  </ul>
                </div>
              </Place>
            ),
          ]
        })}
    </>
  )
}
