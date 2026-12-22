# Development

This page covers setting up each part, running and testing it, and keeping its dependencies
current. [Design](design.md) explains how the parts fit together, and
[CONTRIBUTING.md](../CONTRIBUTING.md) what a change needs.

## What to install

- **Docker** with Compose v2 or later, for PostgreSQL and the packaged app. The packaged planner needs
  nothing else. If Docker runs in a virtual machine, as with Colima or Docker Desktop, keep the
  checkout in a folder the machine shares, or mounted folders arrive empty. Colima shares your home
  folder by default.
- **Java 21** for the backend. The Maven wrapper downloads Maven. On macOS,
  `brew install openjdk@21` installs it, and `. scripts/env.sh` adds it to the current shell.
- **Node.js 22.12** or later with npm, for the planner, the extension and the browser tests.
- **Python 3.13** for the importer.
- **Chrome 120** or later to load the extension. The browser tests use Playwright's Chromium.

## Run the planner

From the repository root:

```sh
docker compose build app ingest
docker compose up -d --wait app
docker compose run --rm ingest demo
```

The planner is then at <http://127.0.0.1:8080/planner>, with a sample term of 12 courses and 37
made-up sections. To add grade history, import the [grade records](data.md#grade-records):

```sh
docker compose run --rm ingest grades --release all
```

| To                                      | Run                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------- |
| Stop the app and database               | `docker compose --profile app stop`                                       |
| Stop only the app, freeing its port     | `docker compose stop app`                                                 |
| Remove the containers and keep the data | `docker compose --profile app down`                                       |
| Remove everything, with the database    | `docker compose --profile app --profile tools down --volumes --rmi local` |

### Ports and a second checkout

The app uses port 8080 and PostgreSQL port 5437, both on loopback. To change them or the database
password, copy [.env.example](../.env.example) to `.env` before you first start the database, and
edit it.

Containers and data belong to the Compose project name, not to the folder. If this machine has
another checkout, give this one its own `COMPOSE_PROJECT_NAME` and ports in `.env`, or the two
share containers and a database.

Compose reads `.env` by itself. Maven, the jar, the importer and the development server read only
the environment, so export the file in each new shell:

```sh
set -a; . ./.env; set +a
```

## Backend

```sh
./scripts/test-db.sh
cd backend
./mvnw verify
java -jar target/planner-*.jar
```

`test-db.sh` starts PostgreSQL and creates the `planner_test` database that the tests use. The tests
can run beside the packaged app. The jar uses the same port as the app, so stop the app before you
start the jar, or choose another port with `PORT=8081`.

The jar applies migrations to the database `planner` when it starts and serves the API. To use another
database, name it in `JDBC_URL`, as in `JDBC_URL=jdbc:postgresql://127.0.0.1:5437/NAME`. The jar does
not read the importer's `DB_NAME`. `GET /api/v1/health` shows whether it can read the catalog and the
grade records. The planner and the website are bundled
only into the Docker image, so use the development server below with the jar.

## Importer

```sh
cd ingestion
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest
python -m planner_etl demo
```

The database tests use the `planner_test` schema that `./mvnw verify` creates, roll back what they
write, and are skipped with a message when it is missing. The import writes to `planner`, so start
the API once first. Set `DATABASE_URL`, or `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and
`POSTGRES_PASSWORD`, to use another database. [Course and grade data](data.md) describes the other
commands.

To run the tests against another database, create it, let the backend tests migrate it and name it
in `PLANNER_TEST_DB`. From the repository root, with the same Python environment active and your
own name in place of `NAME`:

```sh
docker compose exec -T db createdb -U planner NAME
(cd backend && ./mvnw verify -Dspring.datasource.url=jdbc:postgresql://127.0.0.1:${DB_PORT:-5437}/NAME)
(cd ingestion && PLANNER_TEST_DB=NAME python -m pytest)
```

From the repository root, `ruff check .` and `ruff format --check .` cover all Python code.

## Planner

With the API running and the sample term imported, from the repository root:

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. The server forwards `/api` to port 8080, or to `API_PORT` when that
is set, as in `API_PORT=8081 npm run dev`. `npm run dev -- --port 5180` chooses its own port. It
stops if the port is taken.

| Command                | Does                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `npm test`             | Unit tests for the planner, the extension and shared code                                  |
| `npm run build`        | Type check, then the website's planner in `dist/web` and the extension in `dist/extension` |
| `npm run format`       | Formats TypeScript, CSS, HTML, JSON, YAML and Markdown with Prettier                       |
| `npm run format:check` | Lists files that need formatting                                                           |
| `npm run icons`        | Redraws the extension's icons from the mark and the accent color                           |

The planner, the website, the popup and the panel on myUNT share the colors in `shared/colors.css`.
When you change the accent there, change it in `frontend/index.html`, `frontend/public/mark.svg` and
the pages in `site/pages` too. `npm test` checks that they agree. Then run `npm run icons`, and
`node site/icons.mjs` for the website's icons. Both draw with the Chromium that the
[browser tests](#browser-tests) install.

## Website

The home, privacy, legal, support and error pages are HTML files in `site/pages`. Their stylesheet
and icons are in `site/public`. The planner is the website's `/planner` page. Only the Docker image
serves them together, so build it to see a change:

```sh
docker compose build app
docker compose up -d --wait app
```

Then open <http://127.0.0.1:8080>. Lines that contain `{{site}}` get the public address from
`PLANNER_SITE_URL` and are left out when it is not set. The privacy page repeats the data notice in
`shared/consent.ts`, and `npm test` fails when the two differ.

## Chrome extension

Run `npm ci` once, then `npm run build`. Open `chrome://extensions`, turn on **Developer mode**, select
**Load unpacked** and choose `dist/extension`. After a new build, select the reload arrow on the
extension's card and reload open myUNT tabs.

The build calls the API at `http://127.0.0.1:8080/api/v1`. To use another one, set
`VITE_API_BASE`:

```sh
VITE_API_BASE=http://127.0.0.1:8081/api/v1 npm run build
VITE_API_BASE=https://your-host.example/api/v1 npm run build
```

The value is an HTTPS origin, or `http://127.0.0.1` with a port, followed by exactly `/api/v1`.

### Package a release

Set the version in `package.json`, then build with the public address of the API in place of
`HOST`:

```sh
VITE_API_BASE=https://HOST/api/v1 npm run release
```

This writes `dist/unt-registration-plus-VERSION.zip`, the package for the Chrome Web Store, and the
same files in a folder for **Load unpacked**. It refuses an address without a public host name. The
zip depends only on file names and contents, so building the same commit again gives the SHA-256 that
the command prints.

For the GitHub release, copy the zip to `unt-registration-plus.zip` and attach only this copy. The
website, the README and the user guide link to the file of this name in the latest release. Deploy the
server first, since a new extension can open pages that only the new server has.

## Browser tests

Build first, and keep the API running with the sample term imported.

```sh
npx playwright install chromium
npm run test:e2e
```

The planner tests start the development server on port 5173 or use one already running there. A
checkout runs one development server at a time, so if yours is on another port, name that port, as
in `PLANNER_TEST_PORT=5180 npm run test:e2e`, or stop the server first. With a port named, the tests
start no server, so start yours before them with `npm run dev -- --port 5180`.

The extension tests load `dist/extension` into a temporary Chromium profile and open reduced copies
of myUNT pages from `extension/fixtures`. Unless `LIVE_MYUNT=1` is set, that browser cannot resolve
`my.unt.edu`, so a run sends the university nothing. The tests call the API address built into the
extension, so if yours is on another port, set `VITE_API_BASE` for the build.

| To                                                    | Run                                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------- |
| Test the packaged app                                 | `PLANNER_TEST_PORT=8080 npm run test:e2e -- e2e/planner.spec.ts`       |
| Run the extension on myUNT's public pages, signed out | `LIVE_MYUNT=1 npm run test:e2e -- e2e/extension.spec.ts -g signed-out` |
| Redraw the images in `docs/images`                    | `npm run screenshots`                                                  |
| Check a deployed planner from outside                 | `scripts/check-production.sh https://HOST`                             |

`npm run screenshots` needs a build and an API with the current term of UNT and its example schedule,
because its images show real classes. It opens UNT's public class search, signed out, for about twenty
pages. `e2e/screenshots.spec.ts` names the sections that it saves, which need another choice when the
term changes or they fill up.

The myUNT check saves CSCE 1030 from the first listed term and compares it with the page. It
depends on that course being offered.

## What the tests cover

| Area               | Where                                                      | What it protects                                                                                        |
| ------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Schedule search    | `backend`, `schedule/`                                     | Same results as trying every combination, conflict and ranking rules, limits and explanations           |
| Limits per address | `ClientLimitsTest`, `SolverSlotsTest`, `CatalogLimitsTest` | Bursts, waiting, charging, forwarded and IPv6 addresses                                                 |
| API contract       | `HttpContractTest`, `CatalogTest`, `ScheduleApiTest`       | Filters, error answers, body limits and headers                                                         |
| Grades             | `GradeSummaryTest`, `InstructorGradesTest`                 | Sums that equal the records behind them, and which instructors a course names                           |
| Service            | `ExtensionAccessTest`, `CachingTest`, `RequestLogTest`     | The extension's access, what a browser may keep, and logs without addresses or requests                 |
| Database           | `DatabaseTest`, `SchemaMigrationTest`                      | Constraints, and migrations from an empty schema and from earlier versions                              |
| Imports            | `ingestion/tests`                                          | Validation, replacement in one transaction, repeats, and which grade sections are counted               |
| Class collector    | `scripts/*.test.ts`                                        | Pages of class search turned into the catalog of a term                                                 |
| Page reader        | `parser.test.ts`, `buildings.test.ts`                      | Options, dates, details, unreadable rows and campus codes                                               |
| Averages           | `instructors.test.ts`, `lookup.test.ts`, `records.test.ts` | Average GPAs, matching of names, and one request for each question about grades                         |
| Saved listings     | `public.test.ts`, `saving.test.ts`, `fit.test.ts`          | Storage checks, single options, overlaps, and preview requests that hold no course names                |
| Planner            | `frontend/src`, `planner*` and `short-classes` in `e2e`    | Search, pins, preferences, comparisons, exports, storage, recovery from errors and accessibility checks |
| Updates            | `e2e/update.spec.ts`                                       | What version 1.0.0 saved, in this version                                                               |
| New catalogs       | `e2e/catalog-changes.spec.ts`                              | Plans in the browser after the service has other terms or classes                                       |
| Failures           | `e2e/service-failures.spec.ts`                             | Plans while the service is slow, busy or unreachable, and a browser without room to save                |
| Extension          | `e2e/extension*.spec.ts`, `e2e/policy.spec.ts`             | The data notice, panel, popup and planner in Chromium, and the content security policy                  |
| Website            | `website.test.ts`, `SiteTest`, `e2e/site.spec.ts`          | Agreement with the data notice and the credits, error pages, caching, links and accessibility checks    |
| Store package      | `extension/*.test.ts`, `e2e/release-build.spec.ts`         | Contents of the zip, repeatable builds and use without a host permission for the API                    |
| Deployed planner   | `e2e/production.spec.ts`                                   | HTTPS, the website, the API, the planner and the extension at a public address                          |

For every pull request and every push to `main`, GitHub Actions runs all but the last of these, the
builds, and the format, type and lint checks. The commands are in `.github/workflows/ci.yml`. The checks
of a deployed planner run only through `scripts/check-production.sh`.

## Dependencies

Versions are pinned, most with a checksum.

| Dependency       | Where                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| Java libraries   | The Spring Boot parent in `backend/pom.xml`, with a version property for any override                            |
| Maven            | `backend/.mvn/wrapper/maven-wrapper.properties`                                                                  |
| npm packages     | `package.json` and `package-lock.json`                                                                           |
| Python packages  | `ingestion/requirements-runtime.txt` and `requirements.txt`, with hashes                                         |
| Container images | The three files named `Dockerfile`, the Compose files and, for the tests' PostgreSQL, `.github/workflows/ci.yml` |
| GitHub Actions   | `.github/workflows/ci.yml`, by commit                                                                            |

Once a month Dependabot proposes new versions, in one pull request for each kind of dependency and
a separate one for each major release of an npm or Python package. `.github/dependabot.yml` keeps
Java, Spring Boot, Node.js, Python, PostgreSQL and Ubuntu on the version lines in use. Move to a
new line by hand, with the [steps below](#update-a-pin).

Take security fixes as patch releases of the version line in use. For Java, move the Spring Boot
parent first. Override a single library only when no Spring Boot release has the fix, and remove
the override once one does. The `patched-dependencies` rule in `pom.xml` fails the build when a
library that handles requests, database connections or logs resolves to a release with a published
advisory. Add the affected range there when a new advisory appears. For npm, use `npm audit fix`
without `--force`.

### Check for advisories

From the repository root, `scripts/check-advisories.sh` asks npm and the [OSV](https://osv.dev)
database about every npm, Java and Python package, and prints one line per advisory. It needs Java
21, `curl` and `jq`.

### Update a pin

**Java.** Change the version, then run `./mvnw -B dependency:tree` and `./mvnw verify`.

**Container images.** `docker buildx imagetools inspect IMAGE:TAG` prints the current digest.
Replace the one after the tag, then build. Builds use the pinned digest, so an image gets its
distribution's security updates only when the pin moves. Merge the monthly update, or move the pin
yourself when a fix cannot wait.

**Python.** Edit the `name==version` lines. Installs refuse a package without a hash, so add a line for
every new indirect dependency too. Then run
`python3 scripts/pin-python.py ingestion/requirements-runtime.txt ingestion/requirements.txt`, which
writes the hashes.

Copy new runtime pins, without hashes, to `dependencies` in `ingestion/pyproject.toml`. A test
keeps the two equal.
