import { initial, keepListed, parseWorkspace, storageKey, toggleCourse } from '../../frontend/src/state'
import type { Workspace } from '../../frontend/src/state'
import { openExtensionStore } from '../../frontend/src/storage'
import type { Course, Term } from '../../shared/model'
import { listings, unreadable } from '../../shared/public'

/** A plan without this course, the sections chosen for it and its instructors. */
function without(plan: Workspace, course: Course): Workspace {
  const own = new Set(course.sections.flatMap((s) => s.instructors.map((i) => i.id)))
  const preferredInstructors = plan.prefs.preferredInstructors.filter((id) => !own.has(id))
  const next = { ...plan, prefs: { ...plan.prefs, preferredInstructors } }
  return plan.codes.includes(course.code) ? toggleCourse(next, course) : next
}

async function remove(key: string) {
  const match = /^listing:(public-[^:]+):/.exec(key)
  // A key of another form names no term whose plan could hold the course.
  if (!match) return chrome.storage.local.remove(key)
  const [prefix, id] = match
  const all = await chrome.storage.local.get<Record<string, unknown>>(null)
  const { [key]: removed, ...rest } = all
  const others = Object.fromEntries(Object.entries(rest).filter(([name]) => name.startsWith(prefix)))
  const term: Term = { id, kind: 'public', label: '', starts: '', ends: '', collected: '', source: '' }
  const planKey = storageKey(term)
  const store = await openExtensionStore()
  const plan = parseWorkspace(term, store.read(planKey))
  if (!Object.keys(others).length) {
    // An open planner tab holds its plans in memory. An empty one takes the place of the plan there,
    // so that a course saved later for this term starts a new plan.
    if (plan) await store.write(planKey, initial(term))
    return chrome.storage.local.remove([key, planKey])
  }
  if (plan) {
    const [listing] = listings({ [key]: removed })
    const next = keepListed(
      listing ? without(plan, listing.course) : plan,
      listings(others).map((other) => other.course),
      unreadable(others).map((other) => other.key.slice(prefix.length)),
    )
    // The listing goes last, so that a failure leaves it in the popup to be removed again.
    if (JSON.stringify(next) !== JSON.stringify(plan) && !(await store.write(planKey, next)))
      throw new Error('The plan was not saved')
  }
  await chrome.storage.local.remove(key)
}

/**
 * Removes a saved listing and drops its course from the plan of its term, with the sections and
 * instructors chosen for it. The plan goes with the term's last listing. Listings that cannot be read
 * count, and the plan keeps their courses. Planner tabs follow. One removal runs at a time, because
 * each starts from the plan that the one before it left.
 */
export const removeListing = (key: string) => navigator.locks.request('removal', () => remove(key))
