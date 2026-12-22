import { newestFirst, periodLabel } from '../../shared/grades'

/** Team-taught sections are recorded under one label that lists every instructor. */
export function instructorLabel(label: string) {
  const names = label.split('; ')
  return names.length > 1 ? names.join(' & ') + ' (team-taught)' : label
}

/** "A", "A and B", "A, B and C". */
export function listed(items: string[]) {
  return items.length > 1 ? items.slice(0, -1).join(', ') + ' and ' + items.at(-1) : items.join('')
}

/** The semester of these grade periods, or their first and last, such as "Fall 2017 to Fall 2018". */
export function semesterRange(periods: string[]) {
  const sorted = periods.toSorted(newestFirst)
  const [newest, oldest] = [sorted[0], sorted.at(-1)!].map(periodLabel)
  return newest === oldest ? newest : oldest + ' to ' + newest
}
