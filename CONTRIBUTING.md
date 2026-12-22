# Contributing

Bug reports, fixes and suggestions are welcome. You do not need to write code to help: a clear
report of a class page the extension could not read is one of the most useful things to send.

## Before you start

- **Report a problem** with one of the
  [issue forms](https://github.com/mislam09/unt-registration-plus/issues/new/choose). Issues are
  public, so leave out your EUID, student ID, schedule and screenshots of signed-in myUNT pages.
- **Send a small fix** straight as a pull request.
- **Open an issue first** for a larger change, such as a new feature, a new dependency or a change
  to the API, so that we can agree on the approach.
- **Report a security problem** through the private form in [SECURITY.md](SECURITY.md).

## Limits every change keeps

- The extension does not register, fill a cart, or click or type anything on myUNT.
- It does not read or store sign-ins, cookies, student records or anything a student types.
- It reads the class page a student has opened. It does not crawl myUNT.
- It uses the `storage` permission and two myUNT page types. Discuss a new permission in an issue
  first, because Chrome can turn the extension off until each student accepts it.
- Anything new that it reads, keeps or sends goes into the data notice, the privacy policy and
  [docs/privacy.md](docs/privacy.md) in the same pull request.

## Set up

[docs/development.md](docs/development.md) lists what to install and how to run and test each
part. [docs/design.md](docs/design.md) explains how the parts fit together.

For the extension's page reader you need only Node.js 22.12 or later. Run `npm ci`, change
`extension/src/parser.ts`, then run `npm test` and `npm run build`. Grades, schedules and the browser
tests also need the API.

| Folder            | Contents                                                       |
| ----------------- | -------------------------------------------------------------- |
| `extension/`      | The Chrome extension: page reader, background worker and popup |
| `frontend/`       | The planner                                                    |
| `site/`           | The public website's other pages                               |
| `shared/`         | Code that the extension and the planner both use               |
| `backend/`        | The API, the schedule search and the database schema           |
| `ingestion/`      | The importer for course catalogs and grade records             |
| `e2e/`            | Browser tests                                                  |
| `scripts/`        | Checks and helpers for development                             |
| `infrastructure/` | Production configuration and deployment scripts                |
| `benchmarks/`     | Measurements of the search, the importer and the API           |

## Check your change

Run the checks for the parts you touched. The development guide says what each one needs.

| Part                                            | Checks                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| `extension/`, `frontend/`, `shared/` or `site/` | `npm test`, `npm run build`, `npm run test:e2e`                               |
| `backend/`                                      | `./mvnw verify` in `backend`                                                  |
| `ingestion/`                                    | `python -m pytest` in `ingestion`, `ruff check .` and `ruff format --check .` |
| Any text, style or configuration file           | `npm run format:check`                                                        |

GitHub runs all of them again on every pull request.

Add a test when you fix a bug or change behavior, and update the page in `docs/` that describes
it.

## Test pages and data

The extension's tests use reduced copies of public class search pages. When you add or refresh
one, start from a signed-out page, keep only the structure the test needs and replace every name,
class number and seat count, as [extension/fixtures/README.md](extension/fixtures/README.md)
describes.

Keep the UNT grade files out of commits. The importer reads them from the ignored `raw/` folder
and checks them by hash.

## Pull requests

- Keep each pull request to one purpose, and say what changed and why.
- Include a screenshot for anything visible, using the planner or a test page.
- Say which checks you ran.

Your contribution is released under the [MIT License](LICENSE). If it includes code, data or
images from somewhere else, name the source and its license in the pull request and add it to
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The license has to allow use in an MIT project.
