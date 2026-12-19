# UNT Course Planner

An independent course planner for University of North Texas students. The planner helps
students compare meeting times, linked sections and campus travel before registering
through myUNT. It does not perform enrollment, modify university records or request a
student login.

This project is unaffiliated with the University of North Texas.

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

With the API started and migrations applied, run these commands from the repository root.

```sh
cd ingestion
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest
python -m planner_etl demo
```

The demo contains fictional sections, instructors and seat counts. To inspect the complete
input format, run `python -m planner_etl example`. Check an authorized snapshot with
`python -m planner_etl catalog path/to/term.json --validate-only`. Remove the last flag
to import. A new snapshot replaces the entire term in one transaction. Exact replays
are ignored. Each option lists the class numbers that must be taken together. Meetings
use ISO weekdays (Monday is 1) and local minutes from midnight.

See [historical data](docs/data.md) for grade sources, limitations and the optional import.

See the [API reference](docs/api.md) for filters and examples.
