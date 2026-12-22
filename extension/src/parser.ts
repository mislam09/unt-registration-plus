import { equal } from '../../shared/equal'
import { distinctNames } from '../../shared/instructors'
import type { Meeting, Section, Timing } from '../../shared/model'
import { courseTitle } from '../../shared/public'
import type { Capture } from '../../shared/public'
import { resultTitle } from '../../shared/result-title.mjs'
import { datedMeetings, meetings, ordered, repeats, sameWeek, spanOf } from './meetings'

const codePattern = /^[A-Z]{2,8} \d{1,6}[A-Z]?$/
const prefix = 'SSR_CLSRCH_F_WK_SSR_'

function visible(node: Element) {
  if (node.closest('[hidden],[aria-hidden=true]')) return false
  return !node.checkVisibility || node.checkVisibility({ visibilityProperty: true })
}

// Line breaks separate the entries of a field. Saved listings refuse every control character.
// Form fields and editable regions, including one around the field, may hold what the student typed.
function text(node: Element | null) {
  if (!node || !visible(node)) return ''
  const editable = 'input,select,textarea,[contenteditable]'
  if (node.matches(editable) || node.querySelector(editable)) return ''
  if (node.closest('[contenteditable]:not([contenteditable="false" i])')) return ''
  return ((node as HTMLElement).innerText ?? node.textContent ?? '').replace(/[^\P{Cc}\n]/gu, ' ').trim()
}

function normalized(node: Element | null) {
  return text(node).replace(/\s+/g, ' ')
}

/**
 * The entries of a grid field, one from each line. In a list of instructors, all but the last end with a
 * comma, as in "Sample Jr,Avery J," above "Example,Robin". Short building codes are padded with spaces.
 */
const entries = (node: Element) =>
  text(node)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').replace(/^ |[ ,]+$/g, ''))
    .filter(Boolean)

/**
 * The courses in the search results with their rows of the list. The title is the first line under the
 * code, above the number of options. It is the full one, which the class page shortens, or '' without one.
 */
export function searchRows(doc: Document) {
  return [...doc.querySelectorAll<HTMLElement>('li[id^="PTS_RSLTS_LIST$"]')].flatMap((row) => {
    const code = normalized(row.querySelector('a[id^="PTS_LIST_TITLE$"]'))
    if (!visible(row) || !codePattern.test(code)) return []
    const summary = row.querySelector('[id*="divPTS_LIST_SUMMARY$"]')
    const [line = ''] = summary ? entries(summary) : []
    const named = courseTitle(line) && !/^\d+ Class Options? Available$/i.test(line)
    const title = named ? resultTitle(line) : ''
    return [{ code, title, row }]
  })
}

/** A component as one row shows it. `borrowed` marks dates taken from the row's date field. */
type Reading = { section: Section; borrowed: boolean }

/**
 * The status of the classes in a row. Signed in, myUNT adds the student's own, as in "Open / Enrolled",
 * which is left out here so that nothing ever holds it.
 */
const classStatus = (row: Element) =>
  normalized(row.querySelector('span[id^="SSR_DER_CS_GRP_SSR_DESCR$"]')).split('/')[0].trim()

