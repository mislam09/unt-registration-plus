import { useEffect, useRef, useState } from 'react'
import { counted, isLately, periodLabel } from '../../shared/grades'
import { gpaText, mainShare, shortNames } from '../../shared/instructors'
import { send } from './messages'
import type { CourseLine } from './messages'
import { Place } from './place'
import { Bar, BarKey, InstructorTable, trusted, useOpen, useRecords } from './records'

/** A course in the search results: its code and its row of the list. */
export type Result = { code: string; row: HTMLElement }

/** A course's grades in short, null without any, or why they are missing. */
type Answer = CourseLine | null | 'failed' | 'unknown'

/**
 * The grades of all listed courses, by code. Courses that join the list are asked for together, and
 * each only once, unless the student asks for those that did not load.
 */
function useSummaries(codes: string[]) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [attempt, setAttempt] = useState(0)
  const asked = useRef(new Set<string>())
  useEffect(() => {
    const fresh = [...new Set(codes)].filter((code) => !asked.current.has(code))
    if (!fresh.length) return
    for (const code of fresh) asked.current.add(code)
    void send({ type: 'summaries', codes: fresh }).then((reply) => {
      const answer = (code: string): Answer => {
        if (!reply.ok) return 'failed'
        return reply.summaries ? (reply.summaries[code] ?? null) : 'unknown'
      }
      setAnswers((now) => ({
        ...now,
        ...Object.fromEntries(fresh.map((code) => [code, answer(code)])),
      }))
    })
  }, [codes.join(), attempt])
  function retry() {
    for (const code of asked.current) if (answers[code] === 'failed') asked.current.delete(code)
    setAttempt(attempt + 1)
  }
  return [answers, retry] as const
}

/** The number of names in a wide list and in a narrow one. */
const shownNames = [3, 2]

/**
 * Who taught a course last, such as "Lately: Foxgrove 3.00 · Merrowby 2.98 · 1 more". A course that
 * was last taught years ago names the semester. The words hold for everyone named after them, and the
 * other instructors are only counted.
 */
function Lately({ latest, instructors, others }: CourseLine) {
  const lately = isLately(latest)
  const recent = instructors.filter((one) => (lately ? isLately(one.latest) : one.latest === latest))
  if (lately && !recent.length) return null
  const earlier = instructors.length - recent.length + others
  const short = shortNames(recent.map(({ name }) => name))
  // The semester takes the space of a name.
  const [wide, narrow] = shownNames.map((count) => (lately ? count : count - 1))
  const people = recent.slice(0, wide).map(({ name, gpa }, i) => (
    <span key={name} className={i < narrow ? 'person' : 'person third'}>
      <span>{short[i]}</span>
      {gpa !== null && <b>{gpaText(gpa)}</b>}
    </span>
  ))
  const more = (count: number) => (recent.length ? Math.max(0, recent.length - count) + earlier : 0)
  return (
    <>
      {lately ? <span>Lately:</span> : <span className="taught">Last taught {periodLabel(latest)}</span>}
      {people}
      {[wide, narrow].map(
        (count, i) =>
          more(count) > 0 && (
            <span key={count} className={i ? 'more narrow' : 'more wide'}>
              {more(count)} more
            </span>
          ),
      )}
    </>
  )
}

/** What a course's row shows without a click. */
function Figures({ answer }: { answer?: Answer }) {
  if (answer === null) return <p className="figures none">No grades yet</p>
  if (answer === 'failed') return <p className="figures none">Grades did not load</p>
  if (!answer || answer === 'unknown') return <p className="figures" />
  const { gpa, students, shares } = answer
  const share = mainShare(answer)
  return (
    <>
      <p className="figures">
        {gpa !== null && (
          <>
            <b>{gpaText(gpa)}</b> average GPA ·{' '}
          </>
        )}
        {share && (
          <>
            <b>{share}</b> ·{' '}
          </>
        )}
        {counted(students, 'student')}
      </p>
      <Bar shares={shares} />
    </>
  )
}

/** The grades of one course by instructor, in a panel of their own under its row. */
function Details({ code, row }: Result) {
  const answer = useRecords(code)
  const [open, toggle] = useOpen()
  return (
    <Place at={row}>
      <div className="piece panel details">
        <InstructorTable code={code} answer={answer} open={open} onToggle={toggle} />
      </div>
    </Place>
  )
}

/** What the extension adds to the search results. */
export function SearchResults({ results }: { results: Result[] }) {
  const [answers, retry] = useSummaries(results.map(({ code }) => code))
  const [open, toggle] = useOpen()
  function show(code: string) {
    toggle(code)
    if (answers[code] === 'failed') retry()
  }
  const rows = results.map(({ code, row }) => {
    const answer = answers[code]
    const expanded = open.includes(code)
    return [
      <Place key={code + row.id} at={row} beside>
        <div className="piece line">
          <Figures answer={answer} />
          <button
            className="plain"
            aria-expanded={expanded}
            aria-label={'Grades for ' + code}
            title="Grades by instructor and semester"
            onClick={(e) => trusted(e) && show(code)}
          >
            Grades <i className="chevron" aria-hidden="true" />
          </button>
          <p className="lately">{answer && typeof answer === 'object' && <Lately {...answer} />}</p>
        </div>
      </Place>,
      expanded && <Details key={code + row.id + ' details'} code={code} row={row} />,
    ]
  })
  return (
    <>
      <Place at={results[0].row.parentElement!} before>
        <div className="piece legend" aria-hidden="true">
          <div className="key">
            Grades <BarKey />
          </div>
        </div>
      </Place>
      {rows}
    </>
  )
}
