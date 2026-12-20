import { coursePattern, termPattern, validCapture } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { sameSeries, sourceLink } from '../../shared/grades'
import type { History } from '../../shared/model'

export type Message =
  | { type: 'history'; code: string }
  | { type: 'saved'; term: string; code: string }
  | { type: 'save'; capture: Capture }
  | { type: 'open'; term?: string; code?: string }

/** Grade shares in percent for one source and convention in the newest period, summed across instructors. */
export type Grades = {
  period: string
  first: string
  sample: number
  source: string
  url?: string
  shares: [string, number][]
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

/** Only this extension's popup and top frames of supported myUNT pages may send commands. */
export function accepts(sender: chrome.runtime.MessageSender, id: string, popup: string) {
  return (
    sender.id === id && (sender.url === popup || (supported(sender.url || '') && sender.frameId === 0))
  )
}

const seasons = ['Winter', 'Spring', 'Summer', 'Fall']
const ordinal = (period: string) => +period.slice(0, 4) * 4 + seasons.indexOf(period.slice(5))

export function gradeDetails(history: History[]): Grades | null {
  const ordered = [...history].sort((a, b) => ordinal(b.period) - ordinal(a.period))
  const [newest] = ordered
  if (!newest) return null
  const series = ordered.filter((h) => sameSeries(h, newest))
  const latest = series.filter((h) => h.period === newest.period)
  const sample = latest.reduce((total, r) => total + r.sample, 0)
  if (!sample) return null
  const counts = new Map<string, number>()
  for (const r of latest)
    for (const [grade, n] of Object.entries(r.counts)) counts.set(grade, (counts.get(grade) ?? 0) + n)
  return {
    period: newest.period,
    first: series[series.length - 1].period,
    sample,
    source: newest.source,
    url: sourceLink(newest.url),
    shares: [...counts].map(([grade, n]) => [grade, (100 * n) / sample]),
  }
}

export function gradeSummary(grades?: Grades | null) {
  if (!grades) return 'No verified grade history.'
  const a = grades.shares.find(([grade]) => grade === 'A')?.[1] ?? 0
  return `${grades.period} · A grades ${a.toFixed(1)}% of ${grades.sample} outcomes · ${grades.source}`
}

export async function send(message: Message): Promise<Reply> {
  try {
    return await chrome.runtime.sendMessage(message)
  } catch {
    return { ok: false, error: 'Planner unavailable. Refresh this page to reconnect.' }
  }
}
