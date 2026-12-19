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
