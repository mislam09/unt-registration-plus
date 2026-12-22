import type { History } from './model'

/** Two spellings of one name: letter case, spacing and Unicode compatibility forms make no difference. */
const normalized = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether two names are spelled alike, as grade records and myUNT write one instructor's name. */
export const sameName = (a: string, b: string) => normalized(a) === normalized(b)

/** These names once each, in the order and spelling of their first use. */
export const distinctNames = (names: string[]) =>
  names.filter((name, i) => normalized(name) && names.findIndex((n) => sameName(n, name)) === i)

/**
 * Every grade label spelled like an instructor's name. Grade files can spell one name differently,
 * so a name may match a label in each. Records carry no other identity than the name, so callers say
 * that they are recorded under it.
 */
export function labelsFor(name: string, records: Pick<History, 'instructor'>[]) {
  if (!normalized(name)) return []
  return [...new Set(records.map((r) => r.instructor))].filter((label) => sameName(label, name))
}

/** The search for an instructor's reviews on Rate My Professors. */
export const reviewsUrl = (name: string) =>
  'https://www.ratemyprofessors.com/search/professors?q=' +
  encodeURIComponent(name + ' University of North Texas')
