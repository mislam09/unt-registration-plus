# Design

This page explains how the parts of UNT Registration Plus fit together, how the database is
organized, how schedules are found and where the data comes from. The
[API reference](api.md), [course and grade data](data.md), [extension guide](extension.md),
[deployment guide](deployment.md) and [benchmarks](../benchmarks/README.md) give the
details.

## Components

| Path                  | Role                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ingestion/`          | Python 3.13 package `planner_etl`. Validates catalog snapshots and grade files and imports them into PostgreSQL in transactions.                                                                        |
| `backend/`            | Spring Boot service on Java 21. Serves the REST API under `/api/v1`, reads PostgreSQL through JDBC and runs the schedule search. Flyway migrations in `src/main/resources/db/migration` own the schema. |
| `frontend/`           | React and TypeScript planner built with Vite: search, course details, weekly calendar, comparisons and the registration list.                                                                           |
| `extension/`          | Manifest V3 Chrome extension: a content script for public myUNT class search, a background worker and a popup. Its build also contains the planner.                                                     |
| `shared/`             | TypeScript types, the API client, validation of saved listings and the mapping of saved listings to anonymous preview requests.                                                                         |
| `infrastructure/aws/` | Production Compose file, Caddy configuration, database roles and deployment scripts.                                                                                                                    |
| `e2e/`, `benchmarks/` | Playwright tests for the planner and extension, and reproducible measurements.                                                                                                                          |

```text
catalog snapshot ──┐
grade CSV/XLSX ────┴─▶ planner_etl ─▶ PostgreSQL ◀── Spring Boot API ◀──▶ planner (web)
                                                                ▲
                                                                │ API requests, with
                                                                │ anonymous previews for
                                                                │ saved listings
