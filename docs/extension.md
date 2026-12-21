# Chrome extension

This page explains how the extension reads myUNT, what it stores and how its panel is separated
from the page. The [user guide](user-guide.md) covers using it, [privacy.md](privacy.md) lists
what it sends, and [development.md](development.md#chrome-extension) covers building and testing.

## Parts

| Part                             | Role                                                                                                                                          |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Content script, `content.tsx`    | Reads the two class search pages and shows the panel. It has no direct access to storage or the API.                                          |
| Background worker                | Checks and stores listings, requests grade summaries and opens the planner.                                                                   |
| Welcome page                     | Opens once after installation with the data notice, then the steps to a first course.                                                         |
| Popup                            | Shows the data notice until the student agrees, then saved courses and a link to public class search.                                         |
| Planner page                     | The planner from `frontend/`, built into the extension. It lists the terms of saved listings, then any other term of the API except the demo. |
| Data notice, `shared/consent.ts` | Holds the notice and the student's answer. Until they agree, the extension reads no page and calls no API.                                    |

The manifest requests the `storage` permission and runs the content script at three addresses under
`https://my.unt.edu/psc/ps*/EMPLOYEE/SA/c/`:

| Component                               | Page                      |
| --------------------------------------- | ------------------------- |
| `SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL`   | Course search results     |
| `SSR_STUDENT_FL.SSR_MD_SP_FL.GBL`       | Class options, signed out |
| `SSR_STUDENT_FL.SSR_MD_CRSEINFO_FL.GBL` | Class options, signed in  |

Signed in, myUNT's side menu shows other pages, such as the student's schedule and cart, without
changing the address. They have no class options grid, so the script removes its panel and reads
nothing there. The same check in `messages.ts` decides which pages may send commands to the worker,
and a test keeps it equal to the manifest.

The API allows requests from extension pages through [CORS](api.md#requests-from-the-extension), so
no build asks for a host permission for it, and the install prompt names only `my.unt.edu`.

## Reading a page

`parser.ts` reads visible text from PeopleSoft's search results and class options grid. It selects
pages by address, reads the same fields whether or not the student has signed in, skips form
fields and editable text, and never drives a myUNT control.

- **Options.** Each row of the grid is one option: the class numbers that must be taken together.
  The adapter keeps that membership and never infers a component, credit hours or an instruction
  mode from a section number. If any part of a row is hidden or unreadable, the whole option is
  skipped, and the panel counts the options it could not read.
- **Course details.** Units and the description come from the expanded Course Information group. A
  lab with zero units does not change the course's total.
- **Section details.** Instruction mode and requirements come from a class detail dialog the
  student opens. The dialog must be a visible same-origin `ptModFrame_N` frame on
  `SSR_STUDENT_FL.SSR_CRSE_INFO_FL.GBL`, and its course code, class number and section number must
  match a listed section. No other frame is read.
- **Times.** "None" in the UNT Internet Course room means an asynchronous class. TBA, and "None"
  in any other room, mean an unknown time.
- **Dates.** A meeting keeps the date range the grid shows. A component without dates borrows the
  row's when all of the row's date fields agree. An unreadable range, or one without the meeting's
  weekday, leaves the meeting undated, and it then counts as meeting all term.
- **Repeated sections.** One section can appear in several rows. Differences in its number, times,
  rooms or own dates stop the save. Differences in seats, instructors, status or mode leave that
  field unknown.

Navigating away clears details that were not saved.

## Stored listings

**Save options** writes one listing to `chrome.storage.local` under
`listing:public-YEAR-SEASON:COURSE`. Saving the same course and term again replaces it. A listing
holds at most 120 options, 150 sections and 200,000 characters of JSON. The worker checks every
field for type and range before storing it, and the planner checks again when reading. A listing
with an unknown field is refused. A stored entry that cannot be read, such as one a later release
wrote, is left out, and the student is told which course to save again.

Text is stored without control characters (U+0000 to U+001F and U+007F to U+009F). The adapter
reads them as spaces, except for line breaks that separate the entries of a field.

Each instructor gets a random local ID within a section. A new save keeps the ID only when the
term, course, class number, section number and name all match, so a preference for an instructor
never moves to a replacement.

Only the extension's own pages can read this storage. The content script asks the worker whether a
course is saved and receives the date.

## Isolation from the page

The panel lives in a closed shadow root. Its host element gets a new random name each time it is
built, so the page cannot define that element in advance and reach the root. Controls act only on
events the browser marks as user input, and stop those events from bubbling up to myUNT.

The page can still see that a panel exists, its size and position, focus, pointer movement and
keystrokes during event capture, and it can move or hide the host. Two choices limit what that
reveals:

- The panel's text cannot be selected, and the saved date is drawn as generated content, which the
  browser's find command does not search.
- The line for the saved date always takes the space of a full date, so the panel's size does not
  show whether a course is saved.

## Building directory

`extension/src/buildings.ts` maps the first word of a room, such as GAB in GAB 105, to a campus.
It holds only codes from these public UNT pages, retrieved in December 2026:

- UNT Facilities,
  [Building Information](https://facilities.unt.edu/resources/building-information.html): each
  building's code and number.
- UNT Facilities GIS,
  [Building Carto](https://services6.arcgis.com/nwPkaLXTDexHnmsW/arcgis/rest/services/Buildings_at_the_University_of_North_TexasA_WFL1/FeatureServer/27),
  the building layer of the [UNT Parking Map](https://map.unt.edu): the site of each building
  number.
- UNT Registrar,
  [Fall 2025 final exam schedule for Discovery Park](https://registrar.unt.edu/sites/default/files/fall-2025-exam-schedule-discovery-park.pdf):
  NTDP.
- UNT Registrar,
  [Schedule of Classes](https://registrar.unt.edu/registration/schedule-of-classes.html): the
  separate class locations.
- UNT at Frisco, [Spring Courses](https://frisco.unt.edu/current-courses/spring-courses.html):
  FRLD rooms at Frisco Landing and FRIP rooms at Inspire Park.

Denton holds each code whose building number the GIS layer places at Main Campus. Discovery Park
holds NTDP and the codes placed there. Frisco holds FRLD and Inspire Park holds FRIP, so the
travel buffer applies between those two. Every other code shows "Campus unverified" and gets no
travel buffer: buildings at other sites, listed buildings the layer does not place, and codes
these pages do not list. To add one, cite a public UNT page that places it.

[Third-party notices](../THIRD_PARTY_NOTICES.md#building-directory) carry the credit for this
data.
