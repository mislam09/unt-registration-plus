import type { History } from '../../shared/model'

const normalized = (name: string) => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * The historical grade label spelled exactly like an instructor's name, ignoring only letter case
 * and spacing. A match says nothing more than that the names are equal: the records may belong to
 * a different person.
 */
export function labelFor(name: string, records: History[]) {
  const wanted = normalized(name)
  return wanted ? records.find((r) => normalized(r.instructor) === wanted)?.instructor : undefined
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