myUNT class search ─▶ content script ─▶ extension storage ─▶ planner (extension)
```

## Data flow

**Catalog import.** A snapshot names its source, data kind (`official`, `external`,
`synthetic` or `benchmark`), collection date, term and every offering with its sections,
meetings, instructors and options. An option lists the class numbers that must be taken
together, such as a lecture and its laboratory, because PeopleSoft can pair one lecture
with several laboratories and section numbers do not reveal valid pairs. Pydantic models
validate the whole snapshot before any write. The import then replaces the term in one
transaction, records a checksum so a replay changes nothing, and reports what changed since
the previous snapshot. The README's [course data](../README.md#course-data) section lists
the rules.

**Grade import.** `python -m planner_etl grades --release all` verifies two CSV files and a
workbook against their SHA-256 digests and stores per-section counts with their source,
and for each course and semester the number of sections shown and left out for each
reason. The API and both interfaces group results by source, grading convention and
semester, and say what each view leaves out. [data.md](data.md) describes the exclusions
and instructor labels.

**API.** Apart from schema migrations, which it applies at startup in its default `migrate`
mode, the service only reads the database. In the AWS layout a one-shot step migrates, and
the service runs in `validate` mode as a role that can only read. Course searches, offering
loads and grade history run in read-only repeatable-read transactions, so a grade response
never pairs the records of one import with the coverage of another. Invalid parameters
return `application/problem+json`, and an unreachable database returns 503. The two schedule
endpoints share one solver.
`/schedules/generate` loads the requested offerings from the database.
`/schedules/preview` builds anonymous courses from the request itself and reads no table.
Request bodies are capped at 256 KiB. Per-client rate limits that charge for search time,
solver slots sized to the processors, one of which addresses and IPv6 networks recently
charged for search time cannot take and in which a search runs for at most one charge, a cap
on requests waiting for a slot and a time limit on each search bound the solver's work.
Scheduling requests that would be refused at once are refused before their bodies are read.
Catalog and grade reads draw on a separate per-client budget, so one address cannot read
without bound and browsing never uses up its scheduling budget. Health checks are never
limited and ask the database at most once a second.

**Planner.** The planner keeps each term's plan in `localStorage` and asks for new
schedules as the plan changes. For a catalog term it calls the search, batch and generate
endpoints. For a term saved from myUNT it filters the saved courses in the browser and
calls the preview endpoint. Both requests carry the saved courses the student marked
optional, and the planner shows the ones each plan leaves out, with the reason for any that
has no eligible section. In development Vite serves it and forwards `/api` to the service
on the port in `API_PORT`, 8080 by default. The Docker image builds it into the Spring Boot
jar, so one process serves both.

A schedule stays paired with the course details and blocked times used to generate it.
During an update, the planner disables the registration list and closes any open
registration or comparison dialog, including when a change comes from another tab.
A temporary failure leaves the last schedules available for comparison with a warning.
A 400 or 422 response clears them until a new search succeeds.

**Extension capture and preview.** The content script reads the visible class options on
the public class search page and stores them only when the student selects
**Save options**. The background worker checks each listing's shape and limits before it
stores it, and only extension pages can read the storage. The planner bundled in the
extension reads the saved listings, groups them by term and maps each section to a number
that exists only in that request. Preview requests carry no course codes, class numbers,
names, rooms or calendar dates. The same planner also lists the API's catalog terms, and
for those it sends the same search, batch and generate requests as the web planner.
[Privacy](privacy.md) lists exactly what is sent.

## Database schema

Flyway migrations in
[backend/src/main/resources/db/migration](../backend/src/main/resources/db/migration)
define the schema. Apart from migrations, `planner_etl` writes the rows and the API only
reads them.

| Table                | Primary key                                               | Contents                                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`             | `id`                                                      | Label, kind (`official`, `external`, `synthetic` or `benchmark`) and optional URL of a data source.                                                                                                                          |
| `import_batch`       | generated `id`                                            | One import from a source: SHA-256 checksum, collection date, import time and a positive record count. A source cannot repeat a checksum.                                                                                     |
| `term`               | `id`                                                      | Label, start and end dates in order, and the batch that imported the term.                                                                                                                                                   |
| `course`             | `code`                                                    | Subject and number, unique together. `code` is the subject, a space and the number. Terms and grade history share these rows.                                                                                                |
| `offering`           | `term_id`, `course_code`                                  | A course in one term: title, credits from 0 to 30 with one decimal place, `credits_max`, description, prerequisites and corequisites.                                                                                        |
| `section`            | `term_id`, `class_number`                                 | A class of an offering: course, section number, component, mode, status (`Open`, `Waitlist`, `Closed` or `Unknown`), seats, capacity and timing (`scheduled`, `async` or `unknown`). Class numbers have one to eight digits. |
| `meeting`            | `term_id`, `class_number`, `day`, `start_min`             | ISO weekday, start and end in minutes from midnight with the start first, campus, room, and `starts` and `ends` dates.                                                                                                       |
| `instructor`         | `id`                                                      | Name.                                                                                                                                                                                                                        |
| `section_instructor` | `term_id`, `class_number`, `instructor_id`                | The instructors of each section.                                                                                                                                                                                             |
| `option_member`      | `term_id`, `course_code`, `option_number`, `class_number` | The class numbers that make up each option of a course.                                                                                                                                                                      |
| `distribution`       | generated `id`                                            | One grade cohort from a batch: semester, course, section, session, instructor label and grading convention, unique by semester, course, session and section within the batch and indexed by course and semester.             |
| `grade_count`        | `distribution_id`, `grade`                                | A positive count for one grade code, stored as released: one to five visible ASCII characters.                                                                                                                               |
| `grade_coverage`     | `batch_id`, `period`, `course_code`, `status`             | For one course and semester of a grade batch, the sections of five or more shown or excluded for one reason: grading convention, section count and enrollment, withheld (null) for sections without grades.                  |

Seats and capacity may be unknown. Known values are not negative, and seats never exceed a
known capacity. A section's course and term must name an offering, and meetings, instructor
links and option members belong to their section. Option members reference the section
through its course as well, so one option cannot combine classes of different courses.
Deleting a term removes its offerings and, through them, its sections, meetings,
instructor links and options; a catalog import replaces a term this way. Courses,
instructors, sources and batches remain. Deleting a grade cohort removes its counts. A grade
import replaces a source's cohorts and coverage rows for the semesters it covers.

Pending migrations run in one transaction, so a failure applies none of them.

