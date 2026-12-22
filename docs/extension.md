# Chrome extension

This page explains how the extension reads myUNT, what it adds there, what it stores and how it is
separated from the page. The [user guide](user-guide.md) covers using it, [privacy.md](privacy.md) lists
what it sends, and [development.md](development.md#chrome-extension) covers building and testing.

## Parts

| Part                               | Role                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Content script, `content.tsx`      | Reads the two class search pages and adds grades and Save buttons to them. It has no direct access to storage or the API.                     |
| Background worker, `background.ts` | Requests grades and remembers the answers, saves and removes options, compares them with the other saved courses and opens the planner.       |
| Welcome page                       | Opens once after installation with the data notice, then the steps to a first course.                                                         |
| Popup                              | Shows the data notice until the student agrees, then the saved courses, each with its number of options, and a link to public class search.   |
| Planner page                       | The planner from `frontend/`, built into the extension. It lists the terms of saved listings, then any other term of the API except the demo. |
| Data notice, `shared/consent.ts`   | Holds the notice and the student's answer. Until they agree, the extension reads no page and calls no API.                                    |

The manifest requests the `storage` permission and runs the content script at three addresses under
`https://my.unt.edu/psc/ps*/EMPLOYEE/SA/c/`:

| Component                               | Page                      |
| --------------------------------------- | ------------------------- |
| `SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL`   | Course search results     |
| `SSR_STUDENT_FL.SSR_MD_SP_FL.GBL`       | Class options, signed out |
| `SSR_STUDENT_FL.SSR_MD_CRSEINFO_FL.GBL` | Class options, signed in  |

Signed in, myUNT's side menu shows other pages, such as the student's schedule and cart, without
changing the address. They have no class options grid, so the script removes what it added and
reads nothing there. The same check in `messages.ts` decides which pages may send commands to the worker,
and a test keeps it equal to the manifest.

The API allows requests from extension pages through [CORS](api.md#requests-from-the-extension), so
no build asks for a host permission for it, and the install prompt names only `my.unt.edu`.

## What it adds to myUNT

Everything that helps a choice shows without a click. A click saves, removes, opens the planner or
goes deeper.

**Search results** (`search-results.tsx`). Each course shows its average GPA, its number of
students, a bar with the share of each grade and up to three instructors of its latest semesters
with their averages. "Lately" stands before them if the newest semester ended within two years, and
names only people who taught the course in that time. Otherwise the row gives the semester, as in
"Last taught Fall 2018", and names who taught it then. A key above the list explains the colors of
the bars, and a bar says its shares when pointed at. **Grades** opens the same table as on the class
options page, for everyone who taught the course alone. Courses that the grade records do not list
say so.

**Class options** (`class-options.tsx`). A panel above the grid has one row for each instructor on
the page, the highest average first, and one for the whole course. A row gives the average GPA, the
bar, the number of students, the latest semester with its average, the options that the instructor
teaches, and a link to reviews. The option numbers bring the first of them into view. Selecting the
row opens the semesters. An instructor without grades in the course shows their record in other
courses, and the row opens the list of those. Above the table, the panel says how many options are
saved and has **Save all**, **Remove all** and **Open planner**. It also shows the course's credits
once they have been read or saved, and until then how to add them. A course graded in another way
than A to F shows the main grade's share, such as "98% P", in place of an average.

Of a long list, myUNT shows the first 50 options and a button for the others. The panel then counts
out of all of them, as in "50 of 85 options saved", names that button, and says that its instructors
are those of the options shown.

Each option in the grid gets up to five pieces, always after what myUNT put in the cell, because the
cells keep a lecture and its lab on the same lines by their heights:

| Cell          | Piece                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------- |
| Option        | **Save**, which turns to **Saved** and back                                                         |
| Class         | How the option fits the other saved courses of the term                                             |
| Meeting Dates | The exact dates of a class that [meets on dates of its own](#reading-a-page), or where to open them |
| Room          | The campus, when the [room tells it](#building-directory)                                           |
| Instructor    | Each instructor's average GPA                                                                       |

The averages come from `shared/instructors.ts`, which the planner uses as well.
[Course and grade data](data.md) explains the grades behind them.

**Fit** (`fit.ts`). "Overlaps MATH 1710" means that an option overlaps every saved option of that
course, and "Overlaps some MATH 1710 options" that it leaves at least one free. Two meetings overlap
when they share a weekday, a time and a date, as in the scheduler, without travel time. "May overlap
MATH 1710" stands where that depends on dates which only a class detail shows. Dates that were saved
with the option count, so the text stays when the page is opened again. When the times of a saved
class are not known, the text says that the option fits the classes with set times. An option whose
own times are not known gets a text only if the times it has overlap. The worker makes the
comparison, so the script on the page gets the answer without the listings behind it. A page with
more options than one listing holds is compared in parts.

**One tree, many places** (`content.tsx`, `place.tsx`). React draws all pieces from one tree into
hosts of their own. myUNT redraws parts of the page and can take a host along; the next reading puts
it back with its state, so opened rows stay open while the student expands Course Information or
opens a class detail. Chrome starts the script before it reads the page, so that the worker's answer
about the data notice is there when the page is. The script adds its pieces once the page has been
read, which is before the browser paints it. Afterwards it reads changes at most every 100
milliseconds, except that a new list or grid gets its pieces in the frame that first shows it. The
pieces have their final size before any answer arrives, so nothing on the page moves when the grades
do.

## Requests for grades

The script sends the worker messages, which `messages.ts` lists and checks. The worker asks the
[API](api.md) (`lookup.ts`):

- one `GET /grades/summary` for all courses in the search results;
- `GET /grades` for the course whose class options or **Grades** are open;
- `GET /instructors` for the instructors on a class options page without recent grades of their own
  in the course. This follows the course's own grades, so that they do not wait for it.

Answers stay in the worker's memory for an hour and failures for 30 seconds, up to 500 of each kind.
Questions about the same course at the same time share one request. **Try again** asks again at once.
A service without the summary or instructor route leaves those lines out. Chrome ends an idle worker,
and its answers go with it.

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
- **Section details.** Instruction mode, exact dates and requirements come from a class detail dialog
  the student opens. The dialog must be a visible same-origin `ptModFrame_N` frame on
  `SSR_STUDENT_FL.SSR_CRSE_INFO_FL.GBL`, and its course code, class number and section number must
  match a listed section. No other frame is read.
- **Times.** Each line of days belongs to the line with a time below it. A pattern without a time is
  left out, and the others keep their rooms. Patterns of one class that overlap become one meeting from
  the earlier start to the later end. "None" in the UNT Internet Course room means an asynchronous
  class, and in any other room, or without one, a class arranged with its instructor, such as lessons
  or research. Both fit every schedule. TBA and text that cannot be read mean an unknown time, and
  schedules leave such a class out.
- **Rooms.** "No Facility Assigned", "None" and TBA mean that a class has no room yet.
- **Dates.** A section keeps the date range the grid shows, also without set times, and so does each
  of its meetings. A component without dates borrows the row's when all of the row's date fields
  agree. An unreadable range, or one without the meeting's weekday, leaves the meeting undated, and it
  then counts as meeting all term.
- **Dates of its own.** For a class that meets on a few weekends or single days, the grid repeats the
  pattern under one range for all of them. The dates are only in the class detail, under Meeting
  Information. Until the student opens it, such a class takes its time every week, the planner says
  where its dates are, and the calendar file leaves it out. Afterwards it has a meeting for each date
  range, up to 30 in all.
- **Instructors.** Someone listed for several meeting patterns of a class counts once.
- **Repeated sections.** One section can appear in several rows. Differences in its number, times,
  rooms or own dates stop the save. Differences in seats, instructors, status or mode leave that
  field unknown.
- **Status.** Signed in, myUNT can add the student's own part, as in "Open / Enrolled". The adapter
  keeps the class's own status and drops the rest.

Navigating away clears details that were not saved.

## Stored listings

A listing is what the student saved of one course in one term. It lies in `chrome.storage.local`
under `listing:public-YEAR-SEASON:COURSE` and holds the saved options with their sections. It holds
at most 120 options, 150 sections and 200,000 characters of JSON. The worker checks every field for
type and range before storing it, and the planner checks again when reading. A listing with an
unknown field is refused. A stored entry that cannot be read, such as one a later release wrote, is
left out, and the student is told which course to save again.

`saving.ts` changes listings:

- **Saving** adds an option to those saved before. Options that a myUNT filter hides stay saved, and
  the panel counts them.
- **Removing** the last option removes the listing and its part of the plan, as **Remove** in the
  popup does ([privacy.md](privacy.md#what-stays-in-the-browser)).
- **Refreshing.** When the page shows a saved option, the listing takes over its current seats, times
  and instructors without a click. A class that still reads as it did before keeps what is saved, so
  expanding Course Information in an older tab adds the description and changes no seats.
  Requirements, the instruction mode and exact dates from a class detail stay until the student opens
  a newer one or the class moves to other times or rooms.
- **Dates.** A listing carries the oldest date at which any of its sections was read. A page left
  open counts from when it showed a class as it is now, and never replaces a newer reading from
  another tab.
- **Order.** Web Locks run one change at a time, from what the one before it left, so two tabs and
  quick clicks lose nothing. The second click of a double click does not count. If Chrome cannot
  store a change, the listing stays as it was and the panel says so.

After each change the worker sends every tab a message that says only that something changed. The
class options pages then ask for their own course again.

Text is stored without control characters (U+0000 to U+001F and U+007F to U+009F). The adapter
reads them as spaces, except for line breaks that separate the entries of a field.

Each instructor gets a random local ID within a section. A new save keeps the ID only when the
term, course, class number, section number and name all match, so a preference for an instructor
never moves to a replacement.

Only the extension's own pages can read this storage. The content script asks the worker which options
of the course on the page are saved, and receives their class numbers and the date.

## Isolation from the page

Every piece lives in a closed shadow root. Its host element gets a new random name each time it is
built, so the page cannot define that element in advance and reach the root. Controls act only on
events the browser marks as user input. Those events stop at the host, so myUNT's row handlers do
not see them.

The page can still see that the pieces exist, their size and position, focus, pointer movement and
keystrokes during event capture, and it can move or hide the hosts. What the student saved does not
show in any of that:

- The host elements have no attributes or text, and there are as many of them whether or not an
  option is saved.
- Text about saved courses is drawn as generated content, which the browser's find command does not
  search, and no text of the pieces can be selected. That covers **Saved**, the count, the date, the
  fit and errors.
- Each of those texts takes the space of the longest one that can stand there, so no size changes
  with it. The browser also reports the size of the largest text it painted. The longest text is
  therefore painted too, under the one that shows and too faint to see.
- The pieces inherit no font, color or other style from the page. No style that depends on what is
  saved could load an image that the page puts into one of the extension's color variables.

`e2e/extension.spec.ts` compares the hosts and their sizes on a page before and after saving, and
`e2e/extension-secrecy.spec.ts` tries what a page script could load or measure.

The script also gives the page one style sheet with three rules: it aligns the cells of an option at
the top, and makes room beside a search result's title. It goes when the pieces do.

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
travel buffer applies between those two. myUNT writes some of their rooms in words, as in "Frisco
Landing 150" and "Frisco Inspire Park 218", which count the same. Every other code shows "Campus
unverified" and gets no travel buffer: buildings at other sites, listed buildings the layer does not
place, and codes these pages do not list. To add one, cite a public UNT page that places it.

[Third-party notices](../THIRD_PARTY_NOTICES.md#building-directory) carry the credit for this
data.
