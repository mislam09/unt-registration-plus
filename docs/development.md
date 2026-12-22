# Development

This page covers setting up each part, running and testing it, and keeping its dependencies
current. [Design](design.md) explains how the parts fit together, and
[CONTRIBUTING.md](../CONTRIBUTING.md) what a change needs.

## What to install

- **Docker** with Compose v2 or later, for PostgreSQL and the packaged app. The demo needs nothing
  else. If Docker runs in a virtual machine, as with Colima or Docker Desktop, keep the checkout
  in a folder the machine shares, or mounted folders arrive empty. Colima shares your home folder
  by default.
- **Java 21** for the backend. The Maven wrapper downloads Maven. On macOS,
  `brew install openjdk@21` installs it, and `. scripts/env.sh` adds it to the current shell.
- **Node.js 22.12** or later with npm, for the planner, the extension and the browser tests.
- **Python 3.13** for the importer.
- **Chrome 120** or later to load the extension. The browser tests use Playwright's Chromium.

## Run the demo

From the repository root:

```sh
docker compose build app ingest
docker compose up -d --wait app
docker compose run --rm ingest demo
```

The planner is then at <http://127.0.0.1:8080/demo>, with 12 courses and 37 fictional sections. To
add grade history, import the [grade records](data.md#grade-records):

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

The jar applies migrations to `planner` when it starts and serves the API. `GET /api/v1/health`
shows whether it can read the catalog and the grade records. The planner and the website are bundled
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

With the API running and the demo imported, from the repository root:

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
and icons are in `site/public`. The planner is the website's `/demo` page. Only the Docker image
serves them together, so build it to see a change:

```sh
docker compose build app
docker compose up -d --wait app
```

Then open <http://127.0.0.1:8080>. Lines that contain `{{site}}` get the public address from
`PLANNER_SITE_URL` and are left out when it is not set. The privacy page repeats the data notice in
`shared/consent.ts`, and `npm test` fails when the two differ.

## Chrome extension

Run `npm run build`, open `chrome://extensions`, turn on **Developer mode**, select **Load
unpacked** and choose `dist/extension`. After a new build, select the reload arrow on the
extension's card and refresh open myUNT tabs.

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

This writes `dist/unt-registration-plus-VERSION.zip`, the file for the Chrome Web Store and the
GitHub release, and the same files in a folder for **Load unpacked**. It refuses an address
without a public host name. The zip depends only on file names and contents, so building the same
commit again gives the SHA-256 that the command prints.

## Browser tests

Build first, and keep the API running with the demo imported.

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
| Page reader        | `parser.test.ts`, `buildings.test.ts`                      | Options, dates, details, unreadable rows and campus codes                                               |
| Averages           | `instructors.test.ts`, `lookup.test.ts`, `records.test.ts` | Average GPAs, matching of names, and one request for each question about grades                         |
| Saved listings     | `public.test.ts`, `saving.test.ts`, `fit.test.ts`          | Storage checks, single options, overlaps, and preview requests that hold no course names                |
| Planner            | `frontend/src`, `e2e/planner*.spec.ts`                     | Search, pins, preferences, comparisons, exports, storage, recovery from errors and accessibility checks |
| Extension          | `e2e/extension*.spec.ts`, `e2e/policy.spec.ts`             | The data notice, panel, popup and planner in Chromium, and the content security policy                  |
| Website            | `website.test.ts`, `SiteTest`, `e2e/site.spec.ts`          | Agreement with the data notice and the credits, error pages, caching, links and accessibility checks    |
| Store package      | `extension/*.test.ts`, `e2e/release-build.spec.ts`         | Contents of the zip, repeatable builds and use without a host permission for the API                    |
| Deployed planner   | `e2e/production.spec.ts`                                   | HTTPS, the website, the API, the demo and the extension at a public address                             |

For every pull request and every push to `main`, GitHub Actions runs all but the last of these, the
build, and the format, type and lint checks. The commands are in `.github/workflows/ci.yml`. The checks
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

Run these from the repository root. The Java and Python checks ask the [OSV](https://osv.dev)
database with `curl` and `jq`, and print one line per advisory.

```sh
npm audit

(cd backend && ./mvnw -B -q dependency:list -DincludeScope=test -DoutputFile=target/dependencies.txt)
deps=$(grep -oE '[^ ]+:jar:[^ :]+' backend/target/dependencies.txt | sed 's/:jar:/:/')
printf '%s\n' "$deps" |
  jq -Rn '{queries: [inputs | split(":") | {version: .[2], package: {ecosystem: "Maven", name: "\(.[0]):\(.[1])"}}]}' |
  curl -fsS https://api.osv.dev/v1/querybatch -d @- |
  jq -r --arg deps "$deps" '($deps | split("\n")) as $d | .results | to_entries[] | "\($d[.key]) \(.value.vulns[]?.id)"'

grep -hoE '^[A-Za-z0-9_.-]+==[^ ;]+' ingestion/requirements*.txt | while IFS='=' read -r name _ version; do
  curl -fsS https://api.osv.dev/v1/query -d "{\"version\":\"$version\",
    \"package\":{\"ecosystem\":\"PyPI\",\"name\":\"$name\"}}" |
    jq -r --arg dep "$name==$version" '.vulns[]? | "\($dep) \(.id) \(.summary)"'
done
```

### Update a pin

**Java.** Change the version, then run `./mvnw -B dependency:tree` and `./mvnw verify`.

**Container images.** `docker buildx imagetools inspect IMAGE:TAG` prints the current digest.
Replace the one after the tag, then build. Builds use the pinned digest, so an image gets its
distribution's security updates only when the pin moves. Merge the monthly update, or move the pin
yourself when a fix cannot wait.

**Python.** Edit the `name==version` lines, then regenerate the hashes from the repository root.
Installs refuse a package without a hash, so add a line for every new indirect dependency too.

```sh
python3 - ingestion/requirements-runtime.txt ingestion/requirements.txt <<'PY'
import json, re, sys, urllib.request

for path in sys.argv[1:]:
    out = []
    for line in open(path).read().replace("\\\n", " ").splitlines():
        pin = re.match(r"([A-Za-z0-9_.-]+)==([^\s;]+)", line)
        if not pin:
            out.append(line)
            continue
        requirement, _, comment = line.partition("#")
        if comment.strip():
            out.append("# " + comment.strip())
        requirement = re.sub(r"\s+--hash=\S+", "", requirement).rstrip()
        url = "https://pypi.org/pypi/{}/{}/json".format(*pin.groups())
        files = json.load(urllib.request.urlopen(url, timeout=30))["urls"]
        hashes = sorted(f["digests"]["sha256"] for f in files)
        out.append(" \\\n".join([requirement] + ["    --hash=sha256:" + h for h in hashes]))
    open(path, "w").write("\n".join(out) + "\n")
PY
```

Copy new runtime pins, without hashes, to `dependencies` in `ingestion/pyproject.toml`. A test
keeps the two equal.
