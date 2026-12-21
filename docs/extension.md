# Chrome extension

Run `npm ci && npm run build`. In Chrome, open `chrome://extensions`, enable Developer
mode, choose **Load unpacked** and select `dist/extension`. The development build uses
`http://127.0.0.1:8080/api/v1`. Start the API before requesting schedules or grades.
Use `VITE_API_BASE=https://your-host.example/api/v1 npm run build` for an HTTPS host, or
the loopback form `VITE_API_BASE=http://127.0.0.1:8081/api/v1 npm run build` for a local
API on another port. Plain HTTP is accepted only for `127.0.0.1`, so `localhost` is
refused. The value must be the origin followed by exactly `/api/v1`, written as the browser
normalizes it: a lowercase host, no default port, and no credentials, trailing slash, `?` or
`#`, even an empty one. The same setting controls the bundle and its host permission, which
covers only that origin.

1. Open [Public Class Search](https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL)
   from the popup. Choose **Search for Classes**, a term, and a course such as CSCE 1030.
2. Select **Grade history** in the **UNT Registration Plus (independent extension)** bar beside
   a course for a dated summary. It expands the newest period's grade shares and sample size
   for one source and grading convention, links that source, and says when its series
   starts. Codes outside UNT's grading list, such as WA, share an Other entry that one line
   explains, and the summary says how many of that period's sections with grades are not
   shown and why, and that sections under five are not counted. A newer semester whose
   sections with grades were all left out is named in the summary, with the reasons in the
   expanded text. That text counts one release of each such semester: the newest grades'
   release when it covers the semester, otherwise the release whose source, then link and
   grading convention, sort first. The planner's Grade history tab lists every semester and
   source. On the class options it also shows whether that course and term are saved on this
   device. Open the native title link to see the class options. Expand **Course Information** to include
   credits and the course description. A section link opens **Class Information**. Visit
   **Class Details** for its instruction mode and **Enrollment Information** for its
   requirements, then close the dialog. Select **Save options** to copy the visible options
   and details you opened. If a shown option cannot be read, the button reads, for example,
   **Save 2 of 3 options** and a note asks you to review the skipped option in myUNT.
3. Choose **Open planner**. The myUNT term contains your captured listings. Repeat for other
   courses. After a save, **Open planner** adds that course and reloads an open planner tab
   in its term instead of opening another tab. The popup's main **Open planner** button
   brings an open planner tab forward without changing its term, or opens one if none is
   open. Add saved listings to the schedule from Explore. Open the popup to delete a capture
   or save a new copy from myUNT to refresh it. Reload the planner after deleting a capture.
4. Inspect each linked option in myUNT before registering. A snapshot can go stale. The
   planner never enrolls you or changes your university record.

## Coverage

The adapter targets the public PeopleSoft course results and class-selection grid under
`my.unt.edu/psc/ps*/EMPLOYEE/SA/c/`. It reads visible option rows only. The university
can limit broad searches to 50 results. Narrow the query or change filters in myUNT.
On the grid, a component may be labeled only as a section. The adapter preserves exact
row membership without guessing the component from its number. It does not infer credit
hours, requirements, delivery mode or meeting times from section numbers.

In **Preferences**, a preferred instructor applies to the listed section. Select each
section you prefer, even if several show the same name. When you save the course again,
a replacement instructor does not inherit your preference.

Course units come only from the expanded course group. A zero-unit lab does not change
the course total. Section details must match the displayed course code, class number and
section number. They stay with that section. Unopened tabs leave these fields unknown,
except for online modes identified by the room. The extension reads no other frames and
does not open tabs for you. Navigating away clears unsaved details. A partially hidden
linked option is skipped as a whole.

A component shown as “None” in the UNT Internet Course room is treated as asynchronous.
Other unconfirmed times, including “None” in any other room and TBA, are excluded from
schedules. The first word of a room, such as GAB in GAB 105, is looked up in the building
directory below. Other in-person rooms show “Campus unverified”. The travel buffer applies
only between two different listed campuses, so unverified, online and TBA rooms receive
none. Check the time between an unverified building and your other classes yourself. A
pattern repeated in another room or date range on the same campus is one meeting that lists
each room and spans each range.

Each meeting keeps the date range the grid shows, such as 01/11/2027 - 03/05/2027 for a
first eight-week session. A component with no dates of its own borrows the row's dates
when all the date fields agree. A shared component's own dates take precedence. Conflicting
borrowed dates leave it undated. Differences in section number, times, rooms or the
component's own dates prevent saving the course. Conflicting seat counts, instructors,
status or mode leave the disputed fields unknown.

One range per meeting pattern pairs them in order. An unreadable date or range without
the meeting's weekday leaves the meeting undated. Meetings held in different parts of the
term can share a time slot. A meeting with unknown dates counts as meeting all term.
The planner shows dates alongside times when they differ from the term. For saved
listings, the term runs from the earliest to the latest meeting date when all timed
meetings have dates.

Calendar export depends on the chosen schedule. Every timed meeting needs its own dates
or the term's. Otherwise the registration list offers text export only. Refresh listings
saved before date support by saving them again from myUNT. Check short sessions, online
requirements, campus changes and seat counts in the official listing. The adapter has
only been verified on signed-out public pages. It also runs on the same two pages during a
signed-in session, because it selects pages by address, and reads the same fields there.

### Building directory

`extension/src/buildings.ts` holds only codes from these public UNT sources, each retrieved
on December 20, 2026:

