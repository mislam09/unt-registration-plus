import { sameName } from '../../shared/instructors'
import type { Block, Course, Plan, Preferences, Term } from '../../shared/model'
import { choiceKey } from './listings'

/** The most courses the scheduler takes in one request. */
export const courseLimit = 10

export type Workspace = {
  codes: string[]
  /** Courses that schedules may leave out. */
  optional: string[]
  /** The number of each course's color, from 0 to 9, which it keeps while others come and go. */
  colors: Record<string, number>
  prefs: Preferences
  option: number
  /** Whether these are the courses and pins of the term's example schedule, unchanged so far. */
  example: boolean
}

/** Keeps the colors that these courses have, and gives each other course the first free one. */
function colored(codes: string[], kept: Record<string, number>) {
  const colors: Record<string, number> = {}
  const free = new Set(Array.from({ length: courseLimit }, (_, i) => i))
  for (const [code, color] of Object.entries(kept))
    if (codes.includes(code) && free.delete(color)) colors[code] = color
  for (const code of codes) {
    if (code in colors) continue
    const [next] = free
    free.delete(next)
    colors[code] = next
  }
  return colors
}

/** The workspace a term starts with: its example schedule, or an empty one without it. */
export function initial(term: Term, withExample = true): Workspace {
  const example = withExample ? term.example : undefined
  const codes = example?.codes ?? []
  return {
    codes,
    optional: [],
    colors: colored(codes, {}),
    example: !!example,
    option: 0,
    prefs: {
      travelMinutes: 20,
      earliest: 540,
      latest: 1020,
      openOnly: true,
      minimizeGaps: true,
      fewerDays: false,
      fewerTransfers: true,
      shorterDays: true,
      preferredInstructors: [],
      pinned: example?.pinned ?? [],
      excluded: [],
      blocked: [],
    },
  }
}

/**
 * The start of the student's own schedule, without the courses and pins of the example that was shown
 * but with the preferences set meanwhile.
 */
export const startOwn = (term: Term, { prefs }: Workspace): Workspace => ({
  ...initial(term, false),
  prefs: { ...prefs, pinned: [], excluded: [] },
})

/**
 * The terms that the website plans, the latest first. One that is made up for development and tests
 * takes part only when the service has no other.
 */
export function websiteTerms(terms: Term[]) {
  const real = terms.filter((term) => term.kind !== 'synthetic')
  return (real.length ? real : terms).toSorted((a, b) => b.starts.localeCompare(a.starts))
}

export const storageKey = (term: Term) => 'planner:v1:' + term.id

const texts = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
const blocks = (value: unknown): value is Block[] =>
  Array.isArray(value) &&
  value.every((b) => b && [b.day, b.start, b.end].every((n) => typeof n === 'number'))

/**
 * Validates a stored workspace, so that a damaged one cannot stop the planner each time it opens.
 * Returns undefined for a missing or malformed one. A list or preference that is missing takes its
 * default, and a course without a color gets the first free one.
 */
export function parseWorkspace(term: Term, stored: unknown): Workspace | undefined {
  const value = stored as Partial<Workspace> | null | undefined
  const { codes, optional = [], colors, option, prefs, example } = value ?? {}
  if (
    !texts(codes) ||
    codes.length > courseLimit ||
    !texts(optional) ||
    !Number.isInteger(option) ||
    option! < 0 ||
    !prefs ||
    ![prefs.pinned, prefs.excluded, prefs.preferredInstructors].every(texts) ||
    !blocks(prefs.blocked)
  )
    return undefined
  const defaults = initial(term, false).prefs
  const known = Object.entries(prefs).filter(
    ([key, v]) => typeof v === typeof defaults[key as keyof Preferences],
  )
  return {
    codes,
    optional: codes.filter((code) => optional.includes(code)),
    colors: colored(codes, colors ?? {}),
    option: option!,
    example: example === true,
    prefs: { ...defaults, ...Object.fromEntries(known) },
  }
}

/**
 * The term that the website opens: the one chosen last, else the latest that the student has a plan
 * for, else the latest. A term added to the service then does not hide a plan for the one before.
 */
