import { names, nicknames, titles } from '../backend/src/main/resources/search-words.json'
import { request } from './api'
import { periodLabel } from './grades'
import { results } from './shapes'
import type { Course, Filters, Meeting, Page, Preferences, Section, Term } from './model'

/**
 * The form in which listings are saved. Raise it with any change that an installed release could not
 * read, and keep reading the forms before it.
 */
export const listingVersion = 1

/** A listing without a version has the first form. */
export type Capture = { term: string; course: Course; collected: string; version?: number }
export type Collection = { term: Term; courses: Course[] }

export function termId(term: string) {
  return 'public-' + term.replace(' ', '-')
}

export function listingKey(term: string, code: string) {
  return 'listing:' + termId(term) + ':' + code
}

export function storageKey(capture: Capture) {
  return listingKey(capture.term, capture.course.code)
}

/** The listing as it goes into storage, marked with the form it has. */
export function versioned(capture: Capture): Capture {
  return { ...capture, version: listingVersion }
}

export const coursePattern = /^[A-Z]{2,8} \d{1,6}[A-Z]?$/
export const termPattern = /^20\d\d (Spring|Summer|Fall|Winter)$/
export const unverifiedCampus = 'Campus unverified'
export const campusNames = ['Denton', 'Discovery Park', 'Frisco', 'Inspire Park'] as const

// RegExp.test converts its argument to a string, so ['CSCE 1030'] would pass a bare test.
const match = (pattern: RegExp, value: unknown) => typeof value === 'string' && pattern.test(value)
// Saved text reaches the planner and its calendar export, so control characters such as line breaks
// (U+0000 to U+001F and U+007F to U+009F) are refused.
const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max && !/\p{Cc}/u.test(value)
/** The title of a course, as the page or its search results show it. */
export const courseTitle = (value: unknown) => !!value && text(value, 160)
const whole = (value: unknown) => Number.isInteger(value) && (value as number) >= 0

// A listing holds only these fields, so nothing else a sender adds is stored or read back.
const fields = {
  capture: ['term', 'course', 'collected', 'version'],
  course: [
    'code',
    'title',
    'credits',
    'creditsMax',
    'description',
    'prerequisites',
    'corequisites',
    'sections',
    'options',
    'matches',
  ],
  section: [
    'classNumber',
    'number',
    'component',
    'requirements',
    'mode',
    'status',
    'seats',
    'capacity',
    'timing',
    'starts',
    'ends',
    'detailDates',
    'instructors',
    'meetings',
  ],
  meeting: ['day', 'start', 'end', 'campus', 'room', 'starts', 'ends'],
  instructor: ['id', 'name'],
}
const only = (value: unknown, keys: string[]) =>
  !!value && typeof value === 'object' && Object.keys(value).every((key) => keys.includes(key))

function isoDate(value: unknown): value is string {
  const time = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? Date.parse(value) : NaN
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}

const dayLength = 86400000

type Dates = Pick<Section, 'starts' | 'ends'>

/** Whether these are two dates in order, or none. A listing can lack the fields. */
export const validRange = ({ starts, ends }: Dates) =>
  starts == null && ends == null ? true : isoDate(starts) && isoDate(ends) && starts <= ends

/** Whether a meeting spans the whole term, or has ordered dates that include one of its weekdays. */
export function validDates({ day, starts, ends }: Dates & Pick<Meeting, 'day'>) {
  if (!validRange({ starts, ends })) return false
  if (!starts || !ends) return true
  const first = Date.parse(starts)
  return first + ((day - new Date(first).getUTCDay() + 7) % 7) * dayLength <= Date.parse(ends)
}

/** The most meetings of a section, as when a class is held on fifteen weekends. */
export const meetingLimit = 30

function validMeeting(m: Meeting) {
  return (
    only(m, fields.meeting) &&
    whole(m.day) &&
    m.day >= 1 &&
    m.day <= 7 &&
    whole(m.start) &&
    whole(m.end) &&
    m.start < m.end &&
    m.end <= 1440 &&
    (m.room === null || text(m.room, 120)) &&
    (m.campus === null || text(m.campus, 40)) &&
    validDates(m)
  )
}