- UNT Facilities, [Building Information](https://facilities.unt.edu/resources/building-information.html):
  each building's mnemonic and building number.
- UNT Facilities GIS, [Building Carto](https://services6.arcgis.com/nwPkaLXTDexHnmsW/arcgis/rest/services/Buildings_at_the_University_of_North_TexasA_WFL1/FeatureServer/27),
  the building layer of the [UNT Parking Map](https://map.unt.edu): each building number's site.
- UNT Registrar, [Fall 2025 Final Exam Schedule - Discovery Park (NTDP)](https://registrar.unt.edu/sites/default/files/fall-2025-exam-schedule-discovery-park.pdf):
  NTDP for Discovery Park.
- UNT Registrar, [Schedule of Classes](https://registrar.unt.edu/registration/schedule-of-classes.html):
  Main, Discovery Park, Frisco Landing, Inspire Park and the Collin Higher Education Center
  (CHEC) as separate class locations.
- UNT at Frisco, [Spring Courses](https://frisco.unt.edu/current-courses/spring-courses.html)
  (Spring 2027): FRLD rooms at Frisco Landing and FRIP rooms at Inspire Park.

Denton holds each Building Information mnemonic whose building number the GIS layer places
at Main Campus. Discovery Park holds NTDP and the mnemonics placed at Discovery Park. FRLD
rooms are Frisco and FRIP rooms are Inspire Park, so the travel buffer applies between FRIP
rooms and FRLD rooms, and the campus filter finds FRIP rooms under Inspire Park, not Frisco.
Any other code shows “Campus unverified”. That includes buildings the GIS layer places at
other sites, such as MGVB at Mean Green Village, VICT at Eagle Point and AST1 at the Rafes
Urban Astronomy Center, listed buildings it does not place, such as NTCL and CHEC, and codes
that are not mnemonics in these sources, such as AUD and EESAT, the GIS common name of ENV.

## Data handling

The extension uses local storage and host access for one configured API origin. It requests
neither browser history nor cookies. Content scripts are limited to the two search paths,
run in the top frame, and observe page changes without driving native controls. A visible
same-origin `ptModFrame_N` on `SSR_STUDENT_FL.SSR_CRSE_INFO_FL.GBL` is the only supported
class detail dialog. Only an explicit save stores visible academic fields. Changing filters and saving again replaces
that course's snapshot. The extension stores up to 120 options, 150 sections and 200,000
characters of JSON per listing. Every field of a listing is checked for type and range
before it is stored and again when it is read. A listing with any other field is refused,
and a malformed stored entry is skipped. Text inside form fields or editable regions is
never read.
Stored text refuses control characters, U+0000 to U+001F and U+007F to U+009F. The adapter
reads them as spaces, except line breaks, which separate the entries of a field such as its
rooms, instructors, meeting patterns and date ranges. Without the API, you can still save
listings and use myUNT.

The controls live in a closed shadow root. Each time the panel is built, its host gets a
new random name, so the page cannot define that element in advance and reach the root.
The controls respond only to trusted input events and stop those events from bubbling up
to myUNT.
The page can still observe focus, pointer movement, keystrokes during event capture and
changes in panel size. It can also hide or move the host. The panel text is unselectable.
Browser find can still match displayed phrases, so the saved-listing date and prior save
state are rendered as generated content. Their line always takes the space of a saved
date. Dates use two-digit months and days, such as 01/05/2027 in US English, so in each
locale's default calendar every date takes the same space and the panel's size does not
reveal them. A save on the current page shows a visible confirmation.

A history request sends a public course code. For a captured schedule the browser replaces
course and section identifiers with request-local ordinals. The solver receives meeting
intervals, anonymous campus groups, open and preference flags, whether each course is marked
optional, compatibility and user constraints. A dated meeting's dates are sent as day
counts from the Monday on or before the earliest meeting date. If a date lies more than 400
days after that Monday, the API's limit, no day counts are sent and every meeting counts as
meeting all term. Instructor names, rooms, calendar dates, term, titles and class numbers
stay local. The web catalog instead uses server-side offering codes. External instructor
links open only on request. Removing a listing in the popup and clearing its term in the
planner are separate actions. Uninstalling clears the extension's local data.

## Verification

Run `npm run build && npm run test:e2e` with the API and demo available. The extension
tests call the API built into `dist/extension`, `http://127.0.0.1:8080/api/v1` by default.
When the API runs on another port, build with `VITE_API_BASE=http://127.0.0.1:PORT/api/v1`
first. Tests load the MV3 distribution in a disposable Chromium profile against sanitized
public structures.
The tests read the closed shadow roots through the DevTools protocol, taking roles, names,
descriptions, states and text, including generated content, from the browser's
accessibility tree, and click with real input events. Run `LIVE_MYUNT=1 npm run test:e2e -- e2e/extension.spec.ts -g signed-out` for a
single public smoke test. It uses no login and saves CSCE 1030 from the first listed term
in a disposable profile. It checks that every saved component appears on the grid under
its section number, that a fully read grid saves every listed component, and that saved
meeting dates come from the ranges the grid shows. The saved listing has dated meetings
exactly when the grid shows ranges, and every meeting carries the range when every row
shows the same one. It also compares the course credits, description, instruction mode
and one section's requirements with the public tabs. The test depends on the active term
and course availability. A change in those conditions may require a different public example.
It allows 20 s for each action and check on the registrar's pages and 85 s in all, so a slow
registrar can still fail it.
It last passed on 2026-12-21 with the extension built from `f84344c`.
