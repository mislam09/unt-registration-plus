import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { Course, Preferences } from '../../shared/model'
import { days, range, timeValue, toMinutes } from './calendar'
import { toggle } from './state'
import { Modal } from './ui'

const checks = {
  openOnly: 'Only use open sections',
  minimizeGaps: 'Reduce gaps between classes',
  fewerDays: 'Keep more days free',
  fewerTransfers: 'Reduce campus changes',
  shorterDays: 'Avoid days longer than eight hours',
}

export function PreferencesDialog({
  prefs,
  courses,
  local,
  close,
  apply,
}: {
  prefs: Preferences
  courses: Course[]
  local: boolean
  close: () => void
  apply: (p: Preferences) => void
}) {
  const [draft, set] = useState(prefs)
  const [block, setBlock] = useState({ day: 1, start: 720, end: 780 })
  const instructors = new Map<string, string>()
  for (const course of courses) {
    for (const section of course.sections) {
      const suffix = local ? ` · ${course.code} ${section.number} (#${section.classNumber})` : ''
      for (const { id, name } of section.instructors) instructors.set(id, name + suffix)
    }
  }
  const selected = draft.preferredInstructors.filter((id) => instructors.has(id))
  const hours = draft.earliest < draft.latest
  const { travelMinutes: travel } = draft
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
          {!!instructors.size && (
            <details>
              <summary>Preferred instructors ({selected.length})</summary>
              {[...instructors].map(([id, name]) => (
                <label key={id} className="check">
                  <input
                    type="checkbox"
                    checked={draft.preferredInstructors.includes(id)}
                    onChange={() =>
                      set({ ...draft, preferredInstructors: toggle(draft.preferredInstructors, id) })
                    }
                  />
                  {name}
                </label>
              ))}
            </details>
          )}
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