function validSection(s: Section) {
  return (
    only(s, fields.section) &&
    match(/^\d{1,8}$/, s.classNumber) &&
    match(/^[\w.-]{1,12}$/, s.number) &&
    text(s.component, 40) &&
    text(s.mode, 40) &&
    (s.requirements === undefined || text(s.requirements, 4000)) &&
    ['Open', 'Closed', 'Waitlist', 'Unknown'].includes(s.status) &&
    (s.seats === null || whole(s.seats)) &&
    (s.capacity === null || whole(s.capacity)) &&
    ['scheduled', 'async', 'arranged', 'unknown'].includes(s.timing) &&
    validRange(s) &&
    (s.detailDates === undefined ||
      (s.timing === 'scheduled' && ['unread', 'read'].includes(s.detailDates))) &&
    Array.isArray(s.meetings) &&
    s.meetings.length <= meetingLimit &&
    (s.timing === 'scheduled') === s.meetings.length > 0 &&
    s.meetings.every(validMeeting) &&
    Array.isArray(s.instructors) &&
    s.instructors.length <= 12 &&
    s.instructors.every((i) => only(i, fields.instructor) && text(i.id, 24) && text(i.name, 120))
  )
}

/** Checks the full shape the parser produces, within the scheduler's request limits. */
export function validCapture(value: unknown): value is Capture {
  const capture = value as Capture
  const c = capture?.course
  if (
    !only(capture, fields.capture) ||
    !only(c, fields.course) ||
    !(capture.version === undefined || capture.version === listingVersion) ||
    !match(termPattern, capture.term) ||
    !match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/, capture.collected) ||
    Number.isNaN(Date.parse(capture.collected)) ||
    !match(coursePattern, c.code) ||
    !courseTitle(c.title) ||
    ![c.description, c.prerequisites, c.corequisites].every((v) => text(v, 4000)) ||
    !(c.credits === null || (typeof c.credits === 'number' && c.credits >= 0 && c.credits <= 20)) ||
    !(
      c.creditsMax == null ||
      (typeof c.creditsMax === 'number' &&
        c.credits !== null &&
        c.creditsMax > c.credits &&
        c.creditsMax <= 20)
    ) ||
    !Array.isArray(c.matches) ||
    !Array.isArray(c.sections) ||
    c.sections.length < 1 ||
    c.sections.length > 150 ||
    !c.sections.every(validSection) ||
    !Array.isArray(c.options) ||
    c.options.length < 1 ||
    c.options.length > 120
  )
    return false
  const ids = new Set(c.sections.map((s) => s.classNumber))
  const known = (n: unknown) => typeof n === 'string' && ids.has(n)
  return (
    ids.size === c.sections.length &&
    c.matches.every(known) &&
    c.options.every(
      (o) =>
        Array.isArray(o) &&
        o.length >= 1 &&
        o.length <= 6 &&
        new Set(o).size === o.length &&
        o.every(known),
    )
  )
}

type Stored = Record<string, unknown>

const readable = (key: string, entry: unknown): entry is Capture =>
  validCapture(entry) && key === storageKey(entry)

/** Saved listings, newest first. The ones that cannot be read are left to `unreadable`. */
export function listings(all: Stored): Capture[] {
  return Object.entries(all)
    .flatMap(([key, entry]) => (readable(key, entry) ? [entry] : []))
    .sort((a, b) => b.collected.localeCompare(a.collected))
}

/** A saved listing that cannot be read. Removing `key` from storage removes it. */
export type Unreadable = { key: string; label: string }

const unnamed = 'Unnamed course'

/**
 * Saved listings that this release cannot read, such as those of a later release after a rollback.
 * Their contents are unknown, so each is labeled from its key. A key of another form names no course.
 */
export function unreadable(all: Stored): Unreadable[] {
  return Object.entries(all).flatMap(([key, entry]) => {
    if (!key.startsWith('listing:') || readable(key, entry)) return []
    const [, year, season, code] = /^listing:public-(\d{4})-([A-Za-z]+):(.+)$/.exec(key) ?? []
    const known = coursePattern.test(code) && termPattern.test(year + ' ' + season)
    return [{ key, label: known ? `${code} (${season} ${year})` : unnamed }]
  })
}

/** What to tell the student about listings that cannot be read, or '' when there are none. */
export function unreadableMessage(items: Unreadable[]) {
  if (!items.length) return ''
  const labels = items.map((item) => item.label).filter((label) => label !== unnamed)
  const rest = items.length - labels.length
  if (rest) labels.push(rest + (labels.length ? ' other' : '') + (rest === 1 ? ' course' : ' courses'))
  const last = labels.pop()
  const named = labels.length ? labels.join(', ') + ' and ' + last : last
  return `This version cannot read the saved options for ${named}. Save them again from myUNT.`
}