function parseSection(row: Element, link: HTMLAnchorElement): Reading | null {
  const part = link.id.match(/CMPNT_DESCR_(\d+)\$/)?.[1]
  const section = /^Section ([\w.-]{1,12}) - Class Nbr (\d{1,8})$/.exec(normalized(link))
  if (!section || !part) return null
  const [, number, classNumber] = section
  const field = (name: string) =>
    [...row.querySelectorAll('span[id^="' + prefix + name + '_' + part + '$"]')].flatMap(entries)
  const schedule = field('MTG_SCHED_L').join('\n')
  const rooms = field('MTG_LOC_LONG')
  // A row may list a single date field that covers each of its components.
  const rowDates = [...row.querySelectorAll('span[id^="' + prefix + 'MTG_DT_LONG_"]')].map((dates) =>
    entries(dates).join('\n'),
  )
  const own = field('MTG_DT_LONG').join('\n')
  const dates = own || (new Set(rowDates).size === 1 ? rowDates[0] : '')
  const location = rooms.join('\n')
  const blocks = meetings(schedule, location, dates)
  // myUNT lists a class without set times as "None", an online one in the UNT Internet Course room.
  const online = rooms.filter((r) => r === 'UNT Internet Course').length
  const without: Timing =
    schedule !== 'None' || (online && online < rooms.length) ? 'unknown' : online ? 'async' : 'arranged'
  const availability = field('DESCR50').join(' ')
  const seats = /^Open Seats (\d+) of (\d+)$/.exec(availability)
  // A class that is full says itself whether its wait list has places. The status of the row is that of
  // the whole option, such as "Closed" where the lecture of a wait-listed lab has no wait list.
  const waiting = /^Waitlist Available Places [1-9]/.test(availability)
  const status = classStatus(row)
  // Someone who teaches at two of the times is there once for each.
  const names = distinctNames(
    field('INSTR_LONG')
      .filter((n) => !/^(none|staff|to be announced|tba)$/i.test(n))
      .map((n) => n.replace(/^([^,]+),\s*([^,]+)$/, '$2 $1')),
  )
  const parsed: Section = {
    classNumber,
    number,
    component: 'Section',
    mode: rooms.some((r) => r.includes('Internet Course')) ? 'Online' : 'Unconfirmed',
    status: seats
      ? +seats[1] > 0
        ? 'Open'
        : 'Closed'
      : waiting || status === 'Wait List'
        ? 'Waitlist'
        : status === 'Closed'
          ? 'Closed'
          : status === 'Open'
            ? 'Open'
            : 'Unknown',
    seats: seats ? +seats[1] : null,
    capacity: seats ? +seats[2] : null,
    timing: blocks.length ? 'scheduled' : /^asynchronous$/i.test(schedule) ? 'async' : without,
    ...spanOf(dates),
    ...(blocks.length > 0 && repeats(schedule, location, dates) && { detailDates: 'unread' as const }),
    meetings: blocks,
    instructors: names.map((name, i) => ({ id: classNumber + '-' + i, name })),
  }
  return { section: parsed, borrowed: !own }
}

const dated = (s: Section) =>
  JSON.stringify([s.starts, s.ends, s.meetings.map((m) => [m.starts, m.ends])])
const shape = (s: Section) =>
  JSON.stringify([s.number, s.timing, s.meetings.map((m) => [m.day, m.start, m.end, m.room, m.campus])])

/**
 * One section from every row that lists it, or null when the rows disagree on its number, times,
 * rooms or own dates. A component's own date field wins over dates it borrows. Borrowed dates that
 * differ between rows depend on which other components share each row, so the section is left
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
    starts: dates?.starts ?? null,
    ends: dates?.ends ?? null,
    meetings: dates?.meetings ?? first.meetings.map((m) => ({ ...m, starts: null, ends: null })),
    instructors: agreed((s) => s.instructors, []),
  }
}

/** A row whose option could be read: the number the page gives it and its class numbers. */
export type OptionRow = { row: HTMLTableRowElement; number: string; classes: string[] }

/** The cell of a row that holds this field of its classes, or the option's number, when it is visible. */
export function cellOf(
  { row }: OptionRow,
  field: 'OPTION_DESCR' | 'CMPNT_DESCR' | 'MTG_DT_LONG' | 'MTG_LOC_LONG' | 'INSTR_LONG',
) {
  const cell = row.querySelector('[id^="' + prefix + field + '"]')?.closest('td')
  return cell && visible(cell) ? cell : null
}

/**
 * What the page says of a long list, of which it shows the first fifty options: how many there are, and
 * the text of the button that shows the others, or none if it has another. Null once all are there.
 */
export type Rest = { total: number; button: string }

function restOf(doc: Document, rows: number): Rest | null {
  const count = /^1 - (\d{1,4}) of (\d{1,4}) options$/.exec(
    normalized(doc.getElementById(prefix + 'MSG_TEXT')),
  )
  if (!count || +count[2] <= rows) return null
  const button = normalized(doc.getElementById(prefix + 'CHANGE_BTN'))
  return { total: +count[2], button: /^Display \d{1,4} More$/.test(button) ? button : '' }
}

/**
 * Reads the visible options. `rows` counts the visible option rows and `unread` those without class
 * links or with a component that could not be parsed, and `listed` has the others. `rest` tells of the
 * options that the page does not show yet. With rows and no capture, none of the options can be saved.
 * `code` is empty when the page shows no readable course code.
 */
