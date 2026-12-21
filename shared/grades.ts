import type { History } from './model'

type Series = Pick<History, 'source' | 'url' | 'convention'>

export function sameSeries(a: Series, b: Series) {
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

/**
 * The codes UNT's grading system lists, and WF, which UNT discontinued in Fall 2018. The release
 * also uses other codes, which the planner groups as other codes.
 */
export const listedCodes = new Set([
  'A',
  'B',
  'C',
  'D',
  'F',
  'I',
  'W',
  'WF',
  'P',
  'NP',
  'PR',
  'NPR',
  'Z',
])

// UNT's catalog defines these codes outside its grading list (docs/data.md cites the pages).
const meanings: Record<string, string> = { WA: 'administrative withdrawal', AU: 'audit' }

/** What UNT says a code outside its grading list means, without guessing for the others. */
export const codeMeaning = (code: string) => meanings[code] ?? 'not defined in the release'
