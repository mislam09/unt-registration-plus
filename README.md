# UNT Course Planner

An independent course planner for University of North Texas students. The planner helps
students compare meeting times, linked sections and campus travel before registering
through myUNT. It does not perform enrollment, modify university records or request a
student login.

This project is unaffiliated with the University of North Texas.

## Run the demo

Start Docker with Compose v2 or later. From the repository root, run

```sh
docker compose build app ingest
docker compose up -d --wait app
docker compose run --rm ingest demo
```

Open [the planner](http://127.0.0.1:8080). The sample term has 12 courses and 37 fictional
sections, including first- and second-half eight-week sections of PSYC 1630, and PHYS 1710
offers a variable 3–4 credits. To add
[historical grade distributions](docs/data.md), run
`docker compose run --rm ingest grades`. This optional import downloads two public CSVs.
The [extension guide](docs/extension.md) covers saving real course options from myUNT.

The application and PostgreSQL bind to loopback. [.env.example](.env.example) lists the
Compose port and password settings; apply overrides before initializing the volume. Maven,
the jar and the importer read only the process environment, so export changed values in
the shell that runs them as well (`set -a; . ./.env; set +a`).
Use `docker compose --profile app down` to stop the services and keep the database
volume. Stop the packaged app before running the Java server on the same port.

## Local development

Use Java 21 and Docker with Compose. On Apple Silicon with Homebrew, `. scripts/env.sh`
adds the keg-only JDK and PostgreSQL client to the current shell. Start your Docker engine
first (`colima start` if using Colima).

```sh
./scripts/test-db.sh
cd backend
./mvnw verify
java -jar target/planner-0.1.0.jar
```

The API listens on `127.0.0.1:8080`. Check `GET /api/v1/health` for database readiness.
Compose exposes PostgreSQL on loopback port 5437. Flyway migrates `planner` on startup
and the tests use a separate `planner_test` database. Use `docker compose stop` from the
repository root to stop PostgreSQL without removing your data.

## Course data

The ingestion database tests use the `planner_test` database that `./scripts/test-db.sh`
creates and `./mvnw verify` migrates (see Local development). They run inside rolled-back
transactions and are skipped with a message when that database or its schema is missing.
The imports write to `planner`, so start the API first to apply migrations. Connection
settings come from `DATABASE_URL`, or from `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and
`POSTGRES_PASSWORD`. From the repository root, run

```sh
cd ingestion
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest
python -m planner_etl demo
```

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
date ranges. Schedule generation does not use these dates yet and treats every meeting
as weekly for the whole term.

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

Open [the planner](http://127.0.0.1:5173). The demo starts with a four-course example.
Select **Start empty** to build a new plan. Add courses, inspect compatible sections and
pin or exclude individual classes. The planner generates up to five ranked schedules as
you edit. Compare alternatives and export the registration list from the selected option.
Meetings that run for only part of the term, such as eight-week sessions, show their dates
in the calendar, list, course details, comparison and registration list. Calendar exports
repeat each meeting through its own dates. Schedule generation still treats every meeting
as weekly for the whole term. A variable-credit course shows its range, such as 1–6
credits, and the plan's credit total becomes a range when it includes one.

Run `npm test` for unit tests, `npm run build` for a type-checked production bundle
in `dist/web`, and `npm run test:e2e` for the Chromium suite. The latter starts Vite if
needed and expects the API and original demo data. Run the production web tests with
`PLANNER_TEST_PORT=8080 npm run test:e2e -- e2e/planner.spec.ts` against the packaged app. See
[benchmarks](benchmarks/README.md) for the solver comparison, import and HTTP workloads.

## Deployment

[docs/deployment.md](docs/deployment.md) describes the production layout: the planner
container behind Caddy on EC2, PostgreSQL on RDS with certificate-verified TLS, and
separate owner, read-only and import database roles. `infrastructure/aws/verify-local.sh`
rehearses that deployment on one machine.

## Chrome extension

The same build produces `dist/extension`. Load it unpacked in Chrome to save linked
options directly from public myUNT class search. See the [extension guide](docs/extension.md)
for installation, supported pages, storage, privacy and verification.
