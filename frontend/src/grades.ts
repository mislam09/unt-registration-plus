import type { History } from '../../shared/model'

const normalized = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Every historical grade label spelled like an instructor's name once both are put in Unicode
 * compatibility form (NFKC) and letter case and spacing are ignored. Grade files can spell one
 * name differently, so a name may match a label in each. A match says nothing more than that the
 * names are equal: the records may belong to a different person.
 */
export function labelsFor(name: string, records: History[]) {
  const wanted = normalized(name)
  if (!wanted) return []
  return [...new Set(records.map((r) => r.instructor))].filter((l) => normalized(l) === wanted)
}

/** A grade period such as "2018 Spring" in the planner's term order, "Spring 2018". */
export function periodLabel(period: string) {
  return period.replace(/^(\d{4}) ([A-Za-z]+)$/, '$2 $1')
}

/** Team-taught sections are recorded under one label that lists every instructor. */
export function instructorLabel(label: string) {
  const names = label.split('; ')
  return names.length > 1 ? names.join(' & ') + ' (team-taught)' : label
}

/** "A", "A and B", "A, B and C". */
export function listed(items: string[]) {
  return items.length > 1 ? items.slice(0, -1).join(', ') + ' and ' + items.at(-1) : items.join('')
}