export function websiteTerm(terms: Term[], read: (key: string) => unknown) {
  const chosen = read(choiceKey) as { term?: unknown } | undefined
  const planned = (term: Term) => {
    const plan = parseWorkspace(term, read(storageKey(term)))
    return !!plan?.codes.length && !plan.example
  }
  return terms.find(({ id }) => id === chosen?.term) ?? terms.find(planned) ?? terms[0]
}

export function toggle(list: string[], value: string) {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value]
}

export function toggleCourse(ws: Workspace, c: Course): Workspace {
  const removing = ws.codes.includes(c.code)
  const ids = new Set(c.sections.map((s) => s.classNumber))
  const prefs = removing
    ? {
        ...ws.prefs,
        pinned: ws.prefs.pinned.filter((x) => !ids.has(x)),
        excluded: ws.prefs.excluded.filter((x) => !ids.has(x)),
      }
    : ws.prefs
  const codes = toggle(ws.codes, c.code)
  return {
    ...ws,
    codes,
    optional: ws.optional.filter((code) => code !== c.code),
    colors: colored(codes, ws.colors),
    option: 0,
    prefs,
    example: false,
  }
}

/**
 * A course that was removed, or that started the student's own schedule in place of the example, with
 * the workspaces just before and after.
 */
export type Step = { code: string; before: Workspace; after: Workspace }

/** Whether a step replaced the example rather than removed a course. */
export const startedOwn = ({ code, before }: Step) => !before.codes.includes(code)

/**
 * Adds a removed course again with its place in the list, its optional mark, the pins and exclusions
 * the removal cleared, and its color unless another course has that now. Nothing else changed since the
 * removal restores the earlier workspace whole. A course added again since, or a full list, leaves the
 * workspace as it is.
 */
export function undoRemoval(ws: Workspace, { code, before, after }: Step): Workspace {
  if (ws === after) return before
  if (ws.codes.includes(code) || ws.codes.length >= courseLimit) return ws
  const codes = [...ws.codes]
  codes.splice(before.codes.indexOf(code), 0, code)
  const restored = (key: 'pinned' | 'excluded') => [
    ...ws.prefs[key],
    ...before.prefs[key].filter((id) => !after.prefs[key].includes(id) && !ws.prefs[key].includes(id)),
  ]
  return {
    ...ws,
    codes,
    optional: codes.filter(
      (c) => ws.optional.includes(c) || (c === code && before.optional.includes(code)),
    ),
    colors: colored(codes, { ...ws.colors, [code]: before.colors[code] }),
    prefs: { ...ws.prefs, pinned: restored('pinned'), excluded: restored('excluded') },
    option: 0,
    example: false,
  }
}

/** Marks a course optional, so schedules may leave it out, or required again. */
export function toggleOptional(ws: Workspace, code: string): Workspace {
  if (!ws.codes.includes(code)) return ws
  return { ...ws, optional: toggle(ws.optional, code), option: 0, example: false }
}

export function changeSection(
  ws: Workspace,
  course: Course,
  id: string,
  action: 'pinned' | 'excluded',
): Workspace {
  const prefs = { ...ws.prefs }
  const other = action === 'pinned' ? 'excluded' : 'pinned'
  prefs[other] = prefs[other].filter((x) => x !== id)
  if (action === 'pinned' && !prefs.pinned.includes(id)) {
    const local = new Set(course.sections.map((s) => s.classNumber))
    prefs.pinned = prefs.pinned.filter(
      (n) => !local.has(n) || course.options.some((o) => o.includes(id) && o.includes(n)),
    )
  }
  prefs[action] = toggle(prefs[action], id)
  const added = ws.codes.includes(course.code)
  // Pinning a section adds its course. Exclusions only apply to added courses, because the
  // scheduler rejects constraints on sections outside the request.
  if (!added && action === 'excluded') return ws
  const codes = added ? ws.codes : [...ws.codes, course.code]
  return {
    ...ws,
    codes,
    colors: colored(codes, ws.colors),
    prefs,
    option: added ? ws.option : 0,
    example: false,
  }
}

/**
 * These instructor ids with the others that a course has for the same people. Each saved section gives
 * its instructors ids of its own, and a person is preferred in all of them.
 */
