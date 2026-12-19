import type { Capture } from '../../shared/public'
import type { Meeting, Section } from '../../shared/model'

const codePattern = /^[A-Z]{2,8} \d{1,6}[A-Z]?$/
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const prefix = 'SSR_CLSRCH_F_WK_SSR_'

function visible(node: Element) {
  if (node.closest('[hidden],[aria-hidden=true]')) return false
  return !node.checkVisibility || node.checkVisibility({ visibilityProperty: true })
}

function text(node: Element | null) {
  return node && visible(node) ? ((node as HTMLElement).innerText ?? node.textContent ?? '').trim() : ''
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

function campusFor(room: string) {
  const code = room.toUpperCase().split(/\s+/)[0]
  if (code === 'NTDP') return 'Discovery Park'
  if (code === 'FRLD') return 'Frisco'
  if (['GAB', 'BLB', 'LANG', 'WH', 'ART', 'LIFE', 'PHYS', 'AUD', 'EESAT'].includes(code)) return 'Denton'
  return null
}

function minutes(clock: string) {
  const match = /^(1[0-2]|[1-9]):([0-5]\d)(AM|PM)$/.exec(clock)
  if (!match) return -1
  return (+match[1] % 12) * 60 + +match[2] + (match[3] === 'PM' ? 720 : 0)
}

export function meetings(raw: string, location: string): Meeting[] {
  const entries = raw.replace(/\s+/g, ' ').trim()
  const pattern = /([A-Za-z ]+?)\s*(\d{1,2}:\d{2}[AP]M) to (\d{1,2}:\d{2}[AP]M)/g
  const result: Meeting[] = []
  const rooms = location.split(/\n+/).map((v) => v.trim())
  const matches = [...entries.matchAll(pattern)]
  if (entries.replace(pattern, '').trim() || (rooms.length > 1 && rooms.length !== matches.length))
    return []
  for (const [i, match] of matches.entries()) {
    const start = minutes(match[2]),
      end = minutes(match[3])
    if (start < 0 || end <= start) return []
    const room = rooms[i] ?? rooms[0]
    for (const word of match[1].trim().split(' ')) {
      const day = dayNames.indexOf(word) + 1
      if (!day || result.some((m) => m.day === day && m.start < end && start < m.end)) return []
      result.push({ day, start, end, room: room || null, campus: campusFor(room) })
    }
  }
  return result
}

function parseSection(row: Element, link: HTMLAnchorElement): Section | null {
  const part = link.id.match(/CMPNT_DESCR_(\d+)\$/)?.[1]
  const section = /^Section ([\w.-]{1,12}) - Class Nbr (\d{1,8})$/.exec(normalized(link))
  if (!section || !part) return null
  const [, number, classNumber] = section
  const field = (name: string) =>
    text(row.querySelector('span[id^="' + prefix + name + '_' + part + '$"]'))
  const schedule = field('MTG_SCHED_L')
  const room = field('MTG_LOC_LONG')
  const blocks = meetings(schedule, room)
  const availability = field('DESCR50')
  const seats = /^Open Seats (\d+) of (\d+)$/.exec(availability)
  const status = normalized(row.querySelector('span[id^="SSR_DER_CS_GRP_SSR_DESCR$"]'))
  const names = field('INSTR_LONG')
    .split(/\n+/)
    .map((n) => n.trim())
    .filter((n) => n && !/^(staff|to be announced|tba)$/i.test(n))
  return {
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
    timing: blocks.length ? 'scheduled' : /^asynchronous$/i.test(schedule) ? 'async' : 'unknown',
    meetings: blocks,
    instructors: names.map((name, i) => ({
      id: classNumber + '-' + i,
      name: name.replace(/^([^,]+),\s*([^,]+)$/, '$2 $1'),
    })),
  }
}

export function readCourse(doc: Document): Capture | null {
  const term = normalized(doc.getElementById('TERM_VAL_TBL_DESCR'))
  const code = normalized(doc.getElementById('SSR_CRSE_INFO_V_SSS_SUBJ_CATLG'))
  const title = normalized(doc.getElementById('SSR_CRSE_INFO_V_COURSE_TITLE_LONG'))
  if (
    !codePattern.test(code) ||
    !title ||
    title.length > 160 ||
    !/^20\d\d (Spring|Summer|Fall|Winter)$/.test(term)
  )
    return null
  const sections = new Map<string, Section>()
  const options = new Map<string, string[]>()
  const rows = doc.querySelectorAll('tr[id^="SSR_CLS_DTLS_VW$"]')
  for (const row of rows) {
    if (!visible(row)) continue
    const links = row.querySelectorAll<HTMLAnchorElement>('a[id^="' + prefix + 'CMPNT_DESCR_"]')
    const parsed = [...links].filter(visible).map((link) => parseSection(row, link))
    if (!parsed.length || parsed.some((s) => !s)) continue
    const bundle = parsed.filter((s): s is Section => s !== null)
    const ids = bundle.map((s) => s.classNumber)
    if (new Set(ids).size !== ids.length) continue
    for (const s of bundle) {
      const prior = sections.get(s.classNumber)
      if (
        prior &&
        (prior.number !== s.number || JSON.stringify(prior.meetings) !== JSON.stringify(s.meetings))
      )
        return null
      sections.set(s.classNumber, s)
    }
    options.set([...ids].sort().join('-'), ids)
  }
  if (!options.size) return null
  return {
    term,
    collected: new Date().toISOString(),
    course: {
      code,
      title,
      description: '',
      prerequisites: '',
      corequisites: '',
      credits: null,
      sections: [...sections.values()],
      options: [...options.values()],
      matches: [],
    },
  }
}
