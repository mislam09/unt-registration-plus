# Design

This page explains how the parts fit together, how the database is organized, how schedules are
found and the trade-offs behind them. The [API reference](api.md),
[course and grade data](data.md), [extension](extension.md) and
[benchmarks](../benchmarks/README.md) pages give the details.

## Components

| Path              | Role                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extension/`      | Manifest V3 Chrome extension: a content script for myUNT class search, a background worker and a popup. Its build also contains the planner.        |
| `frontend/`       | React and TypeScript planner built with Vite: courses, weekly calendar, comparisons and the registration list.                                      |
| `site/`           | The website's landing, privacy, legal and support pages.                                                                                            |
| `shared/`         | TypeScript types, the API client, grade averages, validation of saved listings and the mapping of saved listings to anonymous requests.             |
| `backend/`        | Spring Boot service on Java 21. Serves the API and the website, reads PostgreSQL through JDBC and runs the schedule search. Flyway owns the schema. |
| `ingestion/`      | Python package `planner_etl`. Validates catalog snapshots and grade files and imports them in transactions.                                         |
| `infrastructure/` | Production configuration and deployment scripts.                                                                                                    |

```text
myUNT class page ─▶ content script ─▶ extension storage ─▶ planner (extension)
                          │                                     │
                          │   course codes, instructor names,   │
                          │   and schedule requests that hold   │
                          │   neither                           │
                          └──────────────────┬──────────────────┘
                                             ▼
                                      Spring Boot API ◀──▶ planner (website)
                                             ▲
