import { coursePattern, termPattern, validCapture } from '../../shared/public'
import type { Capture } from '../../shared/public'
import {
  codeMeaning,
  coverageNote,
  listedCodes,
  newestFirst,
  periodLabel,
  sameSeries,
  sourceLink,
  underFive,
} from '../../shared/grades'
import type { Coverage, Grades as GradeHistory } from '../../shared/model'

export type Command =
  | { type: 'history'; code: string }
  | { type: 'saved'; term: string; code: string }
  | { type: 'save'; capture: Capture }
  | { type: 'open'; term?: string; code?: string }

/** `consent` asks whether the student agreed to the data notice. The answer is a `Consent`. */
export type Message = { type: 'consent' } | Command

export type Consent = { agreed: boolean }

/**
 * Grade shares in percent for one source and convention in the newest period, summed across
 * instructors. Codes outside UNT's grading list share the Other entry, which `others` explains.
 * `left` says how many sections with grades are not shown, `newer` names any newer semesters
 * that show no grades, and the `coverage` paragraphs say which sections are not shown and why,
 * and that sections under five are not counted.
 */
export type Grades = {
  period: string
  first: string
  sample: number
  source: string
  url?: string
  shares: [string, number][]
  others: string
  left: string
  newer: string
  coverage: string[]
}

export type Reply =
  { ok: true; grades?: Grades | null; saved?: string | null } | { ok: false; error: string }

// A 150-section listing whose sections meet five days a week with dates, in two rooms, with three
// instructors each and 120 six-component options measures about 160,000 characters.
export const listingLimit = 200000

export function supported(url: string) {
  try {
    const target = new URL(url)
    return (
      target.origin === 'https://my.unt.edu' &&
      /^\/psc\/ps(?:_\d+)?\/EMPLOYEE\/SA\/c\/SSR_STUDENT_FL\.SSR_(MD_SP|CLSRCH_ES)_FL\.GBL$/.test(
        target.pathname,
      )
    )
  } catch {
    return false
  }
}

export function validMessage(value: unknown): value is Message {
  if (!value || typeof value !== 'object' || !('type' in value)) return false
  const m = value as Message
  switch (m.type) {
    case 'consent':
      return true
    case 'history':
      return typeof m.code === 'string' && coursePattern.test(m.code)
    case 'saved':
      return (
        typeof m.term === 'string' &&
        termPattern.test(m.term) &&
        typeof m.code === 'string' &&
        coursePattern.test(m.code)
      )
    case 'open':
      return (
        (m.term === undefined || (typeof m.term === 'string' && termPattern.test(m.term))) &&
        (m.code === undefined || (typeof m.code === 'string' && coursePattern.test(m.code)))
      )
    case 'save':
      return validCapture(m.capture) && JSON.stringify(m.capture).length <= listingLimit
    default:
      return false
  }
}

/** A grid position can be reused for a different instructor on the next visit. */
export function savedListing(capture: Capture, previous: unknown): Capture {
  const prior =
    validCapture(previous) &&
    previous.term === capture.term &&
    previous.course.code === capture.course.code
      ? previous.course.sections
      : []
  const listing = structuredClone(capture)
  for (const section of listing.course.sections) {
    const old = prior.find((s) => s.classNumber === section.classNumber && s.number === section.number)
    const ids = new Map(old?.instructors.map((i) => [i.name, i.id]))
    for (const instructor of section.instructors) {
      instructor.id = ids.get(instructor.name) ?? crypto.randomUUID().replaceAll('-', '').slice(0, 24)
      ids.set(instructor.name, instructor.id)
    }
  }
  return listing
}

/** Only this extension's popup and top frames of supported myUNT pages may send commands. */
export function accepts(sender: chrome.runtime.MessageSender, id: string, popup: string) {
  return (
    sender.id === id && (sender.url === popup || (supported(sender.url || '') && sender.frameId === 0))
  )
}

const byAge = <T extends { period: string }>(list: T[]) =>
  [...list].sort((a, b) => newestFirst(a.period, b.period))

/** A coverage note in sentences, with its reasons listed inline. */
const sentences = ({ text, items, ungraded }: NonNullable<ReturnType<typeof coverageNote>>) =>
  [text + (items.length ? ' ' + items.join('; ') + '.' : ''), ungraded].filter(Boolean).join(' ')

