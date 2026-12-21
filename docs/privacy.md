# Privacy

UNT Registration Plus has no accounts and no sign-in. Plans stay in the student's browser,
and the service answers catalog, grade and schedule requests without storing them. This page
describes the code in this repository. Whoever runs a server or proxy in front of it
controls that infrastructure's own logs.

## Browser planner

The planner keeps each plan in the `localStorage` of the origin that serves it. The
development server, the packaged app and the planner inside the extension are separate
origins, so each keeps its own plans. Clearing the site's data in the browser removes them.

- `planner:v1:TERM` holds the plan for one term: up to ten saved course codes, which of
  them are marked optional, the selected schedule option, whether the demo example is
  still untouched, and the preferences. These are the preferred earliest and latest times,
  travel minutes, the open-seats, gaps, fewer-days, campus-change and long-day settings,
  blocked times, pinned and excluded class numbers and preferred instructor IDs.
- `planner:term` holds the ID of the term opened last.

`TERM` is the API's term ID, such as `demo-2027`, or `public-YEAR-SEASON`, such as
`public-2027-Spring`, for listings saved from myUNT.

For terms that are not synthetic, including saved listings, opening a course's details
requests its grade history by course code. The browser compares the section instructors'
names with the grade labels to offer grades recorded under the same name, and sends and
stores nothing about the comparison. For the synthetic demo, the request is sent only when
the student opens the **Grade history** tab.

Calendar files and registration lists are built in the browser and saved as downloads.
**Copy numbers** writes the selected class numbers to the clipboard. External links, such
as myUNT, the grade data source and an instructor search on Rate My Professors, open only
when selected. The instructor search sends the instructor's name and "University of North
Texas" to Rate My Professors, and the planner offers it only for terms that are not
synthetic. Links carry `rel="noreferrer"`, so the planner's address is not sent as the
referrer. The pages load no third-party scripts or fonts.

## Chrome extension

The extension requests the `storage` permission and host access to one API origin,
`http://127.0.0.1:8080` unless it was built with another `VITE_API_BASE`. Apart from the two
myUNT class search pages its content script runs on (below), it requests no access to other
sites, cookies or history.

### What it reads

Its content script runs only in the top frame of two class search pages under
`https://my.unt.edu/psc/ps*/EMPLOYEE/SA/c/`: course search results and class options.
These pages are public, but the script selects them by address alone, so it also runs on
them while you are signed in to myUNT. It reads the same fields listed below in either case.
It has been verified only on signed-out pages.

- **Search results**: the course code in each visible result title, to place a
  **Grade history** button beside it.
- **Class options**: the term, course code and title, and from each visible option row the
  class and section numbers, meeting days and times, rooms, meeting date ranges, instructor
  names, open seats and capacity, and class status.
- **Course Information** adds the description and units when you expand the group.
- **Class Information** adds the instruction mode and requirements from the public tabs
  you open. Only a visible same-origin class detail frame with a matching course, class
  number and section number can supply these fields.

