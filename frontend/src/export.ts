import type { Term } from '../../shared/model'
import { captures, termId, unverifiedCampus } from '../../shared/public'
import { days } from './calendar'
import type { Choice } from './calendar'
import { listedCredits } from '../../shared/credits'
import { timesAndCampus } from './Week'

/**
 * An iCalendar TEXT value. Line breaks of any kind become an escaped newline, tabs become spaces
 * and other control characters, which could end or corrupt the content line, are dropped.
 */
function escapeText(text: string) {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll(/\r\n|[\r\n\u2028\u2029]/g, '\\n')
    .replaceAll('\t', ' ')
    .replaceAll(/[\0-\x1f\x7f-\x9f]/g, '')
    .replaceAll(/([;,])/g, '\\$1')
}

function fold(line: string) {
  let result = '',
    bytes = 0
  const encoder = new TextEncoder()
  for (const char of line) {
    const length = encoder.encode(char).length
    if (bytes + length > 75) {
      result += '\r\n '
      bytes = 1
    }
    result += char
    bytes += length
  }
  return result
}

function localDate(time: number) {
  return new Date(time).toISOString().slice(0, 19).replace(/[-:]/g, '')
}

const datedMeetings = ({ section }: Choice) => (section.detailDates === 'unread' ? [] : section.meetings)

/** Whether the calendar file can hold a meeting: each has dates, its own or the term's. */
export function calendarReady(items: Choice[], term: Term) {
  const timed = items.flatMap(datedMeetings)
  return (
    timed.length > 0 && timed.every((m) => Boolean((m.starts && m.ends) || (term.starts && term.ends)))
  )
}

export function calendarFile(items: Choice[], term: Term) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UNT Registration Plus//Schedule//EN',
    'BEGIN:VTIMEZONE',
    'TZID:America/Chicago',
    'BEGIN:DAYLIGHT',
    'DTSTART:20070311T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
    'TZOFFSETFROM:-0600',
    'TZOFFSETTO:-0500',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'DTSTART:20071104T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'TZOFFSETFROM:-0500',
    'TZOFFSETTO:-0600',
    'END:STANDARD',
    'END:VTIMEZONE',
  ]
  const stamp = localDate(Date.now()) + 'Z'
  for (const item of items) {
    const { course, section } = item
    for (const m of datedMeetings(item)) {
      const start = Date.parse(m.starts || term.starts)
      const first = start + ((m.day - new Date(start).getUTCDay() + 7) % 7) * 86400000
      const count = Math.floor((Date.parse(m.ends || term.ends) - first) / 604800000) + 1
      if (count < 1) continue
      lines.push(
        'BEGIN:VEVENT',
        'UID:' +
          escapeText(
            [
              ...[term.id, section.classNumber, m.day, m.start],
              // A class with dates of its own can meet at one time of the week on several of them.
              ...(section.detailDates ? [m.starts] : []),
            ].join('-'),
          ) +
          '@untplanner.local',
        'DTSTAMP:' + stamp,
        'DTSTART;TZID=America/Chicago:' + localDate(first + m.start * 60000),
        'DTEND;TZID=America/Chicago:' + localDate(first + m.end * 60000),
        'RRULE:FREQ=WEEKLY;COUNT=' + count + ';BYDAY=' + days[m.day - 1].slice(0, 2).toUpperCase(),
        'SUMMARY:' + escapeText(course.code + ' · ' + section.component + ' ' + section.number),
        'LOCATION:' +
          escapeText([m.room, m.campus !== unverifiedCampus && m.campus].filter(Boolean).join(', ')),
        'END:VEVENT',
      )
    }
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}

/** The day of a time, such as "December 21, 2026", by the student's own clock unless a zone is given. */
export const longDate = (time: string, timeZone?: string) =>
  new Date(time).toLocaleDateString('en-US', { dateStyle: 'long', timeZone })

/** The day that a catalog term was read, for beside its seats. It is the same in every time zone. */
export const seatsAsOf = (term: Term) => 'Seats as of ' + longDate(term.collected, 'UTC')

/** The same day, where the classes stand without their seats. */
export const detailsAsOf = (term: Term) => 'Class details as of ' + longDate(term.collected, 'UTC')

/** When each course of a term was saved from myUNT, by course code, newest first. A catalog has none. */
export async function savedTimes(term: Term): Promise<Record<string, string>> {
  const saved = (await captures()).filter((capture) => termId(capture.term) === term.id)
  return Object.fromEntries(saved.map((capture) => [capture.course.code, capture.collected]))
}

/** Each item's "Saved December 21, 2026", given only for the course's first listed section. */
export function listedDates(items: Choice[], saved: Record<string, string> = {}) {
  return items.map(({ course: { code } }, i) =>
    saved[code] && items.findIndex((item) => item.course.code === code) === i
      ? 'Saved ' + longDate(saved[code])
      : '',
  )
}

/**
 * What the class numbers of a schedule are for, in the registration list and the course list file.
 * Courses saved from myUNT have a date each instead of the catalog's one.
 */
export function registrationNote(term: Term) {
  const note = 'Copy these class numbers and add them to your cart in myUNT.'
  return term.kind === 'public' ? note : `${note} ${seatsAsOf(term)}.`
}

export function classList(items: Choice[], term: Term, saved?: Record<string, string>) {
  const credits = listedCredits(items)
  const dates = listedDates(items, saved)
  return [
    term.label + ' · ' + term.source,
    registrationNote(term),
    ...items.map(({ course: c, section: s }, i) =>
      [
        c.code,
        credits[i],
        s.component + ' ' + s.number,
        '#' + s.classNumber,
        timesAndCampus(s, term),
        dates[i],
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  ].join('\n')
}

export function saveFile(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