const bySeries = (a: Coverage, b: Coverage) =>
  a.source.localeCompare(b.source) ||
  a.url.localeCompare(b.url) ||
  a.convention.localeCompare(b.convention)

/**
 * The newest period with grades shown, or, when the import left out every section of the course,
 * the newest period with coverage, which has no outcomes. Newer periods, in which every section
 * was left out, are summed into one note. Releases of one semester count the same sections, so
 * the note counts one series for each period: the newest record's when it covers that period,
 * otherwise the one whose source, link and convention sort first.
 */
export function gradeDetails({ records, coverage }: GradeHistory): Grades | null {
  const slots = records.length ? byAge(records) : byAge(coverage)
  const [newest] = slots
  if (!newest) return null
  const series = slots.filter((h) => sameSeries(h, newest))
  const latest = records.filter((h) => sameSeries(h, newest) && h.period === newest.period)
  const sample = latest.reduce((total, r) => total + r.sample, 0)
  if (!sample && records.length) return null
  const counts = new Map<string, number>()
  for (const r of latest)
    for (const [grade, n] of Object.entries(r.counts)) counts.set(grade, (counts.get(grade) ?? 0) + n)
  const others = [...counts.keys()].filter((g) => !listedCodes.has(g)).sort()
  const shares: [string, number][] = [...counts]
    .filter(([grade]) => listedCodes.has(grade))
    .map(([grade, n]) => [grade, (100 * n) / sample])
  if (others.length)
    shares.push(['Other', (100 * others.reduce((total, g) => total + counts.get(g)!, 0)) / sample])
  const note = coverageNote(coverage.filter((c) => c.period === newest.period && sameSeries(c, newest)))
  const periods = [...new Set(coverage.map((c) => c.period))]
    .filter((p) => newestFirst(p, newest.period) < 0)
    .sort(newestFirst)
  const later = periods.map((p) => {
    const releases = coverage.filter((c) => c.period === p)
    return releases.find((c) => sameSeries(c, newest)) ?? releases.sort(bySeries)[0]
  })
  const laterNote = coverageNote(later)
  return {
    period: newest.period,
    first: series[series.length - 1].period,
    sample,
    source: newest.source,
    url: sourceLink(newest.url),
    shares,
    others: others.map((g) => `${g} ${counts.get(g)} (${codeMeaning(g)})`).join(', '),
    left: note?.left
      ? `${note.left} of ${note.graded} section${note.graded === 1 ? '' : 's'} not shown`
      : '',
    newer:
      periods.length > 1
        ? `no grades shown for ${periods.length} newer semesters`
        : periods.length
          ? `no grades shown for ${periodLabel(periods[0])}`
          : '',
    coverage: [
      note
        ? sentences(note)
        : `No count of left-out sections was recorded for ${periodLabel(newest.period)}.`,
      laterNote
        ? (periods.length > 1
            ? `From ${periodLabel(periods.at(-1)!)} to ${periodLabel(periods[0])}, `
            : `For ${periodLabel(periods[0])}, `) + sentences(laterNote)
        : '',
      underFive,
    ].filter(Boolean),
  }
}

export function gradeSummary(grades?: Grades | null) {
  if (!grades) return 'No verified grade history.'
  const a = grades.shares.find(([grade]) => grade === 'A')?.[1] ?? 0
  const left = grades.left ? ' · ' + grades.left : ''
  const newer = grades.newer ? ' · ' + grades.newer : ''
  const shown = grades.sample
    ? `A grades ${a.toFixed(1)}% of ${grades.sample} outcomes`
    : 'No outcomes shown'
  return `${periodLabel(grades.period)} · ${shown}${left}${newer} · ${grades.source}`
}

/** Whether the student agreed to the data notice, or undefined when the worker cannot be reached. */
export async function consented(): Promise<boolean | undefined> {
  try {
    const reply: Consent = await chrome.runtime.sendMessage({ type: 'consent' } satisfies Message)
    return reply.agreed
  } catch {
    return undefined
  }
}

export async function send(message: Command): Promise<Reply> {
  try {
    return await chrome.runtime.sendMessage(message)
  } catch {
    return { ok: false, error: 'Planner unavailable. Refresh this page to reconnect.' }
  }
}
