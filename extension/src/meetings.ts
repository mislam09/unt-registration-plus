import type { Meeting } from '../../shared/model'
import { unverifiedCampus, validDates, validRange } from '../../shared/public'
import { campusOf } from './buildings'

const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** What a field says when there is nothing to tell. */
const nothing = /^(none|tba|to be announced|no facility assigned)$/i

type Place = Pick<Meeting, 'room' | 'campus'>
type Dates = Pick<Meeting, 'starts' | 'ends'>
const undated: Dates = { starts: null, ends: null }

// Rooms in buildings outside the building directory get a label and no travel buffer.
function placeOf(room: string): Place {
  if (!room || nothing.test(room)) return { room: null, campus: null }
  if (/Internet Course/i.test(room)) return { room, campus: null }
  return { room, campus: campusOf(room) ?? unverifiedCampus }
}

function minutes(clock: string) {
  const match = /^(1[0-2]|[1-9]):([0-5]\d)(AM|PM)$/.exec(clock)
  if (!match) return -1
  return (+match[1] % 12) * 60 + +match[2] + (match[3] === 'PM' ? 720 : 0)
}

/** "01/11/2027 - 05/07/2027" as inclusive ISO dates, or without dates when it cannot be read. */
function rangeOf(text: string): Dates {
  const d = /^(\d\d)\/(\d\d)\/(\d{4}) - (\d\d)\/(\d\d)\/(\d{4})$/.exec(text.replace(/\s+/g, ' ').trim())
  const dates = d && { starts: `${d[3]}-${d[1]}-${d[2]}`, ends: `${d[6]}-${d[4]}-${d[5]}` }
  return dates && validRange(dates) ? dates : undated
}

const lines = (field: string) => field.split(/\n+/).map((line) => line.trim())

/** From the first date in this field to the last, whose lines can have a range each. */
export function spanOf(dates: string): Dates {
  const ranges = lines(dates).map(rangeOf)
  return ranges.reduce((all, range) => (all.starts && range.starts ? covering(all, range) : undated))
}

/** ISO dates sort as text. */
const covering = (a: Dates, b: Dates): Dates => ({
  starts: [a.starts!, b.starts!].sort()[0],
  ends: [a.ends!, b.ends!].sort()[1],
})

/** Days with the time under or beside them, or null for days and entries without a time. */
type Pattern = { days: number[]; start: number; end: number } | null

/**
 * The patterns of a schedule, each a line of days and a line with their time. myUNT leaves out the time
 * that a pattern does not have, so days can follow days. None when any of the text cannot be read.
 */
function patterns(schedule: string): Pattern[] {
  const found: Pattern[] = []
  let days: number[] = []
  const untimed = () => {
    if (days.length) found.push(null)
    days = []
  }
  for (const line of lines(schedule)) {
    if (nothing.test(line)) {
      found.push(null)
      days = []
      continue
    }
    for (const [i, part] of line.split(/(\d{1,2}:\d\d[AP]M to \d{1,2}:\d\d[AP]M)/).entries()) {
      if (i % 2) {
        const [start, end] = part.split(' to ').map(minutes)
        if (!days.length || start < 0 || end <= start) return []
        found.push({ days, start, end })
        days = []
      } else if (part.trim()) {
        untimed()
        days = part
          .trim()
          .split(/\s+/)
          .map((word) => dayNames.indexOf(word) + 1)
        if (days.includes(0)) return []
      }
    }
  }
  untimed()
  return found
}

const atOneTime = (a: Meeting, b: Meeting) => a.day === b.day && a.start < b.end && b.start < a.end

/** One meeting for two at one time: from the earlier start to the later end, in every room they name. */
function both(a: Meeting, b: Meeting): Meeting | null {
  if (a.room && b.room && a.campus !== b.campus) return null
  const rooms = [a, b].flatMap(({ room }) => room?.split(' / ') ?? [])
  const room = [...new Set(rooms)].join(' / ')
  if (room.length > 120) return null
  return {
    day: a.day,
    start: Math.min(a.start, b.start),
    end: Math.max(a.end, b.end),
    room: room || null,
    campus: a.room ? a.campus : b.campus,
    ...(a.starts && b.starts ? covering(a, b) : undated),
  }
}

/** These meetings with one in place of any at one time, or null when those are on two campuses. */
function joined(meetings: Meeting[]): Meeting[] | null {
  const result: Meeting[] = []
  for (const meeting of meetings) {
    let whole = meeting
    let place = result.length
    for (;;) {
      const at = result.findIndex((other) => atOneTime(other, whole))
      if (at < 0) break
      const [other] = result.splice(at, 1)
      const one = both(other, whole)
      if (!one) return null
      whole = one
      place = Math.min(place, at)
    }
    result.splice(place, 0, whole)
  }
  return result
}

/**
 * The weekly meetings of a class, from a line of days and a time, a room and a date range for each
 * pattern, or one room or range for all of them. Patterns without a time are left out. None when a field
 * cannot be read or when the class would be on two campuses at one time.
 */
export function meetings(schedule: string, location: string, dates = ''): Meeting[] {
  const found = patterns(schedule)
  const rooms = lines(location)
  const ranges = lines(dates)
  if (rooms.length > 1 && rooms.length !== found.length) return []
  const each = found.flatMap((pattern, i): Meeting[] => {
    if (!pattern) return []
    const { days, start, end } = pattern
    const place = placeOf(rooms[i] ?? rooms[0])
    const text = ranges.length === 1 ? ranges[0] : ranges.length === found.length ? ranges[i] : ''
    const range = rangeOf(text)
    return days.map((day) => {
      return { day, start, end, ...place, ...(validDates({ day, ...range }) ? range : undated) }
    })
  })
  return joined(each) ?? []
}
