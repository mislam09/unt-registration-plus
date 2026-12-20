import type { History } from './model'

export function sameSeries(a: History, b: History) {
  return a.source === b.source && a.url === b.url && a.convention === b.convention
}

export function sourceLink(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    // A missing source link still leaves the credit visible.
  }
}