- **V1** creates the tables above, apart from `grade_coverage`, without the columns that
  later migrations add.
- **V2** adds the meeting dates `starts` and `ends`. Both are set or both are null, null
  means the whole term, and `starts` may not follow `ends`.
- **V3** adds `credits_max` for variable credits. Null means fixed credits; otherwise it is
  above `credits` and at most 30.
- **V4** changes no structure. It updates the label of one grade source and the URL of the
  other in databases imported before it, because the importer refuses a source whose stored
  label or URL differs from its own.
- **V5** lets `grade_count` store any code of one to five visible ASCII characters, such as
  WA or `***`, where V1 allowed capital letters only, and adds `grade_coverage`. A course and
  semester without coverage rows was imported before V5; import the grades again to record
  them. Like every table, `grade_coverage` takes the owner's default privileges, so the
  app's role reads it and the importer's role writes its rows.

## Scheduling

A schedule picks one option for every required course and for each optional course it
includes, so that no two meetings overlap on a date both are held. Meetings at two different
known campuses also need the travel buffer between them. Every course is required unless
the request lists it as optional. A schedule may leave out optional courses, but plans that
leave out fewer rank first, so the best plan includes as many as fit.

1. **Eligibility.** Each course's options are filtered by pins, exclusions, unconfirmed
   times, the open-seats setting, blocked times and conflicts inside the option. If a
   required course has no option left, the response names the course and the rules that
   removed its options. An optional course gains one more option, leaving it out, which has
   no meetings, so it is left out when nothing else remains. The response then names such a
   course and the rules separately, because plans can still exist. A plan must schedule at
   least one course.
