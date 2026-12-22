import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../shared/api'
import { equal } from '../../shared/equal'
import { preview } from '../../shared/public'
import type { Course, Preferences, Results, Term } from '../../shared/model'
import { listed } from './grades'
import type { Listings } from './listings'
import { byAverage } from './ranking'
import { useRecords } from './records'
import { addCourses, initial, keepListed, parseWorkspace, placeOf, reconcile, storageKey } from './state'
import type { Reconciled, Workspace } from './state'
import type { Store } from './storage'
import { useResource } from './ui'

/**
 * The stored workspace, or a new one. An example that the student has not changed gives way to the
 * term's present one, with the preferences set since. For a term with saved listings it keeps only
 * courses and sections still listed. There an `add` parameter in the address adds that listed course,
 * or all of them to an empty plan.
 */
function startingWorkspace(term: Term, store: Store, local?: Listings): Workspace {
  const kept = parseWorkspace(term, store.read(storageKey(term)))
  const fresh = initial(term)
  const { codes, prefs } = fresh
  const outdated = kept?.example && !equal([kept.codes, kept.prefs.pinned], [codes, prefs.pinned])
  const prior = !kept
    ? fresh
    : outdated
      ? { ...fresh, prefs: { ...kept.prefs, pinned: prefs.pinned } }
      : kept
  if (!local) return prior
  const add = new URLSearchParams(location.search).get('add')
  const plan = keepListed(prior, local.courses, local.unread)
  if (!add || !local.courses.some((c) => c.code === add)) return plan
  return addCourses(plan, plan.codes.length ? [add] : [add, ...local.courses.map((c) => c.code)])
}

/** Says which courses and chosen classes a term no longer lists. */
export function droppedText({ missing, stale }: Pick<Reconciled, 'missing' | 'stale'>, term: Term) {
  const courses =
    missing.length > 0 &&
    `Removed ${listed(missing)} because ${term.label} no longer lists ${missing.length > 1 ? 'them' : 'it'}.`
  const [classes, choices] =
    stale.length > 1
      ? [`Classes ${listed(stale)} are`, 'your choices for them were']
      : [`Class ${stale[0]} is`, 'your choice for it was']
  const chosen =
    stale.length > 0 && `${classes} no longer listed for ${term.label}, so ${choices} removed.`
  return [courses, chosen].filter(Boolean).join(' ')
}

/** Whether the pinned and excluded classes have changed and no other preference. */
function onlyMarked(before: Preferences, { pinned, excluded, ...others }: Preferences) {
  return !equal(before, { ...others, pinned, excluded }) && equal({ ...before, ...others }, before)
}

export type Schedules = Results & {
  /** How many schedules the search ranked. More can fit, as it skips those that rank lower for sure. */
  completed?: number
  courses: Course[]
  /** The preferences they were made with. */
  prefs: Preferences
  colors: Workspace['colors']
}

/**
 * The planner's workspace for one term: read from and saved to this browser, kept in step with
 * other planner tabs, with the saved courses and the schedules generated for them. Saved courses
 * the term no longer lists are dropped with a notice. `codes` and `optional` leave out a course whose
 * saved listing cannot be read, which stays in `ws` until it can be. Schedules that rank alike are in
 * the order of their instructor averages, from `average`, once the grades have loaded.
 */