const stored = async (): Promise<Stored> =>
  location.protocol === 'chrome-extension:' ? chrome.storage.local.get(null) : {}

export const captures = async () => listings(await stored())

export const unreadableCaptures = async () => unreadable(await stored())

export function collections(saved: Capture[]) {
  const terms = new Map<string, Collection>()
  for (const entry of saved) {
    const id = termId(entry.term)
    if (!terms.has(id)) {
      terms.set(id, {
        term: {
          id,
          kind: 'public',
          label: periodLabel(entry.term),
          starts: '',
          ends: '',
          source: 'Saved courses',
          collected: entry.collected.slice(0, 10),
        },
        courses: [],
      })
    }
    terms.get(id)!.courses.push(entry.course)
  }
  for (const { term, courses } of terms.values())
    Object.assign(term, termDates(courses.flatMap((c) => c.sections)))
  return terms
}

/** The fewest days that only a full spring, summer or fall term has. Its sessions are shorter. */
const fullTerm = 84

/**
 * The dates of a term as its saved sections tell them: those of one that runs all term, or else from
 * the first day of any to the last. A winter session before the term then does not make it longer. The
 * dates are unknown when a section with meetings has none.
 */
function termDates(sections: Section[]): Pick<Term, 'starts' | 'ends'> {
  const known: Dates[] = sections.flatMap((s): Dates[] => (s.starts ? [s] : s.meetings))
  const ranges = known.map(({ starts, ends }) => ({ starts: starts ?? '', ends: ends ?? '' }))
  if (!ranges.length || ranges.some((r) => !r.starts)) return { starts: '', ends: '' }
  const days = (r: (typeof ranges)[number]) => (Date.parse(r.ends) - Date.parse(r.starts)) / dayLength
  const longest = ranges.reduce((a, b) => (days(b) > days(a) ? b : a))
  if (days(longest) >= fullTerm) return { starts: longest.starts, ends: longest.ends }
  return {
    starts: ranges.map((r) => r.starts).sort()[0],
    ends: ranges
      .map((r) => r.ends)
      .sort()
      .at(-1)!,
  }
}

/** Whether a course can be taken for this many credits, as the catalog API's credits filter decides. */
function offersCredits({ credits, creditsMax }: Course, value: number) {
  return credits !== null && value >= credits && value <= (creditsMax ?? credits)
}

type Named = Record<string, string>

/** The subjects with a name in which a word starts like this one. */
function subjectsLike(word: string) {
  const called = ([code, name]: [string, string]) => [name, (nicknames as Named)[code]].join(' ')
  return Object.entries(names)
    .filter((subject) =>
      called(subject)
        .toLowerCase()
        .split(/\W+/)
        .some((w) => w.startsWith(word)),
    )
    .map(([code]) => code)
}

/** A test of a course and the text of one of its sections for a word, as in the catalog API. */
function wordTest(word: string): (course: Course, text: string) => boolean {
  if (Object.hasOwn(titles, word)) {
    const forms = [word, ...titles[word as keyof typeof titles]].join('|')
    const title = new RegExp('\\b(' + forms + ')\\b', 'i')
    return (course) => title.test(course.title)
  }
  const subjects = subjectsLike(word)
  return ({ code }, text) => text.includes(word) || subjects.includes(code.split(' ')[0])
}

