# Design

This page explains how the parts of the planner fit together, how schedules are found and
where the data comes from. The [API reference](api.md), [course and grade data](data.md),
[extension guide](extension.md), [deployment guide](deployment.md) and
[benchmarks](../benchmarks/README.md) give the details.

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
workbook against their SHA-256 digests and stores per-section counts with their source.
The API and both interfaces group results by source, grading convention and semester.
[data.md](data.md) describes the exclusions and instructor labels.

**API.** The service only reads the database. Course searches and offering loads run in
read-only transactions. Invalid parameters return `application/problem+json`, and an
unreachable database returns 503. The two schedule endpoints share one solver.
`/schedules/generate` loads the requested offerings from the database.
`/schedules/preview` builds anonymous courses from the request itself and reads no table.
Request bodies are capped at 256 KiB, and per-client and global limits bound the solver's
work.

**Planner.** The planner keeps each term's plan in `localStorage` and asks for new
schedules as the plan changes. For a catalog term it calls the search, batch and generate
endpoints. For a term saved from myUNT it filters the saved courses in the browser and
calls the preview endpoint. In development Vite serves it and forwards `/api` to the
service on the port in `API_PORT`, 8080 by default. The Docker image builds it into the
Spring Boot jar, so one process serves both.

**Extension capture and preview.** The content script reads the visible class options on
the public class search page and stores them only when the student selects
**Save options**. The background worker checks each listing's shape and limits before it
stores it, and only extension pages can read the storage. The planner bundled in the
extension reads the saved listings, groups them by term and maps each section to a number
that exists only in that request. Preview requests carry no course codes, class numbers,
names, rooms or calendar dates. The same planner also lists the API's catalog terms, and
for those it sends the same search, batch and generate requests as the web planner.
[Privacy](privacy.md) lists exactly what is sent.

## Scheduling

A schedule picks one option for every requested course so that no two meetings overlap on
a date both are held. Meetings at two different known campuses also need the travel buffer
between them.

1. **Eligibility.** Each course's options are filtered by pins, exclusions, unconfirmed
   times, the open-seats setting, blocked times and conflicts inside the option. If a course
   has no option left, the response names the course and the rules that removed its options.
2. **Scoring.** A plan's penalty always counts minutes outside the preferred hours and
   courses that miss an attainable preferred instructor. Gap minutes, days on campus,
   campus changes and minutes of daily span beyond eight hours count when enabled. Plans
   sort by their exact, unrounded penalty total and then by course and class numbers, so the
   order is deterministic. Meetings held for part of the term make weeks differ, so the term
   is split into date periods and each weekday of each period is scored. A period's score on
   a weekday is weighted by its share of the term's dates on that weekday. A plan's penalty
   and measures are the resulting weekly averages, except its longest day, which is the
   longest in any period. A meeting held on every date of its weekday therefore counts fully
   however other sections divide the term. The [API reference](api.md#generate-schedules)
   gives the weights and periods.
3. **Search.** The solver runs a depth-first branch-and-bound search. Options with the same
   meeting times, dates and instructor match become one branch. Courses with fewer options
   come first. A precomputed conflict table removes options that clash with the choices so
   far, and a branch stops as soon as a later course has no compatible option left.
4. **Bounds.** Every branch carries a lower bound on the penalty of any plan it can still
   produce. Time outside the preferred hours and a missed preferred instructor are exact
   per option. The number of days, campus changes and long-day minutes can only grow as
   meetings are added, so their running totals are also lower bounds. Gap minutes can fall
   when another course fills a gap, so they never bound a branch. A branch is skipped when
   its bound cannot beat the plans already kept. Bounds are weighted by period and weekday
   like the final score. Because no bound overestimates, pruning never discards one of the
   best plans.
5. **Budget.** A request may try at most 1,000,000 options. When a search reaches that
   budget, the response sets `truncated`, its plans are provisional, and an empty result
   does not prove that no schedule exists. Requests are limited to ten courses and 480
   eligible options.
6. **Explanations.** When no plan exists, the solver looks for a small set of courses that
   cannot be combined and says whether the travel buffer is the cause.

**Enumeration oracle.** Tests also run a baseline that enumerates every combination
without pruning and scores it with the same ranking code.
[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
requires the optimized solver to return exactly the same ordered plans, scores and reasons
on 464 seeded synthetic inputs and, with each plan's unrounded total, on 300 more with
part-of-term meetings.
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
  Spring 2019 is excluded pending verification. Instructor names are labels from
  the source, not identities, and a renumbered course shows no history from its old code.
  Past grades do not predict a future section.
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
