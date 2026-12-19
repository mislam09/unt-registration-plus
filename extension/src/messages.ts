import { coursePattern, termPattern, validCapture } from '../../shared/public'
import type { Capture } from '../../shared/public'
import type { History } from '../../shared/model'

export type Message =
  | { type: 'history'; code: string }
  | { type: 'save'; capture: Capture }
  | { type: 'open'; term?: string; code?: string }

export type Reply = { ok: true; summary?: string } | { ok: false; error: string }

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
    case 'open':
      return (
        (m.term === undefined || (typeof m.term === 'string' && termPattern.test(m.term))) &&
        (m.code === undefined || (typeof m.code === 'string' && coursePattern.test(m.code)))
      )
    case 'save':
      return validCapture(m.capture) && JSON.stringify(m.capture.course).length <= 100000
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

/** One line for the newest period and grading convention, summed across instructors. */
export function gradeSummary(history: History[]) {
  const [first] = history
  const latest = history.filter((h) => h.period === first?.period && h.convention === first.convention)
  const n = latest.reduce((total, r) => total + r.sample, 0)
  if (!n) return 'No verified grade history.'
  const a = latest.reduce((total, r) => total + (r.counts.A || 0), 0)
  return `${first.period} · A grades ${((100 * a) / n).toFixed(1)}% of ${n} outcomes · ${first.source}`
}

export async function send(message: Message): Promise<Reply> {
  try {
    return await chrome.runtime.sendMessage(message)
  } catch {
    return { ok: false, error: 'Planner unavailable. Refresh this page to reconnect.' }
  }
}
