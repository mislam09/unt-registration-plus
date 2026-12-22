# Privacy and data flow

The [privacy policy](https://d5xzg1k689gdh.cloudfront.net/privacy) is a page of the project's
website, and the extension links to it.
This page gives developers the technical detail behind it: what each part reads, stores and sends,
and which code and tests hold it to that. A change to any of these also changes the policy and the
notice in `shared/consent.ts`.

There are no accounts, cookies, ads or analytics, and pages load no third-party scripts or fonts.

## Agreement first

After installation the extension shows a notice of what it reads, keeps and sends. The answer is
stored in `chrome.storage.local` under `data-notice`, with the version of the notice it was given
to. Until the student agrees to the current version, the content script reads nothing and adds
nothing to the page, and the extension calls no API.

## What the extension reads

The content script runs in the top frame of two class search pages on `my.unt.edu`. It selects
them by address and then by the course list or class options grid they show, so it reads the same
fields whether or not the student has signed in:

- on search results, the course code and title of each result;
- on class options, the term, course code and title, and for each option its class and section
  numbers, times, dates, rooms, instructors, seats and status;
- the course description, units, instruction mode, exact meeting dates and requirements, once the
  student opens them.

Signed in, myUNT can add the student's own part to a class's status, as in "Open / Enrolled". The
parser keeps the first part and drops the other, so it is never stored, sent or shown.

It does not read form fields, the student's name or ID, carts or academic records.
[Reading a page](extension.md#reading-a-page) describes the parser.

## What stays in the browser

| Data                  | Kept in                                                                       | Removed by                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Saved listings        | `chrome.storage.local`                                                        | **Remove** in the popup, **Saved** and **Remove all** on the class options page, or removing the extension |
| Answer to the notice  | `chrome.storage.local`                                                        | Removing the extension                                                                                     |
| Plans and preferences | The extension's own storage, or `localStorage` for the planner on the website | Removing the extension, or clearing the website's data                                                     |

**Remove** in the popup deletes the listing and takes the course out of the term's plan, with its
pinned and excluded class numbers and its preferred instructors. On the class options page, **Saved**
removes one option and **Remove all** the whole listing. Removing the last option does the same as
**Remove**, and so does **Remove them** in the planner for listings that cannot be read.

The plan goes with the term's last listing. A listing that cannot be read counts as one, and the plan
keeps its course. If two cannot be read, removing one leaves its class numbers in the plan until the
other can be. The code is in [`removal.ts`](../frontend/src/removal.ts).

The API marks its answers to the extension `no-store`, so a looked-up course does not stay in the
browser's cache. On the website, the browser may [keep terms and grades](api.md#caching) for a while.

The extension's worker keeps grades in memory while it runs, and writes none of them to storage. The
course titles in search results go into `chrome.storage.session`, which Chrome keeps in memory and
empties when it closes. A course that the student saves gets its title from there.

Calendar files and course lists are built in the browser and saved as downloads. The browser also
compares the options on a class page with the student's other saved courses and sends nothing about
it. It compares instructors' names with those in the grade records, and sends only the names without
recent grades in the course, as listed below.

## What is sent to the API

Requests carry no cookies (`credentials: 'omit'`).

The extension plans only the courses that the student saved from myUNT:

| When                                                                            | Request                           | Contents                                            |
| ------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------- |
| Search results are shown                                                        | `GET /grades/summary`             | The codes of the listed courses                     |
| **Grades** is selected in the results, or a course's class options are opened   | `GET /grades`                     | The course code                                     |
| Class options list instructors without recent grades of their own in the course | `GET /instructors`                | Their names                                         |
| The planner opens                                                               | `GET /meta`                       | Nothing about the student or their courses          |
| The planner shows the saved courses                                             | `GET /grades`, `GET /instructors` | The course codes, and the names of such instructors |
| Schedules are built                                                             | `POST /schedules/preview`         | Numbered groups and sections, as described below    |

The planner on the website plans with the API's own terms. A plan in one of them sends:

| When                             | Request                                                  | Contents                                                                                                                              |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| The planner opens                | `GET /terms`, `GET /meta`                                | Nothing about the visitor or their courses                                                                                            |
| Courses are searched or filtered | `GET /courses`                                           | The search text and filters                                                                                                           |
| Chosen courses are shown         | `GET /courses/batch`                                     | Their course codes                                                                                                                    |
| Grades are shown                 | `GET /grades/summary`, `GET /grades`, `GET /instructors` | Course codes, and the names of instructors without recent grades in a course                                                          |
| Schedules are built              | `POST /schedules/generate`                               | Course codes, which courses are optional, pinned and excluded class numbers, preferred instructors and the other schedule preferences |

Recent grades are those of the newest release. An instructor whose grades in the course are all from
an older one, or from a section taught by several people, counts as one without. A name with a middle
name is sent without it as well, because the records can leave it out. Course codes and instructor
names come from the public class listing.

A preview request replaces each course with an unnamed group and each section with a number that
exists only in that request. A section carries its meeting days and times, whether it is open,
whether it has a preferred instructor, and a number in place of each campus. Dates become day
counts from the Monday on or before the earliest meeting; if a count would pass 400, no counts are
sent and every meeting counts as meeting all term.

The request also says which sections go together and which groups are optional. It carries the
schedule preferences: the preferred hours, blocked times, travel time between campuses, whether
closed sections may be used and the ranking choices. Pinned and excluded sections are listed by
their numbers in the request.

The request holds no course codes, titles, class or section numbers, instructor names, rooms, campus
names, calendar dates or terms. The browser maps the answer back to its own records. Two tests in
[shared/public.test.ts](../shared/public.test.ts) check this:
`sends only ordinal references, meeting constraints and preferences` and
`sends meeting dates only as day offsets from the Monday on or before the earliest one`. The tests in
[shared/consent.test.ts](../shared/consent.test.ts) compare every field of such a request with the
data notice, and those in [shared/website.test.ts](../shared/website.test.ts) every field that the
website's planner sends with the privacy policy.

Links to other sites open only when selected. An instructor link searches Rate My Professors for
the name and "University of North Texas". Links use `rel="noreferrer"`, so the other site does not
receive the planner's address.

## What the server keeps

The API stores nothing from requests. In production its database role can only read. For
[rate limits](design.md#sharing-the-server) it keeps the client addresses seen most recently, up
to 4,096 by default, in memory until newer ones replace them or the server restarts.

Once a minute the API logs how many requests each route answered, by status class, and how many
took a second or longer. Its log holds no client addresses, course codes, query strings or request
bodies. Error answers do not repeat a query string or body. A schedule request that pins a class
number its courses do not list gets an error naming that number, so that the planner can say which
pin to remove. [HttpContractTest](../backend/src/test/java/dev/untplanner/HttpContractTest.java)
checks the log and the answers to rejected requests, and
[RequestLogTest](../backend/src/test/java/dev/untplanner/RequestLogTest.java) the counts.
[Deployment](deployment.md) covers the proxy and the servers in front of the API.
