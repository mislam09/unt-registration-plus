import { createHash } from 'node:crypto'

/** Words with single spaces between them. */
export const words = (value) => value.replace(/\s+/g, ' ').trim()

const source = {
  source: 'unt-class-search',
  label: 'UNT class search',
  kind: 'official',
  url: 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL',
}

/**
 * An id made from the name alone, so that a person keeps it in the next snapshot. The digits tell names
 * apart that are alike without accents and signs. Letter case makes no other person.
 */
export function instructorId(name) {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  const slug = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const digits = createHash('sha256').update(name.normalize('NFKC').toLowerCase()).digest('hex')
  return [slug.slice(0, 50), digits.slice(0, 6)].filter(Boolean).join('-')
}

/** A room such as "Gab 105 / Frisco Landing 150", with the codes of buildings in capitals as on signs. */
const roomName = (room) =>
  room &&
  room
    .split(' / ')
    .map((one) => one.replace(/^\S+(?= \S+$)/, (building) => building.toUpperCase()))
    .join(' / ')

/** Dates of its own, or none for the whole term. */
const span = ({ starts, ends }, term) =>
  starts && !(starts === term.starts && ends === term.ends) ? { starts, ends } : {}

const online = '100-Percent Online Course'
const inPerson = 'Face to Face'
const modeNames = new Map([
  [online, 'Online'],
  [inPerson, 'In person'],
])

/** The modes of a course that the class page cannot tell apart, but for the usual one. */
export function unsettledModes(modes) {
  const others = modes.filter((mode) => mode !== online)
  return others.includes(inPerson) ? others.filter((mode) => mode !== inPerson) : others.slice(1)
}

/**
 * The instruction mode. The class page shows only the online classes, by their room. For the others it is
 * the one of the course's modes in the search that remains: a class with a room is not fully online, one
 * that the search does not list for a mode has another, and one that it lists alone has that mode. A lab
 * that it lists with its lecture may have either.
 */
function modeOf({ classNumber, mode, meetings }, modes, filtered) {
  const placed = meetings.some((m) => m.campus)
  if (mode !== 'Unconfirmed' && !(mode === 'Online' && placed)) return mode
  let possible = modes.filter((mode) => mode !== online || !placed)
  for (const [mode, options] of Object.entries(filtered)) {
    const own = options.filter((option) => option.includes(classNumber))
    if (own.some((option) => option.length === 1)) possible = [mode]
    else if (!own.length) possible = possible.filter((other) => other !== mode)
  }
  return possible.length === 1 ? (modeNames.get(possible[0]) ?? possible[0]) : 'Unconfirmed'
}

function convertedSection(section, { modes, filtered = {} }, term) {
  return {
    class_number: section.classNumber,
    number: section.number,
    component: section.component,
    mode: modeOf(section, modes, filtered),
    status: section.status,
    seats: section.seats,
    capacity: section.capacity,
    timing: section.timing,
    ...span(section, term),
    meetings: section.meetings.map((m) => ({
      day: m.day,
      start: m.start,
      end: m.end,
      campus: m.campus,
      room: roomName(m.room),
      ...span(m, term),
    })),
    instructors: section.instructors.map(({ name }) => ({ id: instructorId(name), name })),
  }
}

/** The importer holds one meeting of a section for each weekday and start, not a class on three Saturdays. */
const weekly = ({ day, start }) => day + ' ' + start

/** Why a course cannot be in the snapshot, or nothing. Gaps are never filled with guesses. */
function problem({ code, capture, unread, rest }, term) {
  if (!capture) return 'its options could not be read'
  const { course } = capture
  if (capture.term !== term.myunt || course.code !== code) return 'the page shows something else'
  if (unread) return `${unread} of its options could not be read`
  if (rest) return `the page shows only some of its ${rest.total} options`
  if (course.credits === null) return 'its credits could not be read'
  const undated = course.sections.find((s) => !s.starts || s.detailDates === 'unread')
  if (undated) return `the dates of section ${undated.number} could not be read`
  const apart = course.sections.find((s) => new Set(s.meetings.map(weekly)).size < s.meetings.length)
  return apart ? `section ${apart.number} meets on single dates, which the importer cannot hold` : ''
}

const byNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true })
const json = JSON.stringify
/** The parts, each on a line of its own. */
const lines = (parts) => '\n' + parts.join(',\n') + '\n'

/** The course on a line, then its sections, and its options on the last. */
function courseText({ sections, options, ...course }) {
  const each = sections.map((section) => json(section))
  return `${json(course).slice(0, -1)},"sections":[${lines(each)}],"options":${json(options)}}`
}

/**
 * The importer's file (ingestion/planner_etl/catalog.py) from the courses as read, and a report of those
 * left out. The same pages give the same text: courses are in order of their codes and sections in order
 * of their numbers.
 */
export function snapshot(id, term, read) {
  const offered = read.filter((course) => course.offered)
  const left = offered.map((course) => [course.code, problem(course, term)]).filter(([, why]) => why)
  const kept = offered.filter((course) => !left.some(([code]) => code === course.code))
  // The earliest day on which one of the pages was read, in Denton.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
  const [collected] = kept.map((course) => day.format(new Date(course.collected))).sort()
  const courses = kept
    .map((about) => {
      const { code, title, capture } = about
      const { course } = capture
      const sections = course.sections
        .map((section) => convertedSection(section, about, term))
        .sort((a, b) => byNumber(a.number, b.number) || byNumber(a.class_number, b.class_number))
      const place = new Map(sections.map((section, i) => [section.class_number, i]))
      const options = course.options
        .map((option) => [...option])
        .sort((a, b) => {
          const at = a.findIndex((number, i) => number !== b[i])
          return at < 0 ? a.length - b.length : place.get(a[at]) - (place.get(b[at]) ?? -1)
        })
      const { credits, creditsMax } = course
      return { code, title, credits, ...(creditsMax && { credits_max: creditsMax }), sections, options }
    })
    .sort((a, b) => byNumber(a.code, b.code))
  const { label, starts, ends, scope, example } = term
  const about = { ...source, collected, term: id, term_label: label, starts, ends, scope }
  const head = json({ ...about, ...(example && { example }) }).slice(0, -1)
  const text = `${head},"courses":[${lines(courses.map(courseText))}]}\n`
  const missing = read.filter((course) => !course.offered).map((course) => course.code)
  const count = courses.reduce((total, course) => total + course.sections.length, 0)
  const report = [
    `Courses: ${courses.length}, sections: ${count}`,
    `Not offered: ${missing.join(', ') || 'none'}`,
    ...left.map(([code, why]) => `Left out: ${code}, because ${why}`),
  ].join('\n')
  return { text, report }
}
