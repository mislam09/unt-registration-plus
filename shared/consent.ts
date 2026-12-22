/**
 * The key in `chrome.storage.local` for the student's answer to the data notice. Until they agree, the
 * extension reads no myUNT page and calls no API. The website reads no other page and has no notice.
 *
 * The worker limits this storage to the extension's own pages, so the functions below work in the
 * worker, the popup and the planner. The content script has to ask the worker.
 */
export const noticeKey = 'data-notice'

/** Raise this whenever `notice` describes something new, so that every student is asked again. */
export const noticeVersion = 2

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
        'section numbers, times, dates, rooms, instruction mode, instructors, seats and status. If ' +
        'myUNT shows that you are enrolled in a class, it leaves that out. It does not read your ' +
        'name, ID, password, cart or grades, or anything you type.',
    },
    {
      heading: 'What it saves in this browser',
      text:
        'It stores the options you save, your plans and preferences, and your answer to the data ' +
        'notice. It keeps the course titles from your search results in memory until Chrome closes. ' +
        'It compares class options with your saved courses on your device, without sending anything. ' +
        'Remove a saved course in the popup, or remove the extension to delete everything.',
    },
    {
      heading: 'What it sends',
      text:
        'To show grades, it sends the course codes in your search results, the code of a course you ' +
        'open and those of your saved courses to our server. With a course you open or save, it also ' +
        'sends the names of its instructors who have no recent grades of their own in it. The ' +
        'planner also asks the server for any service message. A link to an instructor’s reviews ' +
        'searches Rate My Professors for that name when you select it.',
    },
    {
      heading: 'What a schedule sends',
      text:
        'To build a schedule, it sends when your saved classes meet, which sections go together, are ' +
        'open or have an instructor you prefer, which courses are optional, and your schedule ' +
        'preferences. Dates become day counts, and campuses become numbers. It sends no course ' +
        'codes, class numbers or instructor names.',
    },
    {
      heading: 'What the server keeps',
      text:
        'It keeps your IP address in memory to limit very frequent requests, until newer addresses ' +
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
