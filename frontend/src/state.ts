import type { Course, Preferences, Term } from '../../shared/model'

export type Workspace = {
  codes: string[]
  /** Saved courses that schedules may leave out. */
  optional: string[]
  prefs: Preferences
  option: number
  sample: boolean
}

export function initial(term: Term, example = true): Workspace {
  const sample = example && term.kind === 'synthetic' && term.id === 'demo-2027'
  return {
    codes: sample ? ['CSCE 1030', 'MATH 1710', 'ENGL 1310', 'HIST 2610'] : [],
    optional: [],
    sample,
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
      pinned: sample ? ['11002', '13002'] : [],
      excluded: [],
      blocked: [],
    },
  }
}

export const storageKey = (term: Term) => 'planner:v1:' + term.id

export function readWorkspace(term: Term): Workspace {
  try {
    return parseWorkspace(term, localStorage.getItem(storageKey(term))) ?? initial(term)
  } catch {
    /* Storage may be disabled in a private session. */
    return initial(term)
  }
}

/**
 * Validates a stored workspace. Returns undefined for missing or malformed data. Workspaces saved
 * before courses could be optional have no `optional` list.
 */
export function parseWorkspace(term: Term, stored: string | null): Workspace | undefined {
  try {
    const value = JSON.parse(stored || 'null')
    const optional: unknown = value?.optional ?? []
    if (
      value &&
      Array.isArray(value.codes) &&
      value.codes.length <= 10 &&
      value.codes.every((c: unknown) => typeof c === 'string') &&
      Array.isArray(optional) &&
      optional.every((c: unknown) => typeof c === 'string') &&
      Number.isInteger(value.option) &&
      value.option >= 0 &&
      value.prefs &&
      ['pinned', 'excluded', 'blocked', 'preferredInstructors'].every((k) =>
        Array.isArray(value.prefs[k]),
      )
    ) {
      return {
        ...initial(term, false),
        ...value,
        optional: value.codes.filter((code: string) => optional.includes(code)),
        prefs: { ...initial(term, false).prefs, ...value.prefs },
      }
    }
  } catch {
    /* Malformed JSON */
  }
  return undefined
}

export function saveWorkspace(term: Term, ws: Workspace) {
  try {
    localStorage.setItem(storageKey(term), JSON.stringify(ws))
    localStorage.setItem('planner:term', term.id)
    return true
  } catch {
    return false
  }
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
  return {
    ...ws,
    codes: toggle(ws.codes, c.code),
    optional: ws.optional.filter((code) => code !== c.code),
    option: 0,
    prefs,
    sample: false,
  }
}

/** A saved course that was removed, with the workspaces just before and after. */
export type Removal = { code: string; before: Workspace; after: Workspace }

/**
 * Saves a removed course again with its place in the list, its optional mark and the pins and
 * exclusions the removal cleared. Nothing else changed since the removal restores the earlier
 * workspace whole. A course saved again since, or a full list, leaves the workspace as it is.
 */
export function undoRemoval(ws: Workspace, { code, before, after }: Removal): Workspace {
  if (ws === after) return before
  if (ws.codes.includes(code) || ws.codes.length >= 10) return ws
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
    prefs: { ...ws.prefs, pinned: restored('pinned'), excluded: restored('excluded') },
    option: 0,
    sample: false,
  }
}

/** Marks a saved course optional, so schedules may leave it out, or required again. */
export function toggleOptional(ws: Workspace, code: string): Workspace {
  if (!ws.codes.includes(code)) return ws
  return { ...ws, optional: toggle(ws.optional, code), option: 0, sample: false }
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
  const saved = ws.codes.includes(course.code)
  // Pinning a section saves its course. Exclusions only apply to saved courses, because the
  // scheduler rejects constraints on sections outside the request.
  if (!saved && action === 'excluded') return ws
  return {
    ...ws,
    codes: saved ? ws.codes : [...ws.codes, course.code],
    prefs,
    option: 0,
    sample: false,
  }
}

export type Reconciled = { ws: Workspace; missing: string[]; stale: number }

/**
 * Drops saved courses the term no longer offers and pins or exclusions for class numbers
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
  const stale = ws.prefs.pinned.length - pinned.length + ws.prefs.excluded.length - excluded.length
  if (!missing.length && !stale) return { ws, missing, stale }
  return {
    ws: {
      ...ws,
      codes: ws.codes.filter((code) => present.has(code)),
      optional: ws.optional.filter((code) => present.has(code)),
      prefs: { ...ws.prefs, pinned, excluded },
      option: 0,
    },
    missing,
    stale,
  }
}
