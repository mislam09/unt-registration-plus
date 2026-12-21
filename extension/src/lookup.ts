import { api, offlineMessage, ServiceError } from '../../shared/api'
import { gradeDetails } from './messages'
import type { Reply } from './messages'

/** Why a course's grades could not be shown, in the words the panel uses. */
export const problems = {
  offline: offlineMessage,
  busy: 'The grades service is busy. Try again in a minute.',
  unavailable: 'Grades are unavailable right now. Try again in a few minutes.',
  update: 'Update UNT Registration Plus to see grades.',
}

function problem(error: unknown) {
  if (!(error instanceof ServiceError)) return navigator.onLine ? 'unavailable' : 'offline'
  if (error.status === 429) return 'busy'
  // The service answers this request for every supported version, so a refusal or an answer without
  // the expected fields means that this one is too old.
  return error.status >= 500 ? 'unavailable' : 'update'
}

/** A course's grades from the service, or the reason why it gave none. */
export async function lookUp(code: string): Promise<Reply> {
  try {
    return { ok: true, grades: gradeDetails(await api.grades(code)) }
  } catch (error) {
    const reason = problem(error)
    return { ok: false, error: problems[reason], ...(reason === 'update' && { update: true }) }
  }
}