function inEverySection(ids: string[], listed: Course[]) {
  const others = listed.flatMap(({ sections }) => {
    const taught = sections.flatMap((s) => s.instructors)
    const names = new Set(taught.filter((i) => ids.includes(i.id)).map((i) => i.name))
    return taught.filter((i) => [...names].some((name) => sameName(name, i.name)))
  })
  return [...new Set([...ids, ...others.map((i) => i.id)])]
}

/**
 * Drops courses whose saved listings are gone, with their pins and exclusions, and instructors that
 * no listing names. A preferred instructor is preferred in every section that a course has of them,
 * such as one saved later. Returns the same workspace when nothing changed. The listings of the courses
 * in `unread` are saved but cannot be read, so a plan with one of these courses also keeps the
 * sections and instructors that no other listing has, as they may be in that one.
 */
export function keepListed(ws: Workspace, listed: Course[], unread: string[] = []): Workspace {
  const codes = ws.codes.filter((code) => unread.includes(code) || listed.some((c) => c.code === code))
  const held = codes.some((code) => unread.includes(code))
  const sections = listed.flatMap((c) => c.sections.map((section) => ({ code: c.code, ...section })))
  const numbers = new Set(sections.filter((s) => codes.includes(s.code)).map((s) => s.classNumber))
  const instructors = new Set(sections.flatMap((s) => s.instructors.map((i) => i.id)))
  const prefs = {
    ...ws.prefs,
    preferredInstructors: inEverySection(
      ws.prefs.preferredInstructors.filter((id) => held || instructors.has(id)),
      listed,
    ),
    pinned: ws.prefs.pinned.filter((id) => held || numbers.has(id)),
    excluded: ws.prefs.excluded.filter((id) => held || numbers.has(id)),
  }
  const optional = ws.optional.filter((code) => codes.includes(code))
  const next = { ...ws, codes, optional, colors: colored(codes, ws.colors), prefs }
  if (JSON.stringify(next) === JSON.stringify(ws)) return ws
  return { ...next, option: codes.length === ws.codes.length ? ws.option : 0 }
}

/** The place of the schedule with the same classes as this one, or of the first without such a one. */
export function placeOf({ classes }: Pick<Plan, 'classes'>, plans: Pick<Plan, 'classes'>[]) {
  const text = (chosen: Plan['classes']) =>
    JSON.stringify(
      Object.keys(chosen)
        .sort()
        .map((code) => [code, chosen[code].toSorted()]),
    )
  return Math.max(
    0,
    plans.findIndex((plan) => text(plan.classes) === text(classes)),
  )
}

/** Adds courses to the plan in the given order, up to the ten a schedule may hold. */
export function addCourses(ws: Workspace, added: string[]): Workspace {
  const codes = [...new Set([...ws.codes, ...added])].slice(0, courseLimit)
  if (codes.length === ws.codes.length) return ws
  return { ...ws, codes, colors: colored(codes, ws.colors), option: 0, example: false }
}

/** `missing` are the courses and `stale` the pinned or excluded class numbers that were dropped. */
export type Reconciled = { ws: Workspace; missing: string[]; stale: string[] }

/**
 * Drops courses the term no longer offers and pins or exclusions for class numbers
 * that no longer exist, so one catalog change cannot block every schedule.
 */
export function reconcile(ws: Workspace, offered: Course[]): Reconciled {
  const present = new Set(offered.map((c) => c.code))
  const missing = ws.codes.filter((code) => !present.has(code))
  const ids = new Set(
    offered
      .filter((c) => ws.codes.includes(c.code))
      .flatMap((c) => c.sections.map((s) => s.classNumber)),
  )
  const pinned = ws.prefs.pinned.filter((id) => ids.has(id))
  const excluded = ws.prefs.excluded.filter((id) => ids.has(id))
  const stale = [...ws.prefs.pinned, ...ws.prefs.excluded].filter((id) => !ids.has(id))
  if (!missing.length && !stale.length) return { ws, missing, stale }
  const codes = ws.codes.filter((code) => present.has(code))
  return {
    ws: {
      ...ws,
      codes,
      colors: colored(codes, ws.colors),
      optional: ws.optional.filter((code) => present.has(code)),
      prefs: { ...ws.prefs, pinned, excluded },
      option: 0,
    },
    missing,
    stale,
  }
}
