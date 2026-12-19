import type { Capture } from '../../shared/public'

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
  const code = /^[A-Z]{2,8} \d{1,6}[A-Z]?$/
  const term = /^20\d\d (Spring|Summer|Fall|Winter)$/
  switch (m.type) {
    case 'history':
      return typeof m.code === 'string' && code.test(m.code)
    case 'open':
      return (!m.term || term.test(m.term)) && (!m.code || code.test(m.code))
    case 'save': {
      const c = m.capture?.course
      return (
        !!c &&
        code.test(c.code) &&
        term.test(m.capture.term) &&
        Array.isArray(c.options) &&
        c.options.length > 0 &&
        c.options.length <= 120 &&
        Array.isArray(c.sections) &&
        c.sections.length > 0 &&
        c.sections.length <= 150 &&
        c.sections.every((s) => s && /^\d{1,8}$/.test(s.classNumber) && Array.isArray(s.meetings)) &&
        JSON.stringify(c).length <= 100000
      )
    }
    default:
      return false
  }
}

export async function send(message: Message): Promise<Reply> {
  try {
    return await chrome.runtime.sendMessage(message)
  } catch {
    return { ok: false, error: 'Planner unavailable. Refresh this page to reconnect.' }
  }
}
