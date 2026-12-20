import { unverifiedCampus, validDates } from '../../shared/public'
import type { Capture } from '../../shared/public'
import type { Meeting, Section } from '../../shared/model'
import { buildingCampus } from './buildings'

const codePattern = /^[A-Z]{2,8} \d{1,6}[A-Z]?$/
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const prefix = 'SSR_CLSRCH_F_WK_SSR_'

function visible(node: Element) {
  if (node.closest('[hidden],[aria-hidden=true]')) return false
  return !node.checkVisibility || node.checkVisibility({ visibilityProperty: true })
}

// Line breaks separate the entries of a field. Saved listings refuse every control character.
function text(node: Element | null) {
  if (!node || !visible(node)) return ''
  return ((node as HTMLElement).innerText ?? node.textContent ?? '').replace(/[^\P{Cc}\n]/gu, ' ').trim()
}

function normalized(node: Element | null) {
  return text(node).replace(/\s+/g, ' ')
}

export function searchRows(doc: Document) {
  return [...doc.querySelectorAll('li[id^="PTS_RSLTS_LIST$"]')].flatMap((row) => {
    const code = normalized(row.querySelector('a[id^="PTS_LIST_TITLE$"]'))
    const anchor = row.querySelector<HTMLElement>('.pts_srchrsltsummary')
    return anchor && visible(row) && codePattern.test(code) ? [{ code, anchor }] : []
  })
}

// Rooms in buildings outside the building directory are labeled so students check the walk themselves.
function campusFor(room: string) {
  const campus = buildingCampus.get(room.toUpperCase().split(/\s+/)[0])
  if (campus) return campus
  return !room || /Internet Course|^(TBA|To be announced)$/i.test(room) ? null : unverifiedCampus
}

function minutes(clock: string) {
  const match = /^(1[0-2]|[1-9]):([0-5]\d)(AM|PM)$/.exec(clock)
  if (!match) return -1
  return (+match[1] % 12) * 60 + +match[2] + (match[3] === 'PM' ? 720 : 0)
}

// "01/11/2027 - 05/07/2027" as inclusive ISO dates, or null when unreadable or without that weekday.
function period(text: string, day: number): Pick<Meeting, 'starts' | 'ends'> {
  const d = /^(\d\d)\/(\d\d)\/(\d{4}) - (\d\d)\/(\d\d)\/(\d{4})$/.exec(text.replace(/\s+/g, ' ').trim())
  const dates = d ? { starts: `${d[3]}-${d[1]}-${d[2]}`, ends: `${d[6]}-${d[4]}-${d[5]}` } : null
  return dates && validDates({ day, ...dates }) ? dates : { starts: null, ends: null }
}

/** `dates` holds one range for every pattern, or one range per pattern line. */
export function meetings(raw: string, location: string, dates = ''): Meeting[] {
  const entries = raw.replace(/\s+/g, ' ').trim()
  const pattern = /([A-Za-z ]+?)\s*(\d{1,2}:\d{2}[AP]M) to (\d{1,2}:\d{2}[AP]M)/g
  const result: Meeting[] = []
  const rooms = location.split(/\n+/).map((v) => v.trim())
  const ranges = dates.split(/\n+/)
  const matches = [...entries.matchAll(pattern)]
  if (entries.replace(pattern, '').trim() || (rooms.length > 1 && rooms.length !== matches.length))
    return []
  for (const [i, match] of matches.entries()) {
    const start = minutes(match[2]),
      end = minutes(match[3])
    if (start < 0 || end <= start) return []
    const room = rooms[i] ?? rooms[0]
    const campus = campusFor(room)
    const range = ranges.length === 1 ? ranges[0] : ranges.length === matches.length ? ranges[i] : ''
    for (const word of match[1].trim().split(' ')) {
      const day = dayNames.indexOf(word) + 1
      if (!day) return []
      const { starts, ends } = period(range, day)
      // A pattern repeated for another room or date range on the same campus is one meeting
      // that lists every room and spans every range.
      const same = result.find(
        (m) => m.day === day && m.start === start && m.end === end && m.campus === campus,
      )
      if (same) {
        if (room && !same.room?.split(' / ').includes(room)) {
          same.room = same.room ? same.room + ' / ' + room : room
          if (same.room.length > 120) return []
        }
        if (same.starts && same.ends && starts && ends) {
          if (starts < same.starts) same.starts = starts
          if (ends > same.ends) same.ends = ends
        } else same.starts = same.ends = null
        continue
      }
      if (result.some((m) => m.day === day && m.start < end && start < m.end)) return []
      result.push({ day, start, end, room: room || null, campus, starts, ends })
    }
  }
  return result
}

/** A component as one row shows it. `borrowed` marks dates taken from the row's date field. */
type Reading = { section: Section; borrowed: boolean }

