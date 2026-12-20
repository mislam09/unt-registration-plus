import type { Term } from '../../shared/model'
import { days } from './calendar'
import type { Choice } from './calendar'
import { listedCredits } from './credits'
import { times } from './Week'

function escapeText(text: string) {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll(/\r?\n/g, '\\n')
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

/** Whether the chosen sections have timed meetings and each has dates, its own or the term's. */
export function calendarReady(items: Choice[], term: Term) {
  const timed = items.flatMap((c) => c.section.meetings)
  return (
    timed.length > 0 && timed.every((m) => Boolean((m.starts && m.ends) || (term.starts && term.ends)))
  )
}

export function calendarFile(items: Choice[], term: Term) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UNT Course Planner//Schedule//EN',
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
  for (const { course, section } of items)
    for (const m of section.meetings) {
      const start = Date.parse(m.starts || term.starts)
      const first = start + ((m.day - new Date(start).getUTCDay() + 7) % 7) * 86400000
      const count = Math.floor((Date.parse(m.ends || term.ends) - first) / 604800000) + 1
      if (count < 1) continue
      const prefix = term.kind === 'synthetic' ? '[Demo] ' : ''
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + term.id + '-' + section.classNumber + '-' + m.day + '-' + m.start + '@untplanner.local',
        'DTSTAMP:' + stamp,
        'DTSTART;TZID=America/Chicago:' + localDate(first + m.start * 60000),
        'DTEND;TZID=America/Chicago:' + localDate(first + m.end * 60000),
        'RRULE:FREQ=WEEKLY;COUNT=' + count + ';BYDAY=' + days[m.day - 1].slice(0, 2).toUpperCase(),
        'SUMMARY:' + escapeText(prefix + course.code + ' · ' + section.component + ' ' + section.number),
        'LOCATION:' + escapeText([m.room, m.campus].filter(Boolean).join(', ')),
        'END:VEVENT',
      )
    }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}

export function classList(items: Choice[], term: Term) {
  const credits = listedCredits(items)
  return [
    term.label + ' · ' + term.source,
    ...items.map(({ course: c, section: s }, i) =>
      [
        c.code,
        s.component,
        s.number,
        '#' + s.classNumber,
        times(s, term),
        ...(credits[i] ? [credits[i]] : []),
      ].join(' · '),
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
