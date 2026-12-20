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
2. Select **Grade history** beside a course for a dated summary. It expands the newest
   period's grade shares, sample size and covered periods. On the class options it also
   shows whether that course and term are saved on this device. Open the native title link
   to see the class options. Use **Save options** to copy only the options currently shown.
   If a shown option cannot be read, the button reads, for example, **Save 2 of 3 options**
   and a note asks you to review the skipped option in myUNT.
3. Choose **Open planner**. The myUNT term contains your captured listings. Repeat for other
   courses. After a save, **Open planner** adds that course and reloads an open planner tab
   in its term instead of opening another tab. The popup's main **Open planner** button only
   brings the planner forward. Add saved listings to the schedule from Explore. Open the popup
   to delete a capture or save a new copy from myUNT to refresh it. Reload the planner after
   deleting a capture.
4. Inspect each linked option in myUNT before registering. A snapshot can go stale. The
   planner never enrolls you or changes your university record.

## Coverage

The adapter targets the public PeopleSoft course results and class-selection grid under
`my.unt.edu/psc/ps*/EMPLOYEE/SA/c/`. It reads visible option rows only. The university
can limit broad searches to 50 results. Narrow the query or change filters in myUNT.
On the grid, a component may be labeled only as a section. The adapter preserves exact
row membership without guessing the component from its number. It does not infer credit
hours, requirements, delivery mode or meeting times from section numbers.

A component shown as “None” in the UNT Internet Course room is treated as asynchronous.
Other unconfirmed times, including “None” in any other room and TBA, are excluded from
schedules. The first word of a room, such as GAB in GAB 105, is looked up in the building
directory below. Other in-person rooms show “Campus unverified”. The travel buffer applies
only between two different listed campuses, so unverified, online and TBA rooms receive
none. Check the time between an unverified building and your other classes yourself. A
pattern repeated in another room or date range on the same campus is one meeting that lists
each room and spans each range.

Each meeting keeps the date range the grid shows, such as 01/11/2027 - 03/05/2027 for a
first eight-week session. A component reads its own date field first. A component without
one borrows the row's date field when every date field in that row shows the same text, as
when a row lists dates only beside its first component; otherwise it is left undated. A
component listed in several rows keeps its own dates if any row shows them. If it only
borrows and the borrowed dates differ between rows, its meetings are left undated, because
those dates belong to the other components of each row. If a component's section number,
times, rooms or own dates differ between rows, the course offers no save. Its status, seat
counts, instructors and delivery mode are kept only when every row shows the same; otherwise
its status is unknown, its seat counts and instructors are left blank and its delivery mode
is unconfirmed, so row order never decides a component's fields. A field with one range per
meeting pattern pairs them in order. Dates that cannot be read, or a range without the
meeting's weekday, are left unknown. The planner shows a meeting's dates wherever its times
appear unless they match the term's dates. A captured term runs from the earliest to the
latest captured meeting date once every timed meeting saved in it has dates. A schedule
with timed meetings offers a calendar export when each of them has dates, its own or its
term's, and the export repeats each meeting through them. Otherwise its registration list
says that some meetings have no dates and exports text only. Each schedule is judged by its
own meetings, so an undated course does not affect schedules that leave it out. Meetings
saved before meeting dates were captured have none until their listing is saved again from
myUNT. Schedule generation still treats every meeting as weekly for the entire term, so
sessions in different parts of the term that meet at the same time are reported as
conflicts. Check short sessions, online requirements, campus changes and seat counts in the
official listing. The adapter is not verified on authenticated pages.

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
run in the top frame, and observe page changes without driving native controls. Only an
explicit save stores visible academic fields. Changing filters and saving again replaces
that course's snapshot. The extension stores up to 120 options, 150 sections and 200,000
characters of JSON per listing. Every field of a listing is checked for type and range
before it is stored and again when it is read, and a malformed stored entry is skipped.
Stored text refuses control characters, U+0000 to U+001F and U+007F to U+009F. The adapter
reads them as spaces, except line breaks, which separate the entries of a field such as its
rooms, instructors, meeting patterns and date ranges. Without the API, you can still save
listings and use myUNT.

The injected controls render in a closed shadow root. Its host element is named
`unt-planner-` and a random suffix chosen at each page load, so a page script cannot define
that element before the controls create it. A custom element defined first would run the
page's constructor and could reach even a closed root through `ElementInternals`; one
defined later upgrades the host without that access. myUNT's scripts cannot reach the
controls' elements, and their text is absent from the page's `innerText`, `textContent` and
text selections. The controls' text cannot be selected, which keeps a script from extending
a selection into it with `window.find` and `Selection.modify`. The controls act only on
clicks the browser marks as user input, so page scripts cannot save, open the planner or
reveal grade and saved details through them. Keyboard focus, Enter, Space and screen
readers reach the controls as before. Clicks and the presses and releases of keys, pointers
and touches end at the controls, so myUNT's handlers on its rows and document do not receive
them in the bubbling phase. A page script can still detect the host element and its size and
position, which change when details expand. Any of its listeners sees focus move to the host
and the pointer move over it. Capture-phase listeners run before the controls, so they also
see those clicks, key, pointer and touch events, retargeted to the host and including which
key was pressed. A page script can also test with `window.find` whether an exact phrase
from the controls' labels, status line or grade details is displayed, such as **Saved**
after a save on that page. The details' saved state and snapshot date are drawn as CSS
generated content, which `window.find` does not search. Page styles can hide or move the
host.

A history request sends a public course code. For a captured schedule the browser replaces
course and section identifiers with request-local ordinals. The solver receives meeting
intervals, anonymous campus groups, open and preference flags, compatibility and user
constraints. Instructor names, rooms, meeting dates, term, titles and class numbers stay
local. The web catalog instead uses server-side offering codes. External instructor links
open only on request. Removing a listing in the popup and clearing its term in the planner
are separate actions. Uninstalling clears the extension's local data.

## Verification

Run `npm run build && npm run test:e2e` with the API and demo available. Tests load the
MV3 distribution in a disposable Chromium profile against sanitized public structures.
The tests read the closed shadow roots through the DevTools protocol, taking roles, names,
descriptions, states and text, including generated content, from the browser's
accessibility tree, and click with real input events. Run `LIVE_MYUNT=1 npm run test:e2e -- e2e/extension.spec.ts -g signed-out` for a
single public smoke test. It uses no login and saves CSCE 1030 from the first listed term
in a disposable profile. It checks that every saved component appears on the grid under
its section number, that a fully read grid saves every listed component, and that saved
meeting dates come from the ranges the grid shows. The saved listing has dated meetings
exactly when the grid shows ranges, and every meeting carries the range when every row
shows the same one. The test depends on the active term and course availability. A change
in those conditions may require a different public example.
