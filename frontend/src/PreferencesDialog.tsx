import { useEffect, useId, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { Course, Preferences } from '../../shared/model'
import { counted } from '../../shared/grades'
import { instructorText, sameName } from '../../shared/instructors'
import type { CourseRecords } from '../../shared/instructors'
import { days, range, timeValue, toMinutes } from './calendar'
import { recordOf, teachersOf, useRecords } from './records'
import type { Teacher } from './records'
import { Modal, TryAgain, beside } from './ui'

const checks = {
  openOnly: 'Only use open sections',
  minimizeGaps: 'Reduce gaps between classes',
  fewerDays: 'Keep more days free',
  fewerTransfers: 'Reduce campus changes',
  shorterDays: 'Avoid days longer than eight hours',
}

const sectionsText = ({ sections }: Teacher) =>
  (sections.length === 1 ? 'Section ' : 'Sections ') + sections.map((s) => s.number).join(', ')

/** A course with more instructors than this opens its list only when one of them is chosen. */
const listedAtOnce = 12

/** The instructors of a course as every list has them, the highest average first. */
function CourseInstructors({
  course,
  records,
  chosen,
  choose,
}: {
  course: Course
  records?: CourseRecords
  chosen: string[]
  choose: (ids: string[]) => void
}) {
  const note = useId()
  const place = ({ name }: Teacher) =>
    records?.instructors.findIndex((record) => sameName(record.name, name)) ?? 0
  const teachers = teachersOf(course).toSorted((a, b) => place(a) - place(b))
  const isChosen = ({ ids }: Teacher) => ids.some((id) => chosen.includes(id))
  const [open, setOpen] = useState(teachers.length <= listedAtOnce || teachers.some(isChosen))
  if (!teachers.length) return null
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {course.code} <small>{counted(teachers.length, 'instructor')}</small>
      </summary>
      {teachers.map((teacher, n) => {
        const { name, ids } = teacher
        const record = recordOf(records, name)
        return (
          <div key={ids[0]} className="preferred">
            <label className="check">
              <input
                type="checkbox"
                checked={isChosen(teacher)}
                aria-describedby={note + n}
                onChange={() =>
                  choose([
                    ...chosen.filter((id) => !ids.includes(id)),
                    ...(isChosen(teacher) ? [] : ids),
                  ])
                }
              />
              <span>
                {name}
                <span className="visually-hidden"> · {course.code}</span>
              </span>
            </label>
            <small id={note + n}>
              {[record && instructorText(record), sectionsText(teacher)].filter(Boolean).join(' · ')}
            </small>
          </div>
        )
      })}
    </details>
  )
}

/**
 * The instructors that a schedule can prefer, by course, each with their sections and what the grades
 * say. A catalog knows a person by one id, so a choice there counts in every course they teach.
 */
function PreferredInstructors({
  courses,
  chosen,
  choose,
}: {
  courses: Course[]
  chosen: string[]
  choose: (ids: string[]) => void
}) {
  const grades = useRecords(courses)
  const teachers = courses.flatMap(teachersOf)
  if (!teachers.length) return null
  const people = teachers.filter(({ ids }) => ids.some((id) => chosen.includes(id)))
  return (
    // The grades are there to choose by, so their list opens with the dialog.
    <details open>
      <summary>Preferred instructors ({new Set(people.map(({ ids }) => ids[0])).size})</summary>
      <div role="status">
        {grades.error ? (
          <p className="warning">
            Grades did not load. {beside(grades.error)}{' '}
            <TryAgain className="text" retry={grades.retry}>
              Try again
            </TryAgain>
          </p>
        ) : (
          grades.loading && <p>Loading grades…</p>
        )}
      </div>
      {courses.map((course) => (
        <CourseInstructors
          key={course.code}
          course={course}
          records={grades.of(course.code)}
          chosen={chosen}
          choose={choose}
        />
      ))}
    </details>
  )
}

