import { api, ServiceError } from '../../shared/api'
import { gradeDetails } from './messages'
import type { Reply } from './messages'

/** Why a course's grades could not be shown, in the words the panel uses. */
export const problems = {
  offline: 'You are offline. Reconnect, then try again.',
  busy: 'The grades service is busy. Try again in a minute.',
  unavailable: 'Grades are unavailable right now. Try again in a few minutes.',
  update: 'Update UNT Registration Plus to see grades: restart Chrome, then reload this page.',
}

function problem(error: unknown) {
  if (!(error instanceof ServiceError)) return navigator.onLine ? 'unavailable' : 'offline'
  if (error.status === 429) return 'busy'
  // The service answers this request for every supported version, so a refusal or an answer without
  // the expected fields means that this one is too old.
  return error.status >= 500 ? 'unavailable' : 'update'
}

/**
 * A proxy answers for the service while it restarts. The extension may not read such an answer, so
 * the request fails like one that reached nothing, and is sent once more a second later.
 */
async function grades(code: string) {
  try {
    return await api.grades(code)
  } catch (error) {
    if (!(error instanceof TypeError) || !navigator.onLine) throw error
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return api.grades(code)
  }
}

/** A course's grades from the service, or the reason why it gave none. */
export async function lookUp(code: string): Promise<Reply> {
  try {
    return { ok: true, grades: gradeDetails(await grades(code)) }
  } catch (error) {
    return { ok: false, error: problems[problem(error)] }
  }
}
