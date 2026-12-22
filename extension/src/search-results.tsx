import { useEffect, useRef, useState } from 'react'
import { counted, isLately, periodLabel } from '../../shared/grades'
import { gpaText, mainShare, passed, shortNames } from '../../shared/instructors'
import { send } from './messages'
import type { CourseLine } from './messages'
import { Place } from './place'
import { Bar, BarKey, InstructorTable, trusted, useOpen, useRecords } from './records'

/** A course in the search results: its code, its title if there is one, and its row of the list. */
export type Result = { code: string; title: string; row: HTMLElement }

/** A course's grades in short, null without any, or why they are missing. */
type Answer = CourseLine | null | 'failed' | 'unknown'

/** The titles of these courses, but not of one that is listed twice with different titles. */
function titlesOf(results: Result[], codes: string[]) {
  const titles: Record<string, string> = {}
  for (const code of codes) {
    const [title, ...others] = new Set(results.filter((r) => r.code === code).map((r) => r.title))
    if (title && !others.length) titles[code] = title
  }
  return titles
}

/**
 * The grades of all listed courses, by code. Courses that join the list are asked for together, and
 * each only once, unless the student asks for those that did not load. Their titles go along, for the
 * worker to keep.
 */
function useSummaries(results: Result[]) {
  const codes = results.map(({ code }) => code)
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [attempt, setAttempt] = useState(0)
  const asked = useRef(new Set<string>())
  /** Whether the next question is a second attempt, which the worker then lets through at once. */
  const again = useRef(false)
  useEffect(() => {
    const fresh = [...new Set(codes)].filter((code) => !asked.current.has(code))
    if (!fresh.length) return
    for (const code of fresh) asked.current.add(code)
    const titles = titlesOf(results, fresh)
    const question = { type: 'summaries', codes: fresh, titles, again: again.current } as const
    again.current = false
    void send(question).then((reply) => {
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
    const failed = Object.keys(answers).filter((code) => answers[code] === 'failed')
    if (!failed.length) return
    for (const code of failed) asked.current.delete(code)
    setAnswers((now) =>
      Object.fromEntries(Object.entries(now).filter(([code]) => !failed.includes(code))),
    )
    again.current = true
    setAttempt(attempt + 1)
  }
  return [answers, retry] as const
}

/** The number of names in a wide list and in a narrow one. */
const shownNames = [3, 2]

/**
 * Who taught a course last, such as "Taught recently: Foxgrove 3.00 · Merrowby 2.98 · 1 more". A course
 * that was last taught years ago names the semester. The words hold for everyone named after them, and
 * the other instructors are only counted.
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
      {lately ? (
        <span>Taught recently:</span>
      ) : (
        <span className="taught">Last taught {periodLabel(latest)}</span>
      )}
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
            <b>{passed(share)}</b> ·{' '}
          </>
        )}
        {counted(students, 'student')}
      </p>
      <Bar shares={shares} />
    </>
  )
}

/**
 * The grades of one course by instructor, in a panel of their own under its row. A second attempt here
 * is one for the rows of the list as well.
 */
function Details({ code, row, onRetry }: Omit<Result, 'title'> & { onRetry: () => void }) {
  const records = useRecords(code)
  const [open, toggle] = useOpen()
  const answer = {
    ...records,
    retry() {
      records.retry()
      onRetry()
    },
  }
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
  const [answers, retry] = useSummaries(results)
  const [open, toggle] = useOpen()
  function show(code: string) {
    toggle(code)
    if (answers[code] === 'failed' && !open.includes(code)) retry()
  }
  const failed = results.some(({ code }) => answers[code] === 'failed')
  const rows = results.map(({ code, row }) => {
    const answer = answers[code]
    const expanded = open.includes(code)
    return [
      <Place key={code + row.id} at={row} beside>
        <div className="piece line">
          <Figures answer={answer} />
          <button
            className={answer === null && !expanded ? 'plain none' : 'plain'}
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
      expanded && <Details key={code + row.id + ' details'} code={code} row={row} onRetry={retry} />,
    ]
  })
  return (
    <>
      <Place at={results[0].row.parentElement!} before>
        <div className="piece legend">
          <div className="key" aria-hidden="true">
            <b>UNT Registration Plus</b>
            <span>Past grades</span>
            <BarKey />
          </div>
          {failed && (
            <div className="key">
              <b aria-hidden="true">UNT Registration Plus</b>
              <span role="alert">Grades did not load.</span>
              <button className="plain" onClick={(e) => trusted(e) && retry()}>
                Try again
              </button>
            </div>
          )}
        </div>
      </Place>
      {rows}
    </>
  )
}