export function readOptions(doc: Document): {
  code: string
  capture: Capture | null
  unread: number
  rows: number
  listed: OptionRow[]
  rest: Rest | null
} {
  const term = normalized(doc.getElementById('TERM_VAL_TBL_DESCR'))
  const heading = normalized(doc.getElementById('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG'))
  const code = codePattern.test(heading) ? heading : ''
  const title = normalized(doc.getElementById('SSR_CRSE_INFO_V_COURSE_TITLE_LONG'))
  const shown = [...doc.querySelectorAll<HTMLTableRowElement>('tr[id^="SSR_CLS_DTLS_VW$"]')].filter(
    visible,
  )
  const rows = shown.length
  const rest = restOf(doc, rows)
  const nothing = { code, capture: null, rows, listed: [], rest }
  if (!code || !title || title.length > 160 || !/^20\d\d (Spring|Summer|Fall|Winter)$/.test(term))
    return { ...nothing, unread: 0 }
  const readings = new Map<string, Reading[]>()
  const options = new Map<string, string[]>()
  const listed: OptionRow[] = []
  let unread = 0
  for (const [i, row] of shown.entries()) {
    const links = row.querySelectorAll<HTMLAnchorElement>('a[id^="' + prefix + 'CMPNT_DESCR_"]')
    const parsed = [...links].filter(visible).map((link) => parseSection(row, link))
    const bundle = parsed.filter((r): r is Reading => r !== null)
    const ids = bundle.map((r) => r.section.classNumber)
    if (!ids.length || ids.length < links.length || new Set(ids).size !== ids.length) {
      unread++
      continue
    }
    for (const r of bundle)
      readings.set(r.section.classNumber, [...(readings.get(r.section.classNumber) ?? []), r])
    options.set([...ids].sort().join('-'), ids)
    const number = normalized(row.querySelector('a[id^="' + prefix + 'OPTION_DESCR"]'))
    listed.push({ row, number: /^\d{1,4}$/.test(number) ? number : String(i + 1), classes: ids })
  }
  if (!options.size) return { ...nothing, unread }
  const sections = [...readings.values()].map(settle)
  // A component shown with different times, rooms or own dates in two rows makes the listing inconsistent.
  if (!sections.every((s) => s !== null)) return { ...nothing, unread }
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
  return { code, capture, unread, rows, listed, rest }
}

/**
 * Course facts read during one page view. Requirements, instruction modes and the dates of meetings come
 * from class details and are kept by class number, with the section number the detail showed.
 */
export type Facts = {
  description: string | null
  units: { credits: number; creditsMax: number | null } | null
  sections: Record<
    string,
    { number: string; mode?: string; requirements?: string; meetings?: Meeting[] }
  >
}

export const noFacts = (): Facts => ({ description: null, units: null, sections: {} })

const factLimit = 4000
// Class details name instruction modes in their own words. These two were confirmed on the public
// pages. Any other label is kept as shown.
const modeNames = new Map([
  ['Face to Face', 'In person'],
  ['100-Percent Online Course', 'Online'],
])

/** "3.00" or "1.00 - 3.00" as credits and a higher maximum, or null when unreadable. */
export function units(value: string): Facts['units'] {
  const match = /^(\d{1,2}(?:\.\d{1,2})?)(?: - (\d{1,2}(?:\.\d{1,2})?))?$/.exec(value)
  if (!match) return null
  const credits = +match[1],
    most = match[2] === undefined ? credits : +match[2]
  return most < credits || most > 20 ? null : { credits, creditsMax: most > credits ? most : null }
}

// Course Information starts collapsed. Its fields count only once the student expands it.
function expanded(node: Element | null) {
  const toggle = node?.closest('.psc_collapsible')?.querySelector('.ps_header-group [aria-expanded]')
  return node?.matches('span') && toggle?.getAttribute('aria-expanded') === 'true'
}

function courseInformation(doc: Document) {
  const field = (id: string) => {
    const node = doc.getElementById(id)
    return expanded(node) ? normalized(node) : ''
  }
  const description = field('SSR_CRSE_INFO_V_DESCRLONG')
  return {
    description: description && description.length <= factLimit ? description : null,
    units: units(field('SSR_CLSRCH_F_WK_UNITS_RANGE')),
  }
}

/**
 * The columns of an open class detail by their headings, each with the text of its cells by row. Their
 * fields have generic names, which mean something else on every tab.
 */
function detailColumns(doc: Document) {
  const field = 'DERIVED_SSR_FL_SSR_DTL_FIELD'
  const columns = new Map<string, Map<string, string>>()
  for (const label of doc.querySelectorAll('[id*="div' + field + '"]')) {
    const column = /^win\d+divDERIVED_SSR_FL_SSR_DTL_FIELD(\d+)lblhdro?\$0$/.exec(label.id)?.[1]
    const heading = normalized(label)
    if (!column || !heading) continue
    const cells = columns.get(heading) ?? new Map<string, string>()
    const start = field + column + '$'
    for (const cell of doc.querySelectorAll('span[id^="' + start + '"]'))
      cells.set(cell.id.slice(start.length), normalized(cell))
    columns.set(heading, cells)
  }
  return columns
}

