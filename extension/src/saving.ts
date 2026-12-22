import { removeListing } from '../../frontend/src/removal'
import { equal } from '../../shared/equal'
import { listingKey, listings, storageKey, validCapture, versioned } from '../../shared/public'
import type { Capture } from '../../shared/public'
import type { Credits } from '../../shared/credits'
import type { Section } from '../../shared/model'
import { roomName } from './buildings'
import { sameWeek } from './meetings'
import { listingLimit, optionKey, optionLimit, partOf, tooMany } from './messages'
import type { Chosen } from './messages'
import { keptTitle, readable } from './titles'

/** Why these options cannot be saved. */
export class Refusal extends Error {}

/** Whether a class meets on the days between the same dates, of which only its class detail tells which. */
const sameSpan = (read: Section, saved: Section) =>
  (read.detailDates !== undefined || saved.detailDates !== undefined) &&
  equal([read.starts, read.ends], [saved.starts, saved.ends]) &&
  sameWeek(read.meetings, saved.meetings)

/** Whether a class meets at the same times and places as when it was saved. */
const unmoved = (read: Section, saved: Section) =>
  read.timing === saved.timing && (equal(read.meetings, saved.meetings) || sameSpan(read, saved))

/** The modes that the grid tells by itself: "Online" by the room, and otherwise none. */
const gridModes = ['Unconfirmed', 'Online']

/**
 * A section as it was just read. What only its class detail shows is kept from the saved one, and so are
 * its mode and dates unless the class moved to other times or rooms since.
 */
function updated(read: Section, saved: Section | undefined): Section {
  if (saved?.number !== read.number) return read
  const requirements = read.requirements ?? saved.requirements
  const known = saved.mode !== 'Unconfirmed' && gridModes.includes(read.mode)
  const same = unmoved(read, saved)
  const dated = same && saved.detailDates === 'read' && read.detailDates !== 'read'
  return {
    ...read,
    mode: known && same ? saved.mode : read.mode,
    ...(requirements !== undefined && { requirements }),
    ...(dated && { detailDates: 'read' as const, meetings: saved.meetings }),
  }
}

/**
 * A saved section with what its class detail shows now. Its seats and the rest stay as saved, because
 * the page read them before.
 */
function supplemented(saved: Section, read: Section): Section {
  if (read.number !== saved.number || !unmoved(read, saved)) return saved
  const { mode, requirements, detailDates, meetings } = updated(read, saved)
  return {
    ...saved,
    mode,
    ...(requirements !== undefined && { requirements }),
    ...(detailDates && { detailDates, meetings }),
  }
}

/** A grid position can be reused for a different instructor, so a saved ID stays with its name. */
function identified(section: Section, saved: Section | undefined): Section {
  const ids = new Map(
    saved?.number === section.number ? saved.instructors.map((i) => [i.name, i.id]) : [],
  )
  const instructors = section.instructors.map(({ name }) => {
    const id = ids.get(name) ?? crypto.randomUUID().replaceAll('-', '').slice(0, 24)
    ids.set(name, id)
    return { id, name }
  })
  return { ...section, instructors }
}

const inOrder = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

/**
 * The listing that holds these options, taken from what the page shows now and, for options it does
 * not show, from what was saved. A page that was read before the listing was saved, in a tab left open,
 * adds sections and changes none. Nor do sections outside `changed`, if it is given. The date is the
 * oldest at which any section in the listing was read. Options and sections follow their numbers, so
 * that the order in which they were saved makes no difference.
 */
export function combined(
  options: string[][],
  read: Capture,
  saved?: Capture,
  changed?: string[],
): Capture {
  const shown = new Map(read.course.sections.map((s) => [s.classNumber, s]))
  const kept = new Map(saved?.course.sections.map((s) => [s.classNumber, s]))
  const current = !saved || read.collected >= saved.collected
  const taken = (number: string) =>
    shown.has(number) && (!kept.has(number) || (current && (changed?.includes(number) ?? true)))
  const held = [...new Set(options.flat())]
  const sections = held.map((number) => {
    const before = kept.get(number)
    if (taken(number)) return identified(updated(shown.get(number)!, before), before)
    return changed && shown.has(number) ? supplemented(before!, shown.get(number)!) : before!
  })
  const dates = held.map((number) => (taken(number) ? read.collected : saved!.collected))
  const numberOf = new Map(sections.map((s) => [s.classNumber, s.number]))
  const position = (option: string[]) => option.map((n) => numberOf.get(n)).join(' ')
  const { course } = read
  const known = saved?.course
  return versioned({
    ...read,
    collected: dates.sort()[0],
    course: {
      ...course,
      description: course.description || known?.description || '',
      ...(course.credits === null &&
        known && {
          credits: known.credits,
          ...(known.creditsMax !== undefined && { creditsMax: known.creditsMax }),
        }),
      sections: sections.sort((a, b) => inOrder(a.number, b.number)),
      options: [...options].sort((a, b) => inOrder(position(a), position(b))),
    },
  })
}

