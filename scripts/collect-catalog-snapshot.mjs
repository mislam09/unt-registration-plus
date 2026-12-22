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

/** The session that the page names for an option, such as "Regular Academic Session". */
function sessionOf(option, { sessions }) {
  const key = (classes) => classes.toSorted().join(' ')
  return sessions.find(({ classes }) => key(classes) === key(option))?.session
}

/** Why a course cannot be in the snapshot, or nothing. Gaps are never filled with guesses. */
function problem(about, term) {
  const { code, capture, unread, rest } = about
  if (!capture) return 'its options could not be read'
  const { course } = capture
  if (capture.term !== term.myunt || course.code !== code) return 'the page shows something else'
  if (unread) return `${unread} of its options could not be read`
  if (rest) return `the page shows only some of its ${rest.total} options`
  if (course.credits === null) return 'its credits could not be read'
  if (!course.options.every((option) => sessionOf(option, about)))
    return 'the session of an option could not be read'
  const undated = course.sections.find((s) => !s.starts || s.detailDates === 'unread')
  return undated ? `the dates of section ${undated.number} could not be read` : ''
}

// The day in Denton on which a page was read.
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
const dayOf = ({ collected }) => date.format(new Date(collected))

/**
 * Why students cannot plan the term with an option, or nothing. The dual credit session is for high
 * school students, and the first day of a winter class is the last to add it.
 */
function closedTo(option, about, term) {
  if (sessionOf(option, about) === 'Special Dual Credit Session') return 'dualCredit'
  const { sections } = about.capture.course
  const classes = sections.filter((section) => option.includes(section.classNumber))
  return classes.some((s) => s.ends < term.starts && s.starts <= dayOf(about)) ? 'winter' : ''
}

const byNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true })
const json = JSON.stringify
/** The parts, each on a line of its own. */
const lines = (parts) => '\n' + parts.join(',\n') + '\n'

/**
 * The title without what a few have in the search results after it, as in "Criminology. 3600. Criminology"
 * and "World Theatre After 1700."
 */
const titleOf = ({ title }) => title.replace(/\.(?: \d{4}\. .*)?$/, '')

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
  const kept = []
  const left = []
  const skipped = { dualCredit: 0, winter: 0 }
  for (const about of read.filter((course) => course.offered)) {
    const why = problem(about, term)
    const options = (why ? [] : about.capture.course.options).filter((option) => {
      const reason = closedTo(option, about, term)
      if (reason) skipped[reason]++
      return !reason
    })
    if (options.length) kept.push({ ...about, options })
    else left.push([about.code, why || 'students cannot add any of its classes'])
  }
  const [collected] = kept.map(dayOf).sort()
  const courses = kept
    .map((about) => {
      const { code, options: open, capture } = about
      const { course } = capture
      const classes = new Set(open.flat())
      const sections = course.sections
        .filter((section) => classes.has(section.classNumber))
        .map((section) => convertedSection(section, about, term))
        .sort((a, b) => byNumber(a.number, b.number) || byNumber(a.class_number, b.class_number))
      const place = new Map(sections.map((section, i) => [section.class_number, i]))
      const options = open
        .map((option) => [...option])
        .sort((a, b) => {
          const at = a.findIndex((number, i) => number !== b[i])
          return at < 0 ? a.length - b.length : place.get(a[at]) - (place.get(b[at]) ?? -1)
        })
      const { credits, creditsMax } = course
      const title = titleOf(about)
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
    `Options left out: ${skipped.dualCredit} for dual credit, ${skipped.winter} of the winter session`,
    `Not offered: ${missing.join(', ') || 'none'}`,
    ...left.map(([code, why]) => `Left out: ${code}, because ${why}`),
  ].join('\n')
  return { text, report }
}