catalog snapshot ──┐                         │
grade files ───────┴─▶ planner_etl ─▶ PostgreSQL
```

## Main decisions

**Read the page the student has open.** UNT publishes current classes through myUNT's search
pages. The extension reads the options a student is already looking at and saves those the student
chooses, so it needs no account, no crawler and no copy of the schedule on a server. The cost is
that a saved listing is as current as its saved date, which the planner shows. The website's planner
has no page to read, so it uses a dated [snapshot](data.md#catalog-snapshots) of the courses that most
students take.

**Show grades where classes are chosen.** Search results, class options and the planner show the
averages of a course and its instructors as soon as they open. One request adds up the grades of
every listed course, because myUNT lists up to 50 at once, and the browser derives the averages
from the counts, so that every view calculates them alike.

**Keep saved classes off the server.** The planner turns saved listings into numbered groups and
meeting times before it asks for schedules, and maps the answer back in the browser. The API ranks
schedules from a request that does not say which courses they are for.
[privacy.md](privacy.md#what-is-sent-to-the-api) lists what a request holds.

**One solver for both routes.** `/schedules/generate` loads a catalog term from the database, and
`/schedules/preview` builds unnamed courses from the request. Both run the same search, so one set
of solver tests covers both.

**Search on the server.** The solver is one Java implementation with limits on its work, and
installed extensions get improvements to it without an update. The cost is a network request for
each change and the [limits](#sharing-the-server) that keep one client from using every processor.

**Import in whole snapshots.** A catalog import replaces a term, and a grade import replaces the
semesters its files cover, each in one transaction. A failed import leaves the earlier data in
place, and a repeated one changes nothing. Reads run in read-only repeatable-read transactions, so
an answer never mixes two imports.

**Separate the schema owner from the service.** The API applies migrations at startup in
development. In production a one-time step migrates, and the service runs as a role that can only
read.

**Keep one API version for installed copies.** Chrome updates extensions on its own schedule, so
an installed copy can be older than the service. `/api/v1` only gains optional fields, and `/meta`
can tell an old copy to update.

## Planner state

The planner keeps each term's plan in the browser and asks for new schedules as the plan changes.
A schedule stays paired with the course details and busy times it was made from. During an
update the registration list is disabled, and an open registration or comparison dialog closes,
also when the change comes from another tab. A temporary failure keeps the last schedules on
screen with a message. An answer that refuses the request (400, 413 or 422) clears them until a new
search succeeds.

The service does not read grades when it ranks. Among schedules that leave out as many optional
courses and have the same [penalty](#finding-schedules), the planner puts the one with the highest
instructor average first.

## Database schema

Flyway migrations in
[backend/src/main/resources/db/migration](../backend/src/main/resources/db/migration) define the
schema. `planner_etl` writes the rows and the API reads them.

| Table                | Key                                                       | Contents                                                                                                             |
| -------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `source`             | `id`                                                      | Label, kind and optional URL of a data source.                                                                       |
| `import_batch`       | generated `id`                                            | One import: SHA-256 checksum, collection date, import time and record count. A source cannot repeat a checksum.      |
| `term`               | `id`                                                      | Label, start and end dates, the batch that imported it, and optionally its scope and example schedule.               |
| `course`             | `code`                                                    | Subject and number. Terms and grade history share these rows.                                                        |
| `offering`           | `term_id`, `course_code`                                  | A course in one term: title, credits or credit range, description and requisites.                                    |
| `section`            | `term_id`, `class_number`                                 | Section number, component, mode, status, seats, capacity and timing (`scheduled`, `async`, `arranged` or `unknown`). |
| `section_dates`      | `term_id`, `class_number`                                 | The first and last day of a section held during part of the term, also of one without meetings.                      |
| `meeting`            | `term_id`, `class_number`, `day`, `start_min`, `starts`   | ISO weekday, start and end in minutes from midnight, campus, room and optional dates.                                |
| `instructor`         | `id`                                                      | Name.                                                                                                                |
| `section_instructor` | `term_id`, `class_number`, `instructor_id`                | The instructors of each section.                                                                                     |
| `option_member`      | `term_id`, `course_code`, `option_number`, `class_number` | The class numbers that make up each option of a course.                                                              |
| `distribution`       | generated `id`                                            | One section's grade record: semester, course, section, session, instructor label and grading convention.             |
| `grade_count`        | `distribution_id`, `grade`                                | A positive count for one grade code, stored as released.                                                             |
| `grade_coverage`     | `batch_id`, `period`, `course_code`, `status`             | For one course and semester, the sections shown or left out for one reason.                                          |

Options are stored as given because one lecture can pair with several labs, and section numbers do
not show which pairs are valid. `option_member` references a section through its course as well,
so an option cannot combine classes of different courses. Constraints also keep seats within
capacity, meeting dates in order and credit ranges valid, so the database refuses such a row even
if validation misses it.

A class that meets only on some dates, such as three Saturdays, has a meeting for each of them, so
the first date is part of the key of `meeting`. The dates of sections and meetings may lie outside
those of the term, because UNT lists its winter session under the spring term.

Pending migrations run in one transaction, and a failure applies none of them.

## Finding schedules

A schedule picks one option for every required course and for each optional course it includes, so
that no two meetings overlap on a date when both are held. Meetings at two different known
campuses also need the travel buffer between them.

1. **Rules.** Pins, exclusions, unknown times, the open-seats setting, busy times and conflicts
   inside an option remove options first. If a required course has none left, the answer
   names the course and the rules that removed them. An optional course gains one more option:
   leaving it out.
2. **Ranking.** Plans sort by how many optional courses they leave out, then by a penalty, then by
   course and class numbers, so the order never varies. The planner then puts those with the same
   penalty [in the order of their instructor averages](#planner-state). The penalty counts minutes outside the
   preferred hours, missed preferred instructors and, when enabled, gaps, class days, campus
   changes and days longer than eight hours. The [API reference](api.md#ranking) gives the
   weights.
3. **Part-of-term meetings.** Eight-week sessions make weeks differ. The term is split into date
   periods, each weekday of each period is scored, and the scores are weighted by the period's
   share of the term's dates on that weekday. A class that meets all term counts the same however
   other sections divide it.
4. **Search.** A depth-first branch-and-bound search tries courses with fewer options first.
   Options with the same times, dates and instructor match become one branch. A precomputed
   conflict table removes options that clash with the choices so far, and a branch stops as soon
   as a later course has nothing left.
5. **Bounds.** Each branch has a lower bound on the penalty of any plan it can still produce.
   Class days, campus changes and long-day minutes only grow as meetings are added, so their
   running totals are bounds. Another class can fill a gap, so gap minutes count only as far as the
   courses still to come cannot fill them. A branch is skipped when its bound cannot beat the plans
   already kept, which never discards one of the best plans.
6. **Budget.** A search tries at most 1,000,000 options and completes at most 200,000 plans,
   within one second by default. A search that reaches a limit returns the best plans found so far
   and sets `truncated`.
7. **Explanations.** When no plan exists, the solver looks for a small set of required courses
   that cannot be combined and says whether the travel buffer is the cause.

### How the search is checked

Tests also run a baseline that enumerates every combination without pruning and scores it with the
same ranking code.
[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
requires the solver to return exactly the same plans, scores and reasons on hundreds of generated
inputs, including part-of-term meetings and optional courses.
[SchedulerTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerTest.java) and
[PartTermTest](../backend/src/test/java/dev/untplanner/schedule/PartTermTest.java) check the
running totals against the final score after random placements, because a bound that is too high
would prune the best plan. [Benchmarks](../benchmarks/README.md) report how much the bounds save.

## Sharing the server

The API is public and has no accounts, and one search can use a processor for up to a second. The
limits below let students behind one campus address work normally, while a client that sends
costly searches mainly slows itself. The [API reference](api.md#request-limits) gives the numbers
and settings.

- **Requests are counted per address.** An address may send a burst, then a steady rate. IPv6
  addresses in one /64 network count as one client, because one home or phone holds a whole /64.
- **Search time costs extra requests.** Each 50 ms of search uses one more request from the same
  allowance, so cheap searches stay cheap and expensive ones slow down their sender.
- **Searches run in slots.** There is one slot per processor and at least two. One address can
  never hold all of them, and waiting requests are served in the order they arrived.
- **One slot is kept for ordinary use.** An address that recently ran long searches is marked as
  charged for a minute and shares the other slots with others like it. A search that reaches the
  last slot while the others are busy stops after 50 ms and says so, which frees the slot quickly.
- **Networks are watched as well as addresses.** A subscriber can hold many /64 networks. When
  sixteen in one /48 have been charged within a minute, the whole /48 counts as charged. The
  threshold is high because a campus or provider can also place many people in one /48, and they
  share the effect.
- **Refusals are cheap.** A request that would be refused at once gets its 429 before its body is
  read, and at most an eighth of the request threads may wait for one address pool.
- **Grades are added up once.** A summary covers up to 50 courses and an answer about instructors up
  to 20 names, and adding up all their sections takes the server far longer than reading them back.
  It keeps each result in memory until the next import, so such a request costs less than the
  records of one large course, and the allowance counts it like any other.

Catalog and grade reads have a separate allowance, so browsing never uses up schedule requests.
Health checks are not limited and ask the database at most once a second. All of this state is in
memory, for the 4,096 addresses seen most recently by default, and is lost on restart. That suits
a single server; several servers would each count separately.