/** The dated meetings on the Meeting Information tab of an open class detail, or null. */
function detailMeetings(columns: ReturnType<typeof detailColumns>) {
  const [dates, days, times, rooms] = ['Meeting Dates', 'Days', 'Times', 'Room'].map((name) =>
    columns.get(name),
  )
  if (!dates || !days || !times || !rooms) return null
  return datedMeetings(
    [...dates].map(([row, text]) => ({
      dates: text,
      days: days.get(row) ?? '',
      time: times.get(row) ?? '',
      room: rooms.get(row) ?? '',
    })),
  )
}

/**
 * The class an open class detail shows for this course, with the instruction mode on its Class
 * Details tab, the dates on its Meeting Information tab and the enrollment requirements on its
 * Enrollment Information tab. Its units belong to
 * the component, such as 0.00 for a lab, so they are not read as the course's credits.
 */
export function classDetail(doc: Document, code: string) {
  if (normalized(doc.querySelector('span#PT_TITLE')) !== 'Class Information') return null
  const heading = normalized(doc.querySelector('span#DERIVED_SSR_FL_SSR_SBJ_CAT_NBR'))
  const shown = /^[A-Za-z]+ ([\w.-]{1,12}) - Class Nbr (\d{1,8})$/.exec(
    normalized(doc.querySelector('span#DERIVED_SSR_FL_SSR_SESSION_TRAN')),
  )
  if (!shown || (heading !== code && !heading.startsWith(code + ' '))) return null
  const columns = detailColumns(doc)
  const modes = new Set([...(columns.get('Instruction Mode')?.values() ?? [])].filter(Boolean))
  const [value] = modes
  const mode = modes.size === 1 && value.length <= 40 ? (modeNames.get(value) ?? value) : null
  let requirements: string | null = null
  const group = doc.querySelector('[id$="divDERIVED_SSR_FL_SSR_GRP_EI"]')
  if (group && normalized(group.querySelector('#DERIVED_SSR_FL_SSR_ENR_REQ_FL')) === 'Requirements') {
    const rows = group.querySelectorAll('span[id^="SSR_CLASSDT2_FL_SSR_CLASSDTL_DATA$"]')
    const value = [...rows].map(normalized).filter(Boolean).join(' ')
    if (value && value.length <= factLimit) requirements = value
  }
  return {
    number: shown[1],
    classNumber: shown[2],
    mode,
    requirements,
    meetings: detailMeetings(columns),
  }
}

/** Same-origin modal frames that hold a class detail. */
export function detailFrames(doc: Document) {
  return [...doc.querySelectorAll<HTMLIFrameElement>('iframe[name^="ptModFrame"]')].flatMap((frame) => {
    if (!/^ptModFrame_\d+$/.test(frame.name) || !visible(frame)) return []
    const page = frame.contentDocument
    const url = page?.location
    return page &&
      url?.origin === 'https://my.unt.edu' &&
      /^\/psc\/ps(?:_\d+)?\/EMPLOYEE\/SA\/c\/SSR_STUDENT_FL\.SSR_CRSE_INFO_FL\.GBL$/.test(url.pathname)
      ? [page]
      : []
  })
}

/** Adds what the expanded Course Information group and each open class detail show for this course. */
export function readFacts(doc: Document, details: Document[], capture: Capture, known: Facts): Facts {
  const info = courseInformation(doc)
  const facts: Facts = {
    description: info.description ?? known.description,
    units: info.units ?? known.units,
    sections: { ...known.sections },
  }
  for (const detail of details) {
    const shown = classDetail(detail, capture.course.code)
    if (!shown || (!shown.mode && !shown.requirements && !shown.meetings)) continue
    const { classNumber, number, mode, requirements, meetings } = shown
    if (!capture.course.sections.some((s) => s.classNumber === classNumber && s.number === number))
      continue
    const prior = facts.sections[classNumber]
    facts.sections[classNumber] = {
      ...(prior?.number === number && prior),
      number,
      ...(mode && { mode }),
      ...(requirements && { requirements }),
      ...(meetings && { meetings }),
    }
  }
  return facts
}

/** A section with the dates that its class detail lists for the days, times and rooms in the grid. */
function withDates(section: Section, detail: Meeting[] | undefined): Section {
  if (!detail || !sameWeek(section.meetings, detail)) return section
  const known = section.detailDates === undefined && equal(ordered(section.meetings), ordered(detail))
  return known ? section : { ...section, detailDates: 'read', meetings: detail }
}

export function withFacts(capture: Capture, facts: Facts): Capture {
  const { course } = capture
  return {
    ...capture,
    course: {
      ...course,
      description: facts.description ?? course.description,
      ...facts.units,
      sections: course.sections.map((s) => {
        const read = facts.sections[s.classNumber]
        if (read?.number !== s.number) return s
        const { meetings, ...shown } = read
        return withDates({ ...s, ...shown }, meetings)
      }),
    },
  }
}