2. **Scoring.** A plan's penalty always counts minutes outside the preferred hours and
   courses that miss an attainable preferred instructor. Gap minutes, days on campus,
   campus changes and minutes of daily span beyond eight hours count when enabled. Plans
   sort first by how many optional courses they leave out, fewest first, then by their
   exact, unrounded penalty total and then by course and class numbers, so the order is
   deterministic. The count comes first in this lexicographic order instead of adding a
   fixed penalty per course, so a plan with more optional courses always ranks ahead, and a
   request without optional courses ranks its plans by penalty and class numbers alone. The
   penalty counts only the courses a plan schedules. Meetings held for part of the term
   make weeks differ, so the term is split into date periods and each weekday of each period
   is scored. A period's score on a weekday is weighted by its share of the term's dates on
   that weekday. A plan's penalty and measures are the resulting weekly averages, except its
   longest day, which is the longest in any period. A meeting held on every date of its
   weekday therefore counts fully however other sections divide the term. The
   [API reference](api.md#generate-schedules) gives the weights and periods.
3. **Search.** The solver runs a depth-first branch-and-bound search. Options with the same
   meeting times, dates and instructor match become one branch. Courses with fewer options
   come first. Leaving out an optional course is tried after its other options. A
   precomputed conflict table removes options that clash with the choices so far, and a
   branch stops as soon as a later course has no compatible option left.
4. **Bounds.** Every branch carries a lower bound on the penalty of any plan it can still
   produce. Time outside the preferred hours and a missed preferred instructor are exact
   per option. The number of days, campus changes and long-day minutes can only grow as
   meetings are added, so their running totals are also lower bounds. Gap minutes can fall
   when another course fills a gap, so they never bound a branch. A branch is also bounded
   by the optional courses it must leave out: those it has left out and those with no
   compatible option left. A completion that leaves out more sorts after the bound whatever
   its penalty, and one that leaves out no more pays at least the cheapest compatible option
   of each remaining course. A branch is skipped when its bound cannot beat the plans already
   kept, comparing the counts first and the penalties second. Bounds are weighted by period
   and weekday like the final score. Because no bound overestimates, pruning never discards
   one of the best plans.
5. **Budget.** A request may try at most 1,000,000 options and complete at most 200,000
   plans, because scoring a complete plan costs far more than trying an option. A time
   limit, one second by default, also stops the search, and covers building the conflict
   table before it and the explanation after it. When a search reaches any of these,
   the response sets `truncated`, its plans are the best found so far and provisional, and
   an empty result does not prove that no schedule exists. While the other solver slots
   are busy, a search in the last one stops after 50 ms, and a result that this stops also
   sets `busy`, so the planner suggests trying again rather than narrowing the search.
   Requests are limited to ten courses and 480 eligible options.
6. **Explanations.** When no plan exists, the solver looks for a small set of required
   courses that cannot be combined and says whether the travel buffer is the cause. It
   compares merged options, as the search does. Optional courses can always be left out, so
   they are never named in a conflict. If the time limit passes first, the result is
   truncated and gives no reasons.

**Enumeration oracle.** Tests also run a baseline that enumerates every combination
without pruning and scores it with the same ranking code.
[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
requires the optimized solver to return exactly the same ordered plans, scores and reasons
on 464 seeded synthetic inputs and, with each plan's unrounded total, on 300 more with
part-of-term meetings. It then marks some courses optional in 740 of these inputs, the
part-of-term ones included, and requires the same agreement. Both results must also equal
a second reference built from the enumeration alone: every subset of the optional courses
solved as required courses, with the rest listed as left out, and each optional course
without a plan of its own reported with its reason.
[SchedulerTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerTest.java) and
[PartTermTest](../backend/src/test/java/dev/untplanner/schedule/PartTermTest.java) check
the running day, campus-change and long-day totals against the final scoring after random
placements and removals, because an overestimated bound would prune the best plan.
[benchmarks/README.md](../benchmarks/README.md) reports node counts and timings.

## Data provenance and limitations

- **Catalog.** The only catalog term is the synthetic demo `demo-2027`, labeled as
  synthetic, with fictional sections, instructors and seat counts. No authorized feed of
  current UNT sections has been imported. Benchmark terms are hidden from `/terms`.
- **Saved listings.** These come from public class search pages as they looked when the
  student saved them, so seats and times can go stale. Opening Course Information adds
  units and the description. Class details can add a section's instruction mode and
  requirements. Campuses come from a
  [building directory](extension.md#building-directory) compiled from cited UNT sources.
  Other rooms show “Campus unverified” and get no travel buffer. Times shown as TBA or
  “None” outside the UNT Internet Course room are unconfirmed and are excluded from
  schedules.
- **Meeting dates.** Meetings held for part of the term, such as eight-week sessions, keep
  their dates, and the planner shows and exports them. Two meetings conflict only on a date
  both are held, so sessions in different halves of a term can meet at the same time. A
  meeting with unknown dates counts as meeting all term.
- **Grades.** Grade history covers Fall 2017, Spring 2018 and Fall 2018, and Spring 2023
  through Fall 2025. All are University of North Texas records released under the Texas
  Public Information Act. The earlier semesters come from the copy that the
  [UNT Grade Distributions](https://github.com/jeffw16/unt-grade-distributions) project
  obtained, and the later ones from the copy that Grades LLC hosts for
  [its request](https://foia.grades.llc/schools/unt/requests/2e79c251). The planner credits
  each as University of North Texas, via the project or company that obtained the copy.
  Spring 2019 is excluded pending verification. Codes are kept as released. Those outside
  UNT's grading list share an Other bar that names each with its meaning where UNT's
  catalog gives one. The grade history shows one semester or all semesters of a source
  and says how many sections with grades it leaves out and why, with their enrollment.
  Sections under five students are neither shown nor counted. Instructor names are
  labels from the source, not identities, and a renumbered course shows no history from
  its old code. Past grades do not predict a future section.
- **Instructors.** In terms that are not synthetic, a section instructor whose name equals
  a grade label, after Unicode compatibility normalization and ignoring letter case and
  spacing, gets a link to that label's grades. Grade files can spell one name in different
  case, so the link covers every such label and the grade history names the semesters of
  each. Both say that the match is by name only and the records may belong to a different
  person. A team-taught label never matches one of its instructors, similar spellings such
  as an added initial never match, and the demo's fictional instructors are never matched.
  Nothing is stored or merged. Otherwise the student picks a historical instructor label
  for each semester. The planner links to a Rate My Professors search by name and does not
  scrape rating sites.
- **Enrollment.** The planner never enrolls a student or changes a university record.
  Students check each option in myUNT and register there.