const chosenOf = (listing: Capture | undefined): Chosen | null =>
  listing ? { options: listing.course.options, collected: listing.collected } : null

/** A section with its rooms as they are read now. Version 1.0.0 saved them as the page writes them. */
const withRooms = (section: Section): Section => ({
  ...section,
  meetings: section.meetings.map((m) => ({ ...m, room: m.room && roomName(m.room) })),
})

async function savedAt(key: string): Promise<Capture | undefined> {
  const entry: unknown = (await chrome.storage.local.get(key))[key]
  if (!validCapture(entry) || storageKey(entry) !== key) return undefined
  return { ...entry, course: { ...entry.course, sections: entry.course.sections.map(withRooms) } }
}

async function store(listing: Capture) {
  if (listing.course.options.length > optionLimit) throw new Refusal(tooMany)
  if (!validCapture(listing) || JSON.stringify(listing).length > listingLimit)
    throw new Refusal('Too many options to save for one course. Save fewer.')
  await chrome.storage.local.set({ [storageKey(listing)]: listing })
}

/**
 * Runs one change of the saved options at a time, each from what the one before it left, so that two
 * tabs and quick clicks lose nothing. The inner lock is the one under which `removeListing` works, for
 * the popup and the planner as well.
 */
const oneByOne = <T>(change: () => Promise<T>): Promise<T> =>
  navigator.locks.request('options', () => navigator.locks.request('removal', change))

/** The options of a course that are saved, or null. */
export const chosen = async (term: string, code: string) =>
  chosenOf(await savedAt(listingKey(term, code)))

/** The credits saved with a course, which a page may not show, or null. */
export async function creditsOf(term: string, code: string): Promise<Credits | null> {
  const course = (await savedAt(listingKey(term, code)))?.course
  return course && course.credits !== null
    ? { credits: course.credits, creditsMax: course.creditsMax }
    : null
}

/**
 * The page with the full title of its course from the search results. Without it, the saved title stays,
 * which may be a full one.
 */
async function titled(capture: Capture, saved: Capture | undefined): Promise<Capture> {
  const { course } = capture
  const title = (await keptTitle(course.code)) ?? saved?.course.title ?? course.title
  return { ...capture, course: { ...course, title: readable(title) } }
}

/**
 * Adds these options to the saved ones. With `changed`, the classes that were read anew, it only updates
 * those already among them.
 */
export const choose = (capture: Capture, changed?: string[]) =>
  oneByOne(async () => {
    const saved = await savedAt(storageKey(capture))
    const before = new Map(saved?.course.options.map((option) => [optionKey(option), option]))
    const given = capture.course.options.filter((option) => !changed || before.has(optionKey(option)))
    if (!given.length) return chosenOf(saved)
    for (const option of given) before.set(optionKey(option), option)
    const read = await titled(partOf(capture, given), saved)
    const listing = combined([...before.values()], read, saved, changed)
    if (!equal(listing, saved)) await store(listing)
    return chosenOf(listing)
  })

/**
 * Removes these options, or all of them without `options`. The last one takes the listing and its plan
 * along, as Remove in the popup does.
 */
export const drop = (term: string, code: string, options?: string[][]) =>
  navigator.locks.request('options', async (): Promise<Chosen | null> => {
    const key = listingKey(term, code)
    if (options) {
      const gone = new Set(options.map(optionKey))
      const left = await navigator.locks.request('removal', async () => {
        const saved = await savedAt(key)
        const kept = saved?.course.options.filter((option) => !gone.has(optionKey(option)))
        if (saved && kept!.length && kept!.length < saved.course.options.length)
          await store(partOf(saved, kept!))
        return kept && { options: kept, collected: saved!.collected }
      })
      if (!left) return null
      if (left.options.length) return left
    }
    // The lock is free again here, because the removal takes it itself.
    await removeListing(key)
    return null
  })

/** These options with what is saved of their classes from class details, such as their exact dates. */
export async function detailed(capture: Capture): Promise<Capture> {
  const saved = (await savedAt(storageKey(capture)))?.course.sections
  if (!saved) return capture
  const known = new Map(saved.map((s) => [s.classNumber, s]))
  const sections = capture.course.sections.map((s) => updated(s, known.get(s.classNumber)))
  return { ...capture, course: { ...capture.course, sections } }
}

/** The other courses saved in this term. */
export async function othersOf({ term, course }: Capture) {
  const saved = listings(await chrome.storage.local.get<Record<string, unknown>>(null))
  return saved.filter((other) => other.term === term && other.course.code !== course.code)
}