export function filterLocal(courses: Course[], given: Filters, offset: number): Page {
  const filters: Filters = {}
  for (const [key, value] of Object.entries(given))
    if (value?.trim()) filters[key as keyof Filters] = value.trim()
  const contains = (text: string, query = '') => text.toLowerCase().includes(query.toLowerCase())
  // Periods in words do not count, so "U.S." is the word "us".
  const typed = filters.q?.toLowerCase().replaceAll('.', '').split(/\s+/).filter(Boolean)
  const words = [...new Set(typed)].slice(0, 8).map(wordTest)
  const result: Course[] = []
  for (const course of courses) {
    if (filters.subject && course.code.split(' ')[0] !== filters.subject.toUpperCase()) continue
    if (filters.credits && !offersCredits(course, +filters.credits)) continue
    const matches = course.sections.filter((section) => {
      const names = section.instructors.map((i) => i.name).join(' ')
      const text = [course.title, course.code, course.code.replace(' ', ''), names, section.classNumber]
        .join(' ')
        .toLowerCase()
      const plain = text.replaceAll('.', '')
      if (!contains(text, filters.q) && !(words.length && words.every((has) => has(course, plain))))
        return false
      if (filters.status && section.status !== filters.status) return false
      if (filters.mode && section.mode.toLowerCase() !== filters.mode.toLowerCase()) return false
      if (!contains(names, filters.instructor)) return false
      const { day, campus, from, to } = filters
      if (day && !section.meetings.some((m) => m.day === +day)) return false
      if (campus || from || to)
        return (
          section.meetings.length > 0 &&
          section.meetings.every(
            (m) =>
              (!campus || m.campus?.toLowerCase() === campus.toLowerCase()) &&
              (!from || m.start >= +from) &&
              (!to || m.end <= +to),
          )
        )
      return true
    })
    if (matches.length) result.push({ ...course, matches: matches.map((s) => s.classNumber) })
  }
  return { items: result.slice(offset, offset + 12), hasMore: result.length > offset + 12 }
}

/**
 * Inclusive day offsets of each dated meeting, counted from the Monday on or before the earliest
 * meeting date so that offsets keep their weekdays without revealing calendar dates.
 */
function dayOffsets(courses: Course[]): (meeting: Meeting) => { from?: number; to?: number } {
  const dated = courses.flatMap((c) => c.sections.flatMap((s) => s.meetings)).filter((m) => m.starts)
  if (!dated.length) return () => ({})
  const first = Math.min(...dated.map((m) => Date.parse(m.starts!)))
  const monday = first - ((new Date(first).getUTCDay() + 6) % 7) * dayLength
  const offset = (iso: string) => (Date.parse(iso) - monday) / dayLength
  // The API accepts offsets up to 400. A longer span, which no term has, is scheduled as if every
  // meeting ran all term, which can only add conflicts.
  if (dated.some((m) => offset(m.ends!) > 400)) return () => ({})
  return ({ starts, ends }: Meeting) =>
    starts && ends ? { from: offset(starts), to: offset(ends) } : {}
}

/** Plans may leave out the courses whose codes are `optional`. */
export async function preview(
  courses: Course[],
  prefs: Preferences,
  signal: AbortSignal,
  optional: string[] = [],
) {
  const classes = courses.flatMap((course) => course.sections.map((section) => section.classNumber))
  const zones = new Map<string, number>()
  const id = (number: string) => classes.indexOf(number) + 1
  const dates = dayOffsets(courses)
  const groups = courses.map((course) => ({
    slots: course.sections.map((section) => ({
      id: id(section.classNumber),
      preferred: section.instructors.some((i) => prefs.preferredInstructors.includes(i.id)),
      open: section.status === 'Open',
      // The scheduler knows one kind of section without set times that fits every schedule.
      timing: section.timing === 'arranged' ? 'async' : section.timing,
      times: section.meetings.map((meeting) => {
        const { day, start, end, campus } = meeting
        // An unverified building may stand beside the previous room, so it gets no hard buffer.
        const zone = campus === unverifiedCampus ? null : campus
        if (zone && !zones.has(zone)) zones.set(zone, zones.size + 1)
        return { day, start, end, zone: zone ? zones.get(zone) : 0, ...dates(meeting) }
      }),
    })),
    options: course.options.map((bundle) => bundle.map(id)),
    optional: optional.includes(course.code),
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
  const result = await request('/schedules/preview', results, signal, {
    groups,
    preferences,
    limit: 5,
  })
  const courseCode = (label: string) => courses[Number(label.slice(1))]?.code ?? label
  const named = (text: string) => text.replace(/\bC\d+\b/g, courseCode)
  return {
    ...result,
    reasons: result.reasons.map(named),
    ...(result.unavailable && {
      unavailable: Object.fromEntries(
        Object.entries(result.unavailable).map(([label, reason]) => [courseCode(label), named(reason)]),
      ),
    }),
    plans: result.plans.map((plan) => ({
      ...plan,
      ...(plan.omitted && { omitted: plan.omitted.map(courseCode) }),
      classes: Object.fromEntries(
        Object.entries(plan.classes).map(([code, ids]) => [
          courseCode(code),
          ids.map((n) => classes[Number(n) - 1]),
        ]),
      ),
    })),
  }
}