function parseSection(row: Element, link: HTMLAnchorElement): Reading | null {
  const part = link.id.match(/CMPNT_DESCR_(\d+)\$/)?.[1]
  const section = /^Section ([\w.-]{1,12}) - Class Nbr (\d{1,8})$/.exec(normalized(link))
  if (!section || !part) return null
  const [, number, classNumber] = section
  const field = (name: string) =>
    [...row.querySelectorAll('span[id^="' + prefix + name + '_' + part + '$"]')]
      .map(text)
      .filter(Boolean)
      .join('\n')
  const schedule = field('MTG_SCHED_L')
  const room = field('MTG_LOC_LONG')
  // A row may list a single date field that covers each of its components.
  const rowDates = [...row.querySelectorAll('span[id^="' + prefix + 'MTG_DT_LONG_"]')].map(text)
  const own = field('MTG_DT_LONG')
  const dates = own || (new Set(rowDates).size === 1 ? rowDates[0] : '')
  const blocks = meetings(schedule, room, dates)
  const rooms = room.split(/\n+/).map((r) => r.trim())
  // myUNT lists asynchronous online components as "None" in the UNT Internet Course room.
  const online = schedule === 'None' && rooms.every((r) => /^UNT Internet Course$/.test(r))
  const availability = field('DESCR50')
  const seats = /^Open Seats (\d+) of (\d+)$/.exec(availability)
  const status = normalized(row.querySelector('span[id^="SSR_DER_CS_GRP_SSR_DESCR$"]'))
  const names = field('INSTR_LONG')
    .split(/\n+/)
    .map((n) => n.trim())
    .filter((n) => n && !/^(staff|to be announced|tba)$/i.test(n))
  const parsed: Section = {
    classNumber,
    number,
    component: 'Section',
    mode: /Internet Course/.test(room) ? 'Online' : 'Unconfirmed',
    status: seats
      ? +seats[1] > 0
        ? 'Open'
        : 'Closed'
      : /wait list/i.test(availability + ' ' + status)
        ? 'Waitlist'
        : status === 'Closed'
          ? 'Closed'
          : status === 'Open'
            ? 'Open'
            : 'Unknown',
    seats: seats ? +seats[1] : null,
    capacity: seats ? +seats[2] : null,
    timing: blocks.length
      ? 'scheduled'
      : online || /^asynchronous$/i.test(schedule)
        ? 'async'
        : 'unknown',
    meetings: blocks,
    instructors: names.map((name, i) => ({
      id: classNumber + '-' + i,
      name: name.replace(/^([^,]+),\s*([^,]+)$/, '$2 $1'),
    })),
  }
  return { section: parsed, borrowed: !own }
}

const dated = (s: Section) => JSON.stringify(s.meetings.map((m) => [m.starts, m.ends]))
const shape = (s: Section) =>
  JSON.stringify([s.number, s.timing, s.meetings.map((m) => [m.day, m.start, m.end, m.room, m.campus])])

/**
 * One section from every row that lists it, or null when the rows disagree on its number, times,
 * rooms or own dates. A component's own date field wins over dates it borrows. Borrowed dates that
 * differ between rows depend on which other components share each row, so the meetings are left
 * undated. Any other field that differs is left unknown, so row order never decides a value.
 */
function settle(readings: Reading[]): Section | null {
  const sections = readings.map((r) => r.section)
  const [first] = sections
  if (sections.some((s) => shape(s) !== shape(first))) return null
  const own = readings.filter((r) => !r.borrowed).map((r) => r.section)
  if (new Set(own.map(dated)).size > 1) return null
  const agreed = <T>(pick: (s: Section) => T, otherwise: T) =>
    new Set(sections.map((s) => JSON.stringify(pick(s)))).size === 1 ? pick(first) : otherwise
  const dates = own[0] ?? (new Set(sections.map(dated)).size === 1 ? first : null)
  const [seats, capacity] = agreed((s) => [s.seats, s.capacity], [null, null])
  return {
    ...first,
    mode: agreed((s) => s.mode, 'Unconfirmed'),
    status: agreed((s) => s.status, 'Unknown'),
    seats,
    capacity,
    meetings: dates?.meetings ?? first.meetings.map((m) => ({ ...m, starts: null, ends: null })),
    instructors: agreed((s) => s.instructors, []),
  }
}

/** Reads the visible options. `unread` counts visible option rows that could not be parsed. */
export function readOptions(doc: Document): { capture: Capture | null; unread: number } {
  const term = normalized(doc.getElementById('TERM_VAL_TBL_DESCR'))
  const code = normalized(doc.getElementById('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG'))
  const title = normalized(doc.getElementById('SSR_CRSE_INFO_V_COURSE_TITLE_LONG'))
  if (
    !codePattern.test(code) ||
    !title ||
    title.length > 160 ||
    !/^20\d\d (Spring|Summer|Fall|Winter)$/.test(term)
  )
    return { capture: null, unread: 0 }
  const readings = new Map<string, Reading[]>()
  const options = new Map<string, string[]>()
  let unread = 0
  const rows = doc.querySelectorAll('tr[id^="SSR_CLS_DTLS_VW$"]')
  for (const row of rows) {
    if (!visible(row)) continue
    const links = row.querySelectorAll<HTMLAnchorElement>('a[id^="' + prefix + 'CMPNT_DESCR_"]')
    const parsed = [...links].filter(visible).map((link) => parseSection(row, link))
    if (!parsed.length) continue
    const bundle = parsed.filter((r): r is Reading => r !== null)
    const ids = bundle.map((r) => r.section.classNumber)
    if (bundle.length < parsed.length || new Set(ids).size !== ids.length) {
      unread++
      continue
    }
    for (const r of bundle)
      readings.set(r.section.classNumber, [...(readings.get(r.section.classNumber) ?? []), r])
    options.set([...ids].sort().join('-'), ids)
  }
  if (!options.size) return { capture: null, unread }
  const sections = [...readings.values()].map(settle)
  // A component shown with different times, rooms or own dates in two rows makes the listing inconsistent.
  if (!sections.every((s) => s !== null)) return { capture: null, unread }
  const capture: Capture = {
    term,
    collected: new Date().toISOString(),
    course: {
      code,
      title,
      description: '',
      prerequisites: '',
      corequisites: '',
      credits: null,
      sections,
      options: [...options.values()],
      matches: [],
    },
  }
  return { capture, unread }
}

export const readCourse = (doc: Document) => readOptions(doc).capture
