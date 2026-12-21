# UNT Registration Plus

An independent course planner for University of North Texas students. The planner helps
students compare meeting times, linked sections and campus travel before registering
through myUNT. It does not perform enrollment, modify university records or request a
student login. [Privacy](docs/privacy.md) lists what it stores and sends, and
[design](docs/design.md) explains how it works. The planner is not deployed. See
[project status](#project-status).

This project is unaffiliated with the University of North Texas.

## Overview

- **Search a term** by course code, title, class number or instructor, filtered by subject,
  meeting day and time, campus, instruction mode, credits and availability.
- **Generate ranked schedules** from saved courses: up to five conflict-free plans that keep
  linked lectures and labs together, respect pinned and excluded classes, optional courses,
  blocked times, travel time between campuses and, unless turned off, open seats, and weigh
  preferred hours and instructors, gaps, class days, campus changes and long days.
- **Plan part-of-term and variable-credit courses**: eight-week sessions conflict only on
  dates they share, and variable credits appear as ranges.
- **See grade history**, when imported, from University of North Texas grade records released
  under the Texas Public Information Act for terms in 2017–18 and 2023–25, with each record's
  source.
- **Save listings from myUNT** with a Chrome extension that copies the visible public class
  options on request and opens them in the planner. Schedules for them send the API
  anonymous meeting times instead of course codes, class numbers or instructor names.
- **Export** the registration list of class numbers, or the chosen schedule as a calendar
  file.

Built with a React 19 and TypeScript planner, a Manifest V3 Chrome extension, a Java 21 and
Spring Boot 4 API, PostgreSQL with Flyway migrations, a Python 3.13 importer, Docker Compose
and Caddy, with deployment files for AWS EC2 and RDS ([components](docs/design.md#components)).

![The planner's weekly calendar with a generated schedule for the synthetic Spring 2027 demo term. The term menu reads Spring 2027 · Demo, and the course list is marked as a demo catalog of fictional classes and seats.](docs/images/planner-week.png)

![The extension's panel on a test fixture of the public myUNT class options page, under a note that names the page as a test fixture with synthetic sections. The panel offers Save 3 options, Grade history and Open planner and shows the course's 3 credits and a synthetic grade summary.](docs/images/extension-panel.png)

## Prerequisites

- Docker with Compose v2 or later for PostgreSQL and the packaged demo. The demo needs
  nothing else. When Docker runs in a virtual machine, as with Colima or Docker Desktop,
  keep the checkout in a directory that the machine shares. With Colima, which shares only
  the home directory by default, bind mounts from other directories such as
  `-v "$PWD/raw:/data:ro"` arrive empty, and the
  [deployment rehearsal](docs/deployment.md#local-rehearsal) stops when its PostgreSQL
  container exits at startup.
- Java 21 for the backend. The Maven wrapper downloads Maven. On macOS with Homebrew,
  `brew install openjdk@21 libpq` installs it and the PostgreSQL client, and
  `. scripts/env.sh` puts both on the current shell's path. The JDK is keg-only, so
  `/usr/bin/java` does not find it until then.
- Node.js 22.12 or later with npm for the planner, the extension and the browser tests.
- Python 3.13 for the ingestion pipeline.
- Chrome 120 or later to load the extension. The browser tests use Playwright's Chromium.

## Run the demo

Start Docker. If ports 8080 or 5437 are taken, or another checkout of this project already
uses Compose on this machine, first copy [.env.example](.env.example) to `.env` and set a
unique `COMPOSE_PROJECT_NAME` and free ports, as explained below. From the repository root,
run

```sh
docker compose build app ingest
docker compose up -d --wait app
docker compose run --rm ingest demo
```

Open [the planner](http://127.0.0.1:8080). The sample term has 12 courses and 37 fictional
sections, including first- and second-half eight-week sections of PSYC 1630. PHYS 1710
offers a variable 3–4 credits. To add [historical grade distributions](docs/data.md), run
`docker compose run --rm ingest grades --release all`. This optional import downloads two
2017–18 CSVs from a pinned commit of the
[UNT Grade Distributions](https://github.com/jeffw16/unt-grade-distributions/tree/83dfcbae8a8fd0810584264149ebf99a22f258a7/static)
repository and a 2023–25 workbook from the copy that Grades LLC hosts for
[its public information request](https://foia.grades.llc/schools/unt/requests/2e79c251).
All three are University of North Texas records released under the Texas Public
Information Act. A course's grade history then shows each semester or all semesters
combined, with codes outside UNT's grading list such as WA grouped under Other, and says how
many sections of five or more it leaves out and why.
The [extension guide](docs/extension.md) covers saving real course options from myUNT.

The application and PostgreSQL bind to loopback, by default on ports 8080 and 5437. To
change the ports or the password, copy [.env.example](.env.example) to `.env` in the
repository root and edit `.env` before the database volume is first created. Compose reads
`.env`, not the example. With another `API_PORT` the packaged app is at
`http://127.0.0.1:API_PORT`, so replace 8080 in the links and commands below. Maven, the
jar, the importer and the development server read only the process environment, so export
changed values in the shell that runs them as well (`set -a; . ./.env; set +a`). This also
exports `API_PORT`, which the development server under [Browser planner](#browser-planner)
uses as the API's port, while the jar listens on `PORT`. It exports `COMPOSE_PROJECT_NAME`
too, which then names every Compose project started from that shell without `-p`.

Containers and the database volume belong to the Compose project, not to the checkout. The
project is `unt-planner` unless `COMPOSE_PROJECT_NAME` in the shell or in `.env` names
another, and the commands below, `./scripts/test-db.sh` and `docker compose exec` act on
that project. A second checkout on the same machine therefore needs its own
`COMPOSE_PROJECT_NAME` in its `.env`, as well as free ports. Otherwise it shares the first
checkout's containers, images and database: starting it with other ports recreates the
first checkout's containers, the commands under [Stop and clean up](#stop-and-clean-up) stop
or remove them, and the last of those commands also deletes the shared volume and images. A
new name starts with an empty database volume.

### Stop and clean up

Run these from the repository root. Their effects below were checked with Docker Compose
5.8.1.

- `docker compose --profile app stop`, or `docker compose stop app db`, stops the packaged
  app and PostgreSQL and keeps the containers and data. Start them again with
  `docker compose up -d --wait app`.
- `docker compose stop app` stops only the packaged app, which frees its port for the Java
  server under [Local development](#local-development) while PostgreSQL keeps running.
- `docker compose stop` stops only PostgreSQL. The app belongs to the `app` profile, so it
  keeps running and reports the catalog as unavailable.
- `docker compose --profile app down` removes the containers and network. The database
  volume and the built images remain.
- `docker compose --profile app --profile tools down --volumes --rmi local` removes the
  containers, the database volume and the `app` and `ingest` images built from this
  repository. Images pulled from a registry, such as `postgres:17-alpine`, remain.

Stop the packaged app with `docker compose stop app` before running the Java server on the
same port, or give the server another `PORT`.

## Local development

Use Java 21 and Docker with Compose. On Apple Silicon with Homebrew, `. scripts/env.sh`
adds the keg-only JDK and PostgreSQL client to the current shell. Start your Docker engine
first (`colima start` if using Colima). If you created `.env`, export it first by running
`set -a; . ./.env; set +a` from the repository root in the same shell, and repeat both
commands in every new shell. `./scripts/test-db.sh` reads `.env` through Compose, but Maven,
the jar and the Python tests read only the environment. Without the export they connect to
port 5437 with the default password, whatever `.env` sets, which on a machine with another
checkout can be that checkout's database.

```sh
./scripts/test-db.sh
cd backend
./mvnw verify
java -jar target/planner-1.jar
```

`./scripts/test-db.sh` starts the Compose PostgreSQL and creates the `planner_test`
database. The jar serves the API on `127.0.0.1:8080`. Set `PORT` to use another port, as
in `PORT=8081 java -jar target/planner-1.jar`. Check `GET /api/v1/health` for database
readiness. This jar serves only the API and answers 404 at `/`, because only the Docker
build bundles the planner into it. For the planner in development, run `npm run dev` as
described under [Browser planner](#browser-planner). It forwards API requests to the port
in `API_PORT`, 8080 by default, so give it the jar's port, as in `API_PORT=8081 npm run dev`
for a jar started with `PORT=8081`.
Compose exposes PostgreSQL on loopback port `DB_PORT`, 5437 by default. Flyway migrates
`planner` on startup and the tests use a separate `planner_test` database. Use
`docker compose stop` from the repository root to stop PostgreSQL without removing your
data.

### Formatting and lint

After `npm ci`, `npm run format` formats the TypeScript, CSS, HTML, JSON, YAML and Markdown
files with Prettier, and `npm run format:check` lists the files it would change. Both act on
the files that Git tracks or would add, so ignored local files stay untouched, and
`.prettierignore` leaves out data written by the benchmark scripts, the lockfile and build
output. Code blocks in Markdown keep their layout, so examples can show API responses byte
for byte.

Ruff, installed in the ingestion environment described under [Course data](#course-data),
lints and formats the Python code. Run `ruff check .` and `ruff format --check .` from the
repository root in the activated environment. They cover the ingestion package with the
settings in `ingestion/pyproject.toml`, and `benchmarks/catalog.py` and
`infrastructure/aws/scram-verifier.py` with the same settings in `ruff.toml`.

## Course data

The ingestion database tests use the `planner_test` database that `./scripts/test-db.sh`
creates and `./mvnw verify` migrates (see Local development). They run inside rolled-back
transactions and are skipped with a message when that database or its schema is missing.
The imports write to `planner`, so start the API first to apply migrations. Connection
settings come from `DATABASE_URL`, or from `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and
`POSTGRES_PASSWORD`, so export `.env` as under Local development if you created one. From
the repository root, run

```sh
cd ingestion
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest
python -m planner_etl demo
```

Install from the requirement files, which pin every package with the hashes of its published
files. `ingestion/pyproject.toml` repeats the runtime pins without hashes for tools that read
project metadata, and a test keeps the two lists equal.

The tests replace the database name with `PLANNER_TEST_DB`, which defaults to
`planner_test`. Another database must be created and migrated before pytest uses it. With
the Compose database running, run these commands from the repository root, replacing `NAME`.
The backend tests apply the migrations to that database as they start.

```sh
docker compose exec -T db createdb -U planner NAME
cd backend
./mvnw verify -Dspring.datasource.url=jdbc:postgresql://127.0.0.1:${DB_PORT:-5437}/NAME
```

Then run `PLANNER_TEST_DB=NAME python -m pytest` from `ingestion` in the activated
environment.

The demo contains fictional sections, instructors and seat counts. To inspect the complete
input format, run `python -m planner_etl example`. Check an authorized snapshot with
`python -m planner_etl catalog path/to/term.json --validate-only`. Remove the last flag
to import. A new snapshot replaces the entire term in one transaction. Importing the
snapshot a term already holds changes nothing, and an earlier snapshot with the same
collection date can be restored. Snapshots collected before the current one are refused.
A source keeps the label, kind and URL of its first import, and a term keeps its first
source, so give each source a URL that stays valid across terms. Each option lists the
class numbers that must be taken together. Meetings use ISO weekdays (Monday is 1) and
local minutes from midnight. Placeholder instructors such as Staff or TBA are dropped.

A course with variable credits, such as independent study listed as 1 - 6 units, gives its
lowest count in `credits` and its highest in `credits_max`. Both range from 0 to 30 with at
most one decimal place, and `credits_max` must not be below `credits`. A `credits_max` equal
to `credits`, or an omitted one, means fixed credits and is stored as null, so such a
snapshot keeps the checksum it had without the field.

A meeting held for only part of the term, such as an eight-week session, gives inclusive
`starts` and `ends` dates in `YYYY-MM-DD` form. Give both or neither. They must be
ordered, lie within the term and include at least one date on the meeting's weekday;
errors name the class number. Omitted dates, or dates equal to the term's, mean the whole
term and are stored as null, so a snapshot that repeats the term's dates imports as the
same snapshot. A section's meetings on one weekday must not overlap, even in different
date ranges. Schedule generation reports a conflict only between meetings held on a shared
date and averages plan scores over the term, as the
[API reference](docs/api.md#generate-schedules) describes.

The `demo`, `catalog` and `grades` commands print a JSON summary on stdout, and `example`
prints the input format. Progress and errors go to stderr. A catalog summary counts
courses, sections, meetings and instructors, along with sections that lack an instructor,
seat counts or known timing and meetings without a location. After an import it also
counts the sections added, removed or changed since the term's previous snapshot. A
section counts as changed when its course, the course's credits or credit range, number,
component, mode, status, seats, capacity, timing, meetings (including their dates) or
instructor IDs differ, so a credit change counts every section of that course. Changes that
touch only a course's title, description, requisites or options, or an instructor's name,
are not counted.

See the [API reference](docs/api.md) for filters and examples.

## Browser planner

With the API and demo data available, use Node.js 22.12 or later and npm from the
repository root.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open [the planner](http://127.0.0.1:5173). The development server forwards `/api` to
`http://127.0.0.1:$API_PORT`, or `http://127.0.0.1:8080` when `API_PORT` is unset or empty.
It reads `API_PORT` from the process environment, not from `.env`, so export the value
Compose uses for the packaged app, or set it to the jar's `PORT`. A value that is not a port
number from 1 to 65535 stops `npm run dev`, `npm test` and `npm run build` with
`API_PORT must be a port number from 1 to 65535`. Choose the development server's own port
with `npm run dev -- --port 5180`. The port is strict, so the server exits instead of
moving to another port when it is taken.

The demo starts with a four-course example. Select **Start empty** to build a new plan.
Add courses, inspect compatible sections and pin or exclude individual classes. The
planner generates up to five ranked schedules as you edit. Compare alternatives and export
the registration list from the selected option. Schedules include every saved course
unless you mark it **Optional** under **Saved**, which you can do once more than one course
is saved. Plans may then leave that course out, and those that leave out fewer optional
courses come first. Above the calendar, the planner names the optional courses the shown
plan leaves out and why any has no eligible section, and the course and credit counts
cover only the courses it schedules. The comparison lists them for each option. Meetings
that run for only part of the term, such as eight-week sessions, show their dates in the
calendar, list, course details, comparison and registration list. Calendar exports repeat
each meeting through its own dates. Sessions in different parts of the term can meet at the
same time, and the calendar shows them in side-by-side lanes with their dates and seat
status, or only the course code when a meeting is too short; selecting one opens its course
details. A week too wide for the window scrolls sideways with its times kept in view, and on
wider screens a fade marks each edge beyond which days are hidden. The class-day count above
the calendar includes every weekday with a meeting in any part of the term. When the shown plan includes part-of-term meetings, the summary bar,
which wide windows show beside the option arrows, notes that its gap and campus-change
figures are averaged over the term's weeks. When any compared plan includes them, the
comparison notes that penalties and figures are averaged and that the longest day is the
longest in any week. A variable-credit course shows its range, such as 1–6 credits, and the
plan's credit total becomes a range when it includes one.

Run `npm test` for unit tests and `npm run build` for a type-checked production bundle in
`dist/web` and the extension in `dist/extension`. `npm run test:e2e` runs the Chromium
suite. Build first, because the extension tests load `dist/extension` and
`e2e/policy.spec.ts` serves `dist/web` under the content security policy that the API
sends. That test fails if a file under `frontend` or `shared`, other than a unit test,
changed after the build, checks that the policy blocks an injected style element, and fails
on any other violation. The suite expects the API with the original demo data.
Without `PLANNER_TEST_PORT` it starts `npm run dev` on port 5173, or reuses a server
already listening there. Set `PLANNER_TEST_PORT` to test a server that is already running
on another port instead, such as a development server started with `--port`. The extension
tests ignore it and call the API built into `dist/extension`, `http://127.0.0.1:8080/api/v1`
by default. When the API runs on another port, build with
`VITE_API_BASE=http://127.0.0.1:PORT/api/v1 npm run build` before `npm run test:e2e`. To
test the production bundle in the packaged app, run
`PLANNER_TEST_PORT=${API_PORT:-8080} npm run test:e2e -- e2e/planner.spec.ts`. See
[benchmarks](benchmarks/README.md) for the solver comparison, import and HTTP workloads.

`npm run screenshots` redraws the images above in `docs/images` from the demo term and an
extension test fixture with synthetic grades. Run it like `npm run test:e2e`, after
`npm run build` and with the original demo data. `e2e/screenshots.spec.ts` skips its tests
unless `SCREENSHOTS=1`, which the script sets, so the suite lists them as skipped.

The colors that the planner, the popup and the panel on myUNT share are in
[shared/colors.css](shared/colors.css). After changing the accent there, change it in
`frontend/index.html` and `frontend/public/mark.svg` too, which `npm test` checks, and run
`npm run icons` to redraw the extension's icons.

## Chrome extension

The same build produces `dist/extension`. Load it unpacked in Chrome to save linked
options directly from public myUNT class search. The build calls the API at
`http://127.0.0.1:8080/api/v1`. For an API on another port, build with
`VITE_API_BASE=http://127.0.0.1:PORT/api/v1 npm run build`. See the
[extension guide](docs/extension.md) for installation, supported pages, storage,
privacy and verification.

## Deployment

[docs/deployment.md](docs/deployment.md) describes the production layout: the planner
container behind Caddy on EC2, PostgreSQL on RDS with certificate-verified TLS, and
separate owner, read-only and import database roles. `infrastructure/aws/verify-local.sh`
rehearses that deployment on one machine. It needs Docker Engine 27 or later, `python3`,
`openssl` and `curl`, publishes Caddy on loopback ports 18443 and 18480 unless
`VERIFY_HTTPS_PORT` and `VERIFY_HTTP_PORT` choose others, and names its disposable Compose
project after `VERIFY_PROJECT`, `planner-deploy-verify` by default, plus a random suffix.
The [local rehearsal](docs/deployment.md#local-rehearsal) describes what it checks. No AWS
resources have been created, so the parts that the rehearsal stands in for or skips, such
as Let's Encrypt certificates, RDS, SSM Parameter Store and the instance role, have never
run.

## Project status

The planner is not deployed. It runs on a developer's machine with a synthetic demo
catalog, historical grades and listings that students save from public myUNT pages.

### Verified

No continuous integration runs these checks. They rest on local runs of the commands and
tests that each entry names. The last full local run, at `f84344c` on 2026-12-21, passed
`./mvnw verify` with 543 tests, of which the 2 opt-in benchmark tests were skipped,
`python -m pytest` with 150 tests, `npm test` with 195 tests, `npm run build`,
`npm run test:e2e` with 84 tests and the opt-in live myUNT test and the two screenshot
captures skipped, and the deployment rehearsal `infrastructure/aws/verify-local.sh`. The
rehearsal passed again at `6cc9b17`, from a shell that had exported `.env`. At `0d2176d`,
`npm run test:e2e` again passed 84 tests, and the packaged demo, built and run with its
default limits, passed all 63 planner tests. Since then the application has changed only in
the name it shows, the popup's note that it is independent of UNT and its package metadata.
With those changes, at `5e49052`, `npm test` passed 196 tests and `npm run test:e2e` 86,
with the same three skipped.

- **Packaged demo.** The commands under [Run the demo](#run-the-demo) build and start the
  planner and import the demo term.
  `PLANNER_TEST_PORT=8080 npm run test:e2e -- e2e/planner.spec.ts` runs the planner tests
  against that production bundle, with its Content Security Policy and default limits.
- **Catalog API.** Search filters, course details and batches, grade history and coverage,
  health checks and problem details for invalid input and database outages: `CatalogTest`
  and `DatabaseTest` in `./mvnw verify`. `GradeSnapshotTest` checks that a grade response
  reads its records and coverage from one snapshot while an import commits between them.
  `HealthControllerTest` checks that health checks ask the database at most once a second.
  `HttpContractTest` covers request size limits, malformed and excess query parameters,
  405 responses that do not repeat the method, response headers and the absence of client
  addresses, query strings, bodies and methods from the log for rejected requests.
  `CatalogLimitsTest`, `DefaultCatalogLimitsTest` and `ForwardedCatalogClientTest` cover
  the per-address limit on every read endpoint, separate from the scheduling limits, with
  forwarded and IPv6 clients, unlimited health checks, the 429 response and its headers,
  and the startup checks on its settings.
- **Database schema.** Flyway migrations V1–V5 create the normalized schema described in
  [design](docs/design.md#database-schema), and `./mvnw verify` applies them to
  `planner_test` before its database tests run. `DatabaseTest` checks that an option cannot
  pair sections of different courses, that meeting dates are both set or both null and in
  order, that a section keeps one meeting per weekday and start time across date ranges,
  and the limits on credit ranges. `SchemaMigrationTest` applies the migrations to an empty
  schema through the `migrate` command, checks that validate mode refuses a partly migrated
  one and that every table takes the owner's default privileges. `GradeSourceMigrationTest`
  checks V4 on rows stored under V3, and `GradeCoverageMigrationTest` checks the grade codes
  V5 admits, that coverage has no status for sections under five and refuses a row whose
  enrollment is under five, and that only rows for sections without grades withhold their
  enrollment. The importer keeps sections under five out of every count by checking their
  size before any other reason: `test_grades.py`.
  `test_database.py` in `python -m pytest` imports into the migrated schema and checks that
  a row the schema rejects leaves the previous snapshot in place.
- **Schedule search.** The optimized solver returns the same ordered plans, scores and
  explanations as exhaustive enumeration on 464 seeded synthetic inputs and on 300 more
  with part-of-term meetings, and on 740 of them with some courses optional, where both
  also match the best plans of every subset of the optional courses solved as required
  (`SchedulerComparisonTest`). `OptionalCoursesTest` covers leaving out optional courses
  that cannot fit or have no eligible option, the reasons reported for the latter, ranking
  plans with more of them first whatever their penalty, and explanations that name only
  required courses.
  `SchedulerTest` covers conflict rules, the documented weights, including those for
  preferred hours and instructors, bound totals, truncation and explanations, and
  `PartTermTest` covers conflicts by date, scores weighted by each weekday's dates, which
  other sections' date ranges leave unchanged, and spans taken from meeting dates.
  `SearchLimitsTest` stops crafted searches that no bound prunes within 100 ms of their
  time limit, including one whose options are costly to place and score, and checks that
  the limit also stops finding conflicts and explaining an empty result.
  `ScheduleApiTest`, `ClientLimitsTest`, `ForwardedClientTest`, `DefaultLimitsTest`,
  `ConfiguredLimitsTest` and `SolverSlotsTest` cover request validation, rate limits,
  waits for an address's earlier requests and for a slot within one deadline, tokens for
  search time added up per address, charges for a search of a whole unit and from
  search-time loads that drain per address, so that steady ordinary searches are never
  charged, charges for IPv6 /48 networks with sixteen charged /64 networks, the slot kept
  from charged addresses, which uncharged clients of a /48 with four or more charged /64
  networks take only when no client outside such a /48 waits for it, and the short searches
  run there and marked busy, requests charged while they wait, slots taken in the order
  requests arrived, the limit on requests waiting per address pool, refusals before a
  request body is read, solver slots and the startup checks on their settings. All run in
  `./mvnw verify`.
- **Catalog import.** Snapshot validation, transactional replacement, replays, change
  counts, meeting dates and variable credits: `test_catalog.py` and `test_database.py` in
  `python -m pytest`.
- **Grade import.** Exclusion rules and their order, codes kept as released, coverage per
  course and semester, instructor labels, replays and rule changes: `test_grades.py` and
  `test_database.py` in `python -m pytest`. Importing the pinned files with
  `python -m planner_etl grades --release all` gives the per-term counts in
  [data.md](docs/data.md), apart from sections under five, which its report counts per file.
- **Planner.** Search, course details with grade history by semester or across semesters,
  other codes and the sections each view leaves out, pins and exclusions, optional
  courses, unavailable times set in the preferences, undoing the removal of a saved course
  with its pins and exclusions, ranked comparisons, calendar and list views, part-of-term
  dates, variable credits, registration lists, calendar exports, persistence across reloads
  and tabs, recovery from failed requests, searches stopped by their limits or by a busy
  server, and basic axe accessibility checks: `e2e/planner.spec.ts` in
  `npm run test:e2e`, with unit tests in `npm test`. The production bundle runs under the
  API's content security policy without violations: `e2e/policy.spec.ts`.
- **Extension.** Capturing visible options from sanitized copies of public myUNT pages,
  expanded course details, section requirements, multi-line fields, seat states, skipped
  rows, storage validation, the grade summary with other codes, left-out sections and newer
  semesters that show no grades, opening the planner in the right term, schedules for saved
  listings through the anonymous preview endpoint (including sections in different halves of
  a term at the same time and optional courses), a preferred instructor that stays with the
  same section and name when a listing is saved again, the catalog requests for the demo
  term when nothing is saved and staying off unsupported pages: `e2e/extension.spec.ts` in
  `npm run test:e2e` after `npm run build`. Unit tests in `npm test` cover the parser, the
  building directory, messages and the preview payload.
- **Deployment configuration.** TLS-only PostgreSQL, least-privilege database roles
  created and rotated without sending their passwords to the server, HTTPS through Caddy,
  imports with the deployed settings, refusing to deploy while containers can reach an
  instance metadata service or cannot check it, and redeploying through `--revision`, the
  rollback command, without rebuilding, both the revision just built and an image without
  the `migrate` command, which runs Flyway's migrate at startup as the read-only role and
  which `deploy.sh compose` refuses to run as the `migrate` service, and health checks that
  still answer while many clients send request bodies slowly, which the proxy drops after
  30 s.
  `infrastructure/aws/verify-local.sh` rehearses these on one machine. None of them has run
  on AWS, and [deployment](docs/deployment.md#local-rehearsal) lists the parts that the
  rehearsal does not cover. A failed migration run applies none of its pending migrations,
  leaves Flyway's history writable only by its owner and reports its own error even when a
  revocation fails: `SchemaMigrationTest` in `./mvnw verify`.
- **Performance.** The solver, import and HTTP measurements in
  [benchmarks](benchmarks/README.md) come from `SchedulerComparisonTest` with a report path
  and `./benchmarks/run.sh`. The solver tables and the import and HTTP figures were
  measured at `245ef6f` on 2026-12-21, the solver comparison and scaling tables with other
  work running on the machine.

### Awaiting external data or credentials

- **Current-semester catalog.** The importer accepts authorized snapshots, but no
  authorized feed of current UNT sections is available, so the API holds only the
  synthetic demo term. Real sections reach the planner only as listings students save.
- **Spring 2019 grades.** The upstream Spring 2019 entries match Fall 2018 once the term
  is dropped, so they stay excluded until they are independently verified.
- **AWS deployment.** Creating the resources needs an AWS account and approval of their
  cost.
- **Signed-in myUNT pages.** The extension is verified only on public, signed-out pages.
  Checking signed-in pages needs a student's own session, and the project never automates
  signing in to myUNT or acting in a student's account.
- **Grade history across renumbered courses.** Following a course across renumbering needs
  a crosswalk from earlier to current UNT course codes. No public crosswalk has been found,
  so grades match only the code recorded at the time.

### Partial

- **Campuses in saved listings.** A [building directory](docs/extension.md#building-directory)
  from cited UNT sources maps room codes to Denton, Discovery Park, Frisco and Inspire
  Park. Rooms at other sites, such as Mean Green Village, and codes those sources do not
  list show “Campus unverified” and get no travel buffer.
- **Unconfirmed times.** TBA times and “None” outside the UNT Internet Course room are
  excluded from schedules rather than modeled.
- **Saved listing details.** Expand Course Information before saving to include credits
  and the description. Section requirements come only from the public tabs you open.
  A broad myUNT search can stop at 50 results.
- **Grade history.** Coverage varies across twelve terms in 2017–18 and 2023–25, and
  [data.md](docs/data.md#validation-and-coverage) counts the sections left out of each.
  Sections under five students are neither shown nor counted, and UNT's releases omit
  them (in 2017–18, those under four), so every count describes sections of five or more.
  Sections that list no grades are counted without their enrollment. A renumbered course
  shows no history from its earlier code.
- **Live myUNT pages.** The default tests use sanitized copies of public pages.
  `LIVE_MYUNT=1 npm run test:e2e -- e2e/extension.spec.ts -g signed-out` checks one course
  on the live site. It is opt-in and depends on the active term. It last passed on
  2026-12-21 against signed-out public class search, with the extension built from
  `f84344c`.

### Planned

Intended work that is not done yet.

- **Continuous integration.** None is set up. The checks under [Verified](#verified) run
  only on a developer's machine.
- **Public release review.** The repository stays private until its code, data sources and
  documentation have been reviewed for release.
- **Idle-machine solver timings.** The solver comparison and scaling tables are to be
  measured again on an otherwise idle machine, since other work ran while they were measured.

## Documentation

- [Design](docs/design.md): components, data flow, database schema, scheduling and data
  provenance.
- [Privacy](docs/privacy.md): what the planner, extension and API store, send and log.
- [API reference](docs/api.md), [course and grade data](docs/data.md),
  [extension guide](docs/extension.md) and [deployment](docs/deployment.md).
- [Dependency maintenance](docs/maintenance.md): pinned versions, advisory checks and updates.
- [Benchmarks](benchmarks/README.md): reproducible measurements.

## License

The project's original code is available under the [MIT License](LICENSE). Its dependencies
and any material it incorporates from others keep their own terms. The
[third-party notices](frontend/public/THIRD-PARTY-NOTICES.txt) cover the libraries and the
font bundled into the planner and the extension.
