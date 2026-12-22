import { useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { counted, formerCodeText, periodLabel } from '../../shared/grades'
import type { Share } from '../../shared/grades'
import {
  barParts,
  barShares,
  gpaText,
  instructorText,
  mainShare,
  namesWithoutGrades,
  passed,
  reviewsUrl,
  sameName,
  sharesText,
} from '../../shared/instructors'
import type { CourseRecords, InstructorRecord, Totals } from '../../shared/instructors'
import { gradeCredit, pages } from '../../shared/site'
import { send } from './messages'
import type { Reply } from './messages'
import { ranges } from './ranges'

/**
 * Whether the browser marks this event as the student's own input. A script that obtained a control
 * cannot act through it.
 */
export const trusted = ({ nativeEvent }: SyntheticEvent) => nativeEvent.isTrusted

/** A link that opens a tab. On the link itself the title would be read out once more after the label. */
export function Link({ href, label, children }: { href: string; label?: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" aria-label={label}>
      <span title={label}>{children}</span>
    </a>
  )
}

/**
 * The records of a course and these instructors, or without names of everyone who taught it, once
 * `wanted`. The course's own grades come first. The other courses of the instructors without grades in
 * it follow as soon as they are known.
 */
export function useRecords(code: string, names?: string[], wanted = true) {
  const [reply, setReply] = useState<Reply>()
  const [asking, setAsking] = useState(false)
  const turn = useRef(0)
  async function ask(again = false) {
    const own = ++turn.current
    setAsking(true)
    const answer = await send({ type: 'records', code, names, again })
    if (own !== turn.current) return
    setReply(answer)
    setAsking(false)
    if (!names || !answer.ok || !answer.records || !namesWithoutGrades(answer.records).length) return
    const whole = await send({ type: 'records', code, names, others: true })
    if (own === turn.current && whole.ok) setReply(whole)
  }
  useEffect(() => {
    if (code && wanted) void ask()
    return () => void turn.current++
  }, [code, JSON.stringify(names), wanted])
  return {
    records: reply?.ok ? reply.records : undefined,
    problem: reply && !reply.ok ? reply : undefined,
    loading: asking || !reply,
    retry: (): void => void ask(true),
  }
}
export type Records = ReturnType<typeof useRecords>

/** The shares of the grades as a bar, with the same in words. */
export function Bar({ shares }: { shares?: Share[] }) {
  if (!shares?.length) return <span className="bar" />
  return (
    <span className="bar full" role="img" title={sharesText(shares)}>
      {barShares(shares).map(
        ([grade, percent]) =>
          percent > 0 && <i key={grade} className={'grade-' + grade} style={{ flexGrow: percent }} />,
      )}
    </span>
  )
}

const keyTitles: Record<string, string> = {
  W: 'W: withdrew',
  Other: 'Other: grades such as P, NP or I',
}

/** What the colors of the bars stand for, whose own labels say it in words. */
export const BarKey = () => (
  <span className="parts" aria-hidden="true">
    {barParts.map((grade) => (
      <span key={grade} title={keyTitles[grade]}>
        <i className={'grade-' + grade} />
        {grade}
      </span>
    ))}
  </span>
)

const chevron = <i className="chevron" aria-hidden="true" />

/** The cells for an average, a bar and a number of students. */
function Figures({ totals }: { totals?: Totals }) {
  return (
    <>
      <td className="gpa" title={(totals && passed(mainShare(totals))) || undefined}>
        {totals?.gpa != null ? (
          <>
            {gpaText(totals.gpa)}
            <span className="unit"> GPA</span>
          </>
        ) : (
          totals && mainShare(totals)
        )}
      </td>
      <td className="spread">
        <Bar shares={totals?.shares} />
      </td>
      <td className="students">
        {totals && (
          <>
            {totals.students.toLocaleString('en-US')}
            <span className="unit">{totals.students === 1 ? ' student' : ' students'}</span>
          </>
        )}
      </td>
    </>
  )
}

type Line = Totals & {
  key: string
  name: string
  title?: string | null
  latest?: string
  /** The average in the newest semester. */
  recent?: number | null
}

/** The options of the page that an instructor teaches, and what brings the first of them into view. */
export type Taught = { numbers: string[]; show: () => void }

/** One line of a table within the table: a semester, or another course. */
const lines = (items: Line[], options: boolean) =>
  items.map(({ key, name, title, latest, recent, ...totals }) => (
    <tr key={key}>
      <td className="name">
        {name}
        {title && <small> {title}</small>}
      </td>
      <Figures totals={totals} />
      <Last latest={latest} gpa={recent} />
      {options && <td className="options" />}
      <td className="links" />
    </tr>
  ))

/** When a course was last taught, with the average in that semester. */
function Last({ latest, gpa }: { latest?: string; gpa?: number | null }) {
  return (
    <td className="last">
      {latest && (
        <>
          <span className="taught">last taught </span>
          {periodLabel(latest)}
          {gpa != null && <span className="unit"> · {gpaText(gpa)}</span>}
        </>
      )}
    </td>
  )
}

type RowProps = {
  name: string
  /** What stands in place of the figures of someone without grades. */
  none?: string
  totals?: Totals & { latest: string }
  recent?: number | null
  inside: Line[]
  label: string
  open: boolean
  onToggle: () => void
  whole?: boolean
  /** Null in the row of the whole course, and missing from a table without options. */
  taught?: Taught | null
}

/** A row that opens the lines behind its figures, if there are any. */
function Row(props: RowProps) {
  const { name, none, totals, recent, inside, label, open, onToggle, whole, taught } = props
  const opens = inside.length > 0
  const numbers = taught && ranges(taught.numbers)
  const stop = (e: SyntheticEvent) => e.stopPropagation()
  return (
    <>
      <tbody className={whole ? 'whole' : undefined}>
        <tr
          className={opens ? 'opens' : undefined}
          onClick={opens ? (e) => trusted(e) && onToggle() : undefined}
        >
          <td className="name">
            {opens ? (
              <button aria-expanded={open} title={label}>
                {chevron}
                <span>{name}</span>
              </button>
            ) : (
              <span className="still">
                {chevron}
                <span>{name}</span>
              </span>
            )}
          </td>
          {none ? (
            <td className="none" colSpan={4}>
              {none}
            </td>
          ) : (
            <>
              <Figures totals={totals} />
              <Last latest={totals?.latest} gpa={recent} />
            </>
          )}
          {taught !== undefined && (
            <td className="options" onClick={stop}>
              {taught && (
                <button
                  aria-label={`Option${taught.numbers.length > 1 ? 's' : ''} ${numbers} with ${name}`}
                  title={
                    taught.numbers.length > 1
                      ? `Options ${numbers}. Show the first`
                      : `Show option ${numbers}`
                  }
                  onClick={(e) => trusted(e) && taught.show()}
                >
                  <span className="unit">{taught.numbers.length > 1 ? 'Options ' : 'Option '}</span>
                  {numbers}
                </button>
              )}
            </td>
          )}
          <td className="links" onClick={stop}>
            {!whole && (
              <Link href={reviewsUrl(name)} label={`Reviews of ${name} on Rate My Professors`}>
                Reviews
              </Link>
            )}
          </td>
        </tr>
      </tbody>
      {open && opens && <tbody className="more">{lines(inside, taught !== undefined)}</tbody>}
    </>
  )
}

/** The lines that a click on an instructor opens: the semesters here, else the other courses. */
function behind({ here, elsewhere }: InstructorRecord): Line[] {
  if (here) return semesters(here)
  return (elsewhere?.courses ?? []).map((course) => ({
    ...course,
    key: course.code,
    name: course.code,
  }))
}

const semesters = ({ semesters }: NonNullable<CourseRecords['course']>): Line[] =>
  semesters.map((semester) => ({
    ...semester,
    key: semester.period,
    name: periodLabel(semester.period),
  }))

/** The semesters that the figures cover, such as "Spring 2023 to Fall 2025". */
function span({ semesters }: NonNullable<CourseRecords['course']>) {
  const [last, first] = [semesters[0].period, semesters.at(-1)!.period].map(periodLabel)
  return first === last ? last : first + ' to ' + last
}

type TableProps = {
  code: string
  /** The instructors to list before their records are known, and those without any. */
  names?: string[]
  /** What the names are from, when it is not all of the course. */
  within?: string
  /** The options that each of them teaches, on a page with options. */
  optionsOf?: (name: string) => Taught
  answer: Records
  /** The names whose lines are open, with '' for the whole course. */
  open: string[]
  onToggle: (name: string) => void
}

/**
 * Who teaches a course and how they graded, one row each, with the whole course below. Each row has
 * the height it keeps once its figures arrive.
 */
export function InstructorTable(props: TableProps) {
  const { code, names, within = '', optionsOf, answer, open, onToggle } = props
  const { records, problem, loading, retry } = answer
  const known = records?.instructors ?? []
  const listed = names
    ? [
        ...known.filter((record) => names.some((name) => sameName(name, record.name))),
        ...names.filter((name) => !known.some((record) => sameName(name, record.name))),
      ]
    : known
  const course = records?.course
  const status = loading
    ? 'Loading grades'
    : problem
      ? problem.error
      : course
        ? 'Grades from ' + span(course)
        : 'No grades for ' + code + ' yet.'
  const row = (name: string, props: Partial<RowProps>) => (
    <Row
      key={name}
      name={name}
      inside={[]}
      label="Grades by semester"
      open={open.includes(name)}
      onToggle={() => onToggle(name)}
      taught={optionsOf?.(name)}
      {...props}
    />
  )
  return (
    <div className="records">
      <div className="caption">
        <b>{listed.length ? counted(listed.length, 'instructor') + within : 'Instructors'}</b>
        <p className={problem && !loading ? 'warn' : 'hint'} role="status">
          {status}
        </p>
        {course && records.formerCode && <p className="hint">{formerCodeText(records.formerCode)}</p>}
        {!names && course && <p className="hint">Open the course to see who teaches it this term.</p>}
        {problem && !loading && (
          <>
            {problem.update && <Link href={pages.update}>How to update</Link>}
            <button className="plain" onClick={(e) => trusted(e) && retry()}>
              Try again
            </button>
          </>
        )}
      </div>
      <div className={open.length ? 'scroll tall' : 'scroll'}>
        <table
          className={optionsOf ? 'with-options' : undefined}
          aria-label={'Grades by instructor in ' + code}
        >
          <thead>
            <tr>
              <th className="name">Instructor</th>
              <th className="gpa">Average GPA</th>
              <th className="spread">Grades</th>
              <th className="students">Students</th>
              <th className="last">Last taught · GPA</th>
              {optionsOf && <th className="options">Options</th>}
              <th className="links">
                <span className="spoken">Reviews</span>
              </th>
            </tr>
          </thead>
          {listed.map((record) => {
            if (typeof record === 'string') return row(record, {})
            const { name, here } = record
            return row(name, {
              totals: here ?? undefined,
              recent: here?.semesters[0].gpa,
              none: here ? undefined : instructorText(record),
              inside: behind(record),
              label: here ? 'Grades by semester' : 'Grades in other courses',
            })
          })}
          <Row
            name="Whole course"
            whole
            totals={course ?? undefined}
            recent={course?.semesters[0].gpa}
            none={records && !course ? 'No grades yet' : undefined}
            inside={course ? semesters(course) : []}
            label="Grades by semester"
            open={open.includes('')}
            onToggle={() => onToggle('')}
            taught={optionsOf && null}
          />
        </table>
      </div>
      <div className="key">
        <BarKey />
        <Link href={pages.gradeData}>{gradeCredit}</Link>
      </div>
    </div>
  )
}

/** The names of what is open in a table, and a function that opens or closes one. */
export function useOpen() {
  const [open, setOpen] = useState<string[]>([])
  const toggle = (name: string) =>
    setOpen((now) => (now.includes(name) ? now.filter((one) => one !== name) : [...now, name]))
  return [open, toggle] as const
}
