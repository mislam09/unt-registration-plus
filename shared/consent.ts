/**
 * The key in `chrome.storage.local` for the student's answer to the data notice. Until they agree, the
 * extension reads no myUNT page and calls no API. The website reads no other page and has no notice.
 *
 * The worker limits this storage to the extension's own pages, so the functions below work in the
 * worker, the popup and the planner. The content script has to ask the worker.
 */
export const noticeKey = 'data-notice'

/** Raise this whenever `notice` describes something new, so that every student is asked again. */
export const noticeVersion = 1

/** What the extension reads, keeps and sends. Change it with the code it describes. */
export const notice = {
  title: 'Before you start',
  intro: 'UNT Registration Plus stays off until you agree to how it uses class information.',
  points: [
    {
      heading: 'What it reads',
      text:
        'On the course results and class options pages of myUNT class search, signed in or not, it ' +
        'reads the class details shown: term, course, description, credits, requirements, class and ' +
        'section numbers, times, dates, rooms, teaching mode, instructors, seats and status. Where ' +
        'myUNT adds your enrollment to the status of a class, it leaves your enrollment out. It does ' +
        'not read your name, ID, password, cart or grades, or anything you type.',
    },
    {
      heading: 'What it saves in this browser',
      text:
        'It stores the options you save, your plans and preferences, and your answer to this notice. ' +
        'It compares class options with your saved courses here, without sending anything. ' +
        'Remove a saved course in the popup, or remove the extension to delete everything.',
    },
    {
      heading: 'What it sends',
      text:
        'Viewing search results, or grades in them, sends the listed course codes to this project’s ' +
        'server. Opening a course’s class options sends its course code, and the names of the listed ' +
        'instructors who have no recent grades of their own in that course. The planner sends the ' +
        'same for its courses, and asks the server for its terms and any service message. In a term ' +
        'from the server’s own catalog, the planner also sends your searches, the courses, classes ' +
        'and instructors you choose, which courses you marked optional, and your schedule ' +
        'preferences. A link to an instructor’s reviews searches Rate My Professors for that name ' +
        'when you select it.',
    },
    {
      heading: 'What a schedule sends',
      text:
        'Building a schedule from saved options sends their meeting times and relative dates, which ' +
        'sections go together, are open or have an instructor you prefer, which courses you marked ' +
        'optional, numbers in place of campuses, and your schedule preferences. It sends no course ' +
        'codes, class numbers or instructor names.',
    },
    {
      heading: 'What the server keeps',
      text:
        'It holds your network address in memory to limit request rates, until newer addresses ' +
        'replace it or the server restarts. It writes neither the address nor your requests to a log ' +
        'or database. There are no accounts, ads or analytics.',
    },
  ],
  agree: 'Agree and turn on',
  decline: 'Not now',
}

const agreed = (stored: unknown) =>
  !!stored && typeof stored === 'object' && 'version' in stored && stored.version === noticeVersion

/** Whether the student agreed to this version of the notice. Unreadable storage counts as no. */
export async function readConsent() {
  try {
    return agreed((await chrome.storage.local.get(noticeKey))[noticeKey])
  } catch {
    return false
  }
}

/** Records the agreement. It rejects when storage refuses it, and the extension stays off. */
export async function acceptNotice() {
  await chrome.storage.local.set({ [noticeKey]: { version: noticeVersion } })
}

/** Reports each later change, from any page of the extension. Returns a function that stops it. */
export function subscribeConsent(listener: (agreed: boolean) => void) {
  const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
    if (noticeKey in changes) listener(agreed(changes[noticeKey].newValue))
  }
  chrome.storage.local.onChanged.addListener(changed)
  return () => chrome.storage.local.onChanged.removeListener(changed)
}