export function PreferencesDialog({
  prefs,
  courses,
  first,
  close,
  apply,
}: {
  prefs: Preferences
  courses: Course[]
  /** The check that the student came for, which takes the focus when the dialog opens. */
  first?: keyof typeof checks
  close: () => void
  apply: (p: Preferences) => void
}) {
  const [draft, set] = useState(prefs)
  const [block, setBlock] = useState({ day: 1, start: 720, end: 780 })
  const hours = draft.earliest < draft.latest
  const { travelMinutes: travel } = draft
  const sought = useRef<HTMLInputElement>(null)
  useEffect(() => sought.current?.focus(), [])
  const reachable = Number.isInteger(travel) && travel >= 0 && travel <= 180
  return (
    <Modal title="Schedule preferences" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          apply(draft)
          close()
        }}
      >
        <div className="dialog-body preferences">
          <div className="form-grid">
            <label>
              Prefer starting after
              <input
                type="time"
                required
                value={timeValue(draft.earliest)}
                onChange={(e) => set({ ...draft, earliest: toMinutes(e.target.value) })}
              />
            </label>
            <label>
              Prefer finishing by
              <input
                type="time"
                required
                value={timeValue(draft.latest)}
                onChange={(e) => set({ ...draft, latest: toMinutes(e.target.value) })}
              />
            </label>
            {!hours && (
              <p className="span warning" role="alert">
                {Number.isNaN(draft.earliest + draft.latest)
                  ? 'Choose a start and a finish time.'
                  : 'Choose a finish time after your start time.'}
              </p>
            )}
            <label className="span">
              Minimum travel between campuses (minutes)
              <input
                type="number"
                min={0}
                max={180}
                required
                value={Number.isNaN(travel) ? '' : travel}
                onChange={(e) => set({ ...draft, travelMinutes: e.target.valueAsNumber })}
              />
            </label>
            {!reachable && (
              <p className="span warning" role="alert">
                Enter whole minutes from 0 to 180.
              </p>
            )}
          </div>
          <p className="muted">
            Schedules leave this much time between classes on different campuses. Schedules with classes
            outside your preferred hours rank lower.
          </p>
          {(Object.keys(checks) as (keyof typeof checks)[]).map((k) => (
            <label key={k} className="check">
              <input
                ref={k === first ? sought : undefined}
                type="checkbox"
                checked={draft[k]}
                onChange={(e) => set({ ...draft, [k]: e.target.checked })}
              />
              {checks[k]}
            </label>
          ))}
          <h3>Unavailable times</h3>
          {draft.blocked.map((b, i) => (
            <div key={i} className="block-row">
              {days[b.day - 1]} · {range(b)}
              <button
                type="button"
                aria-label="Remove time block"
                className="icon"
                onClick={() => set({ ...draft, blocked: draft.blocked.filter((_, n) => n !== i) })}
              >
                <X />
              </button>
            </div>
          ))}
          <fieldset className="block-input">
            <legend className="visually-hidden">Add an unavailable time</legend>
            <label>
              Day
              <select value={block.day} onChange={(e) => setBlock({ ...block, day: +e.target.value })}>
                {days.map((d, i) => (
                  <option key={d} value={i + 1}>
                    {d.slice(0, 3)}
                  </option>
                ))}
              </select>
            </label>
            {(['start', 'end'] as const).map((k) => (
              <label key={k}>
                {k === 'start' ? 'From' : 'Until'}
                <input
                  type="time"
                  value={timeValue(block[k])}
                  onChange={(e) => setBlock({ ...block, [k]: toMinutes(e.target.value) })}
                />
              </label>
            ))}
            <button
              type="button"
              className="secondary"
              disabled={
                !(block.start < block.end) ||
                draft.blocked.length >= 30 ||
                draft.blocked.some(
                  (b) => b.day === block.day && b.start === block.start && b.end === block.end,
                )
              }
              onClick={() => set({ ...draft, blocked: [...draft.blocked, block] })}
            >
              <Plus />
              Add
            </button>
          </fieldset>
          {!(block.start < block.end) && (
            <p className="warning">End time must be later than start time.</p>
          )}
          <PreferredInstructors
            courses={courses}
            chosen={draft.preferredInstructors}
            choose={(preferredInstructors) => set({ ...draft, preferredInstructors })}
          />
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!hours || !reachable}>
            Apply preferences
          </button>
        </div>
      </form>
    </Modal>
  )
}
