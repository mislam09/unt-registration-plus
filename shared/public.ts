import { request } from './api'
import type { Course, Filters, Page, Preferences, Results, Term } from './model'

export type Capture = { term: string; course: Course; collected: string }
export type Collection = { term: Term; courses: Course[] }

export function termId(term: string) {
  return 'public-' + term.replace(' ', '-')
}

export function storageKey(capture: Capture) {
  return 'listing:' + termId(capture.term) + ':' + capture.course.code
}

export async function captures(): Promise<Capture[]> {
  if (location.protocol !== 'chrome-extension:') return []
  const all = await chrome.storage.local.get(null)
  return Object.entries(all)
    .filter(([key]) => key.startsWith('listing:'))
    .map(([, c]) => c as Capture)
    .sort((a, b) => b.collected.localeCompare(a.collected))
}

export function collections(saved: Capture[]) {
  const terms = new Map<string, Collection>()
  for (const entry of saved) {
    const id = termId(entry.term)
    if (!terms.has(id)) {
      const label = entry.term.split(' ').reverse().join(' ')
      terms.set(id, {
        term: {
          id,
          kind: 'public',
          label: label + ' · myUNT',
          starts: '',
          ends: '',
          source: 'Saved myUNT listings',
          collected: entry.collected.slice(0, 10),
        },
        courses: [],
      })
    }
    terms.get(id)!.courses.push(entry.course)
  }
  return terms
}

export function filterLocal(courses: Course[], filters: Filters, offset: number): Page {
  const contains = (text: string, query = '') => text.toLowerCase().includes(query.trim().toLowerCase())
  const result: Course[] = []
  for (const course of courses) {
    if (filters.subject && course.code.split(' ')[0] !== filters.subject.toUpperCase()) continue
    if (filters.credits && course.credits !== +filters.credits) continue
    const matches = course.sections.filter((section) => {
      const names = section.instructors.map((i) => i.name).join(' ')
      if (
        filters.q &&
        !contains(
          [course.title, course.code, course.code.replace(' ', ''), names, section.classNumber].join(
            ' ',
          ),
          filters.q,
        )
      )
        return false
      if (filters.status && section.status !== filters.status) return false
      if (filters.mode && section.mode.toLowerCase() !== filters.mode.toLowerCase()) return false
      if (!contains(names, filters.instructor)) return false
      if (filters.day || filters.campus || filters.from || filters.to)
        return section.meetings.some(
          (m) =>
            (!filters.day || m.day === +filters.day) &&
            (!filters.campus || m.campus?.toLowerCase() === filters.campus.toLowerCase()) &&
            (!filters.from || m.start >= +filters.from) &&
            (!filters.to || m.end <= +filters.to),
        )
      return true
    })
    if (matches.length) result.push({ ...course, matches: matches.map((s) => s.classNumber) })
  }
  return { items: result.slice(offset, offset + 12), hasMore: result.length > offset + 12 }
}

export async function preview(courses: Course[], prefs: Preferences, signal: AbortSignal) {
  const classes = courses.flatMap((course) => course.sections.map((section) => section.classNumber))
  const zones = new Map<string, number>()
  const id = (number: string) => classes.indexOf(number) + 1
  const groups = courses.map((course) => ({
    slots: course.sections.map((section) => ({
      id: id(section.classNumber),
      preferred: section.instructors.some((i) => prefs.preferredInstructors.includes(i.id)),
      open: section.status === 'Open',
      timing: section.timing,
      times: section.meetings.map(({ day, start, end, campus }) => {
        if (campus && !zones.has(campus)) zones.set(campus, zones.size + 1)
        return { day, start, end, zone: campus ? zones.get(campus) : 0 }
      }),
    })),
    options: course.options.map((bundle) => bundle.map(id)),
  }))
  const preferences = {
    earliest: prefs.earliest,
    latest: prefs.latest,
    travelMinutes: prefs.travelMinutes,
    openOnly: prefs.openOnly,
    minimizeGaps: prefs.minimizeGaps,
    fewerDays: prefs.fewerDays,
    fewerTransfers: prefs.fewerTransfers,
    shorterDays: prefs.shorterDays,
    blocked: prefs.blocked.map(({ day, start, end }) => ({ day, start, end })),
    pinned: prefs.pinned.map((n) => String(id(n))),
    excluded: prefs.excluded.map((n) => String(id(n))),
    preferredInstructors: ['preferred'],
  }
  const result = await request<Results>('/schedules/preview', signal, { groups, preferences, limit: 5 })
  const courseCode = (label: string) => courses[Number(label.slice(1))]?.code ?? label
  return {
    ...result,
    reasons: result.reasons.map((r) => r.replace(/\bC\d+\b/g, courseCode)),
    plans: result.plans.map((plan) => ({
      ...plan,
      classes: Object.fromEntries(
        Object.entries(plan.classes).map(([code, ids]) => [
          courseCode(code),
          ids.map((n) => classes[Number(n) - 1]),
        ]),
      ),
    })),
  }
}