The script reads these fields each time the page changes, to prepare the listing and show
how many options **Save options** would store. They stay in the page until the student
selects **Save options**. It does not read form fields or editable text, the student's
name or ID, carts, enrollment or academic records. It never clicks, fills or submits myUNT
controls. Nothing is stored or sent until the student selects **Save options**,
**Grade history** or **Open planner**. The buttons ignore clicks that the browser does not
mark as user input, so synthetic clicks do not trigger them. The panel, labeled
**UNT Registration Plus (independent extension)** after the installed extension, uses a closed
shadow root. The host page can still observe its size and input events during capture. See
the [extension guide](extension.md#data-handling) for the limits of this isolation.

### What it stores

**Save options** stores one listing in `chrome.storage.local` under
`listing:public-YEAR-SEASON:COURSE`. A listing holds the term, the time it was saved, the
course code and title, and the fields above for each saved option. A listing with any
other field is neither stored nor read back. The extension derives the campus from known
building codes and an online mode from the room when no class detail is available.
It assigns a local ID to each instructor within a section. A new save keeps that ID
only for an exact match on term, course, class number, section number and displayed
name. IDs, descriptions, requirements and course units stay on this device. A listing
holds at most 120 options, 150 sections and 200,000 characters of serialized JSON.
Saving the same course and term again replaces it.

Only the extension's own worker, popup and planner pages can read this storage. The
content script asks the worker whether a course is saved and receives only the save date.
**Remove** in the popup deletes a listing. Uninstalling the extension deletes its listings
and the plans of its planner.

### What it sends

All requests go to the configured API without cookies (`credentials: 'omit'`).

- **Grade history** sends the course code to `GET /api/v1/grades`.
- When the extension's planner opens, it requests the list of catalog terms and lists them
  after any saved terms. With nothing saved, it opens a catalog term, such as the
  synthetic demo.
- For a catalog term, the planner sends the same search, batch and schedule generation
  requests as the browser planner, including search text, course codes and which of them
  are optional, pinned and excluded class numbers and preferred instructor IDs (see
  [API](#api)).
- In the planner, opening a course's details requests its grade history by course code
  for terms that are not synthetic, including saved listings, as in the
  [browser planner](#browser-planner). For the synthetic demo, only the **Grade history**
  tab requests it.
- Schedules for saved listings use `POST /api/v1/schedules/preview`. Each course becomes
  an unnamed group. Each section becomes a numbered slot with its open-seat and
  preferred-instructor flags, its timing kind and its meeting days, start and end times.
  Each meeting carries a campus number that is assigned per request, with 0 for an unknown
  or unverified campus. A meeting with known dates also carries its first and last day as
  day counts from the Monday on or before the earliest meeting date in the request. If a
  count would exceed 400, the API's limit, no meeting carries day counts. Options list slot
  numbers. Each group says whether the course is marked optional. The preferences are sent
  with pins and exclusions translated to slot numbers.

A preview request contains no course codes, titles, class or section numbers, instructor
names, rooms, campus names, calendar dates, terms or seat counts. The browser maps the
results back to its own records. The tests
`sends only ordinal references, meeting constraints and preferences` and
`sends meeting dates only as day offsets from the Monday on or before the earliest one` in
[shared/public.test.ts](../shared/public.test.ts) check this. Apart from links the student
follows, such as the popup's link to myUNT class search and the planner's external links
described under [Browser planner](#browser-planner), the extension sends nothing to myUNT
or any other host.

## API

The API receives:

- term IDs, search text, filters and course codes for catalog and grade reads;
- for schedule generation over a catalog term, the term, up to ten course codes, which of
  them are optional, and the preferences, including pinned and excluded class numbers,
  preferred instructor IDs and blocked times;
- the anonymous preview requests described above;
- the connecting address and HTTP headers, like any web server.

Apart from applying schema migrations at startup, it only reads the catalog database, and it
stores nothing from requests. In the AWS layout a separate step migrates, and its database
role can only read (see [deployment](deployment.md)). For schedule requests, rate limiting
keeps the next allowed request time for the 4,096 most recently seen client addresses by
default, with IPv6 addresses grouped by /64 network and 6to4 addresses kept as the IPv4
address they are derived from. It keeps search time not yet charged, a recent search-time
load with the time it was last updated, and when search time was last charged, for as many
recently seen addresses, and, for as many recently used IPv6 /48 networks, which sixteen of
their /64 networks were charged most recently and when. It counts requests in flight or
waiting for an earlier request from the same address, and requests waiting for a solver
slot, by IPv4 /24 or IPv6 /48 network for addresses not charged. A separate limit on catalog
and grade reads and other API requests, apart from the health check and the two scheduling
endpoints, keeps another next allowed request time for the 4,096 most recently seen client
addresses by default, grouped the same way. This state lives in memory and is lost on
restart. API responses are sent with `Cache-Control: no-store`.

The API writes no access log. It does not log client addresses, query strings or request
bodies. Its log records startup, database migrations and connection pool events, a warning
that names the database error when the catalog is unavailable, a fixed warning that does
not name the method when a route does not support a request's method, and unexpected server
errors with their exception. Error responses repeat no query string or request body.
Responses to unknown paths, the web server's own 405 refusal of `TRACE` and unexpected
server errors name the request path, and a schedule request pinning a class number that its
courses do not list gets a 400 naming that number, so the student can unpin it.
[HttpContractTest](../backend/src/test/java/dev/untplanner/HttpContractTest.java) checks
the log and responses for rejected requests. In the AWS layout Caddy's access logging is
off and container logs rotate at five files of 10 MB.

## What the planner never does

- It never asks for, receives or stores myUNT credentials, cookies or session data, and it
  has no accounts of its own.
- It never enrolls, adds classes to a cart or changes a university record. Students
  register in myUNT themselves.
- It has no analytics, advertising or tracking, and it sends nothing to third parties
  except when a student follows an external link.

## Grade data

Historical grade distributions are University of North Texas records released under the
Texas Public Information Act. Fall 2017, Spring 2018 and Fall 2018 come from the copy
that the [UNT Grade Distributions](https://github.com/jeffw16/unt-grade-distributions)
project obtained through a public information request to the UNT Registrar. Spring 2023
through Fall 2025 come from UNT's response to
[a request by Grades LLC](https://foia.grades.llc/schools/unt/requests/2e79c251), which
hosts the published copy. The files hold grade counts per course section, not records of
individual students. UNT's releases leave out small sections: the Fall 2018 file and the
2023–25 workbook list no section under five students, and the 2017–18 file none under four.
The importer excludes that file's sections of four as well, so the planner shows no section
under five. Sections of five or more are shown as released, even when every student in a
section received the same grade. Someone who knows that a person took such a section can
then infer that person's grade, as they could from UNT's own release.
Instructor names are labels from the source. See [historical grade data](data.md) for the
pinned files and import rules.

Codes are shown as released, including codes outside UNT's grading list. One of them, WA,
marks a class kept on the transcript after a non-academic administrative withdrawal. UNT's
catalog says a student may request such a withdrawal for a significant, unforeseeable
medical or mental health condition or an extraordinary personal circumstance, and that the
classes stay on the transcript with a WA when the effective date of that circumstance
occurred after the census date. A WA count therefore tells a reader how many of a named
instructor's students in a course and semester had such a withdrawal, as UNT's release
does, though not which students. As with any grade, a section whose students all
received WA would tell someone who knows that a person took it that the person did too.

The planner and the grade API also say, for each course and semester, how many sections of
five or more students were left out and why, with their total enrollment as released, so
that a student knows what a distribution omits. Sections under five appear in none of these
figures. The importer checks size before any other reason, so no other count includes such a
section, and it stores no count of them. Only its report counts them, for each file. Every
figure that the planner, the extension or the API gives for a course is therefore the same
whether or not the course had sections under five in a semester, and no combination of those
figures gives the number, sizes or grades of such sections. A count of them for a course and
semester would not be safe. Where such a section was the only one left out, someone who knew
the course's total enrollment for that semester from elsewhere could subtract the shown
outcomes and learn that one section's size, and for 2017–18, whose file lists no section
under four, the count alone would say that each of them held exactly four students. Every
grade view says instead that sections under five are not shown or counted and that UNT's
releases omit them. The project publishes a count of them only in [historical grade
data](data.md#validation-and-coverage): for each 2017–18 term, the number of the file's
sections of four across the whole university, which names no course.

That guarantee covers the planner's own figures, not outside counts. Subtracting the shown
outcomes and the stated enrollment from an outside total of a course's enrollment leaves the
students of every section whose enrollment the planner does not state: sections under five,
sections that list no grades and sections that UNT's release leaves out. When that remainder
is a single section under five, it is that section's size. Likewise, subtracting the
planner's count of a course's sections in a semester, shown and left out, from an outside
count of them, such as an archived class schedule, leaves the number of its sections under
five plus any others that UNT's release leaves out. The planner's figures all come from
UNT's releases, so the files give the same remainders, and the 2017–18 file lists its
sections of four outright, most with their grades. Sections that list no grades are counted
without their enrollment, because their students are mostly graded in another section of the
course. The import report gives only the number of sections left out for each reason in each
file.