export function usePlannerWorkspace(term: Term, store: Store, local?: Listings) {
  const [ws, setWs] = useState<Workspace>(() => startingWorkspace(term, store, local))
  const [persisted, setPersisted] = useState(true)
  const [notice, setNotice] = useState('')
  // A change can start from a listing that was saved again or removed since, as an undo does.
  const update = (next: Workspace) => setWs(local ? keepListed(next, local.courses, local.unread) : next)
  const { codes, prefs } = local ? keepListed(ws, local.courses) : ws
  const optional = codes.filter((code) => ws.optional.includes(code))
  // A listing keeps its code while its options and classes change, so its content is in the key.
  const contents = codes.map((code) => local?.contents[code])
  const key = JSON.stringify([term.id, codes, contents])
  const selectedLocal = codes.flatMap((code) => local?.courses.filter((c) => c.code === code) ?? [])
  const saved = useResource(key, (signal) =>
    local
      ? Promise.resolve(selectedLocal)
      : codes.length
        ? api.batch(term.id, codes, signal)
        : Promise.resolve([]),
  )
  const loaded = local ? selectedLocal : (saved.data ?? saved.previous ?? [])
  const courses = codes.flatMap((code) => loaded.filter((c) => c.code === code))
  // Solve only once the saved courses are known to exist with their pinned sections.
  const consistent = !!local || (!!saved.data && reconcile(ws, saved.data).ws === ws)
  // A previous schedule must use the same course sections, busy times and colors it was solved with.
  const result = useResource<Schedules>(
    JSON.stringify([key, optional, prefs]),
    async (signal) => {
      const schedules: Results & Pick<Schedules, 'completed'> = !codes.length
        ? { plans: [], reasons: [], truncated: false }
        : local
          ? await preview(selectedLocal, prefs, signal, optional)
          : await api.solve(term.id, codes, optional, prefs, signal)
      return { ...schedules, courses: local ? selectedLocal : courses, prefs, colors: ws.colors }
    },
    80,
    consistent || !codes.length,
  )
  // The grades of all courses are asked for at once, so that most are there before the schedules.
  useRecords(courses)
  const answer = result.data ?? result.previous
  const { average, loading: waiting } = useRecords(answer?.courses ?? courses)
  const schedules = useMemo(
    () => answer && (waiting ? answer : { ...answer, plans: byAverage(answer, average) }),
    [answer, waiting, average],
  )
  const reconcileSaved = useEffectEvent((offered: Course[]) => {
    const next = reconcile(ws, offered)
    if (next.ws === ws) return
    update(next.ws)
    setNotice(droppedText(next, term))
  })
  useEffect(() => {
    if (!local && saved.data) reconcileSaved(saved.data)
  }, [local, saved.data])
  const dropUnlisted = useEffectEvent(() => update(ws))
  useEffect(() => {
    if (local) dropUnlisted()
  }, [local])
  // Options saved or removed on another page rank the schedules anew, and grades that arrive later can
  // change the order of those that rank alike. The one chosen stays on screen while it is still among
  // them. The first one stays only when classes were pinned or excluded, as the best one belongs there.
  // `option` is the one shown when the answer came. It counts the schedules as the grades order them, as
  // on the last visit, so it stays until the student moves on. It is undefined once a schedule was kept,
  // which then also stays when grades arrive.
  const ranked = useRef<{ answer: Schedules; schedules: Schedules; option?: number }>(undefined)
  const follow = useEffectEvent((answer: Schedules, schedules: Schedules) => {
    const before = ranked.current
    const arrived = before?.answer !== answer
    ranked.current = { answer, schedules, option: arrived ? ws.option : before.option }
    const chosen = before?.schedules.plans[ws.option]
    if (!chosen) return
    if (arrived) {
      const codes = (s: Schedules) => s.courses.map((c) => c.code)
      if (!equal(codes(before.answer), codes(answer))) return
      if (!ws.option && !onlyMarked(before.answer.prefs, answer.prefs)) return
    } else if (before.option !== undefined && (!ws.option || ws.option === before.option)) return
    const place = placeOf(chosen, schedules.plans)
    if (arrived) ranked.current.option = place < 0 ? 0 : undefined
    const option = Math.max(0, place)
    if (option !== ws.option) update({ ...ws, option })
  })
  useLayoutEffect(() => {
    if (result.data && schedules) follow(result.data, schedules)
  }, [result.data, schedules])
  // Keep planner tabs for the same term in step instead of letting the last write win. `stored` is
  // the workspace last written here or in another tab, which is not written back over what that tab
  // may do next. An undo can bring back an earlier one, which is written again.
  const stored = useRef<Workspace>(undefined)
  const adopt = useEffectEvent((key: string, value: unknown) => {
    const next = key === storageKey(term) && parseWorkspace(term, value)
    // Chrome gives a plan back with its fields in another order.
    if (!next || equal(next, ws)) return
    stored.current = next
    // The option of the other tab counts its own schedules. They are the ones ranked here only when
    // nothing else is different.
    ranked.current =
      ranked.current && equal({ ...next, option: ws.option }, ws)
        ? { ...ranked.current, option: next.option }
        : undefined
    setWs(next)
  })
  useEffect(() => store.subscribe((key, value) => adopt(key, value)), [store])
  useEffect(() => {
    if (ws === stored.current) return
    stored.current = ws
    void store.write(storageKey(term), ws).then(setPersisted)
  }, [term, store, ws])
  useEffect(() => {
    if (local && location.search) history.replaceState(null, '', location.pathname)
  }, [local])
  return {
    ...{ ws, update, persisted, notice, setNotice, codes, optional, saved, courses, average },
    result: {
      ...result,
      data: result.data && schedules,
      previous: result.previous && schedules,
    },
  }
}
