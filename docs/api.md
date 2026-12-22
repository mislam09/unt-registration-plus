# UNT Registration Plus API

The API serves course data, grade records and schedules under `/api/v1`. In development the base
address is `http://127.0.0.1:8080/api/v1`. It needs no key or account, and reads return JSON.

- Course codes have a space between subject and number, such as `CSCE 1030`, and match regardless
  of case.
- Class numbers are strings of 1 to 8 digits, unique within a term.
- A term ID has at most 64 characters, a course code 32 and an instructor ID 129.
- Times are local minutes after midnight. Monday is day 1 and Sunday is day 7.
- Spaces around text parameters are ignored. Control characters are refused.
- A whole address, with its query as encoded, must stay under 8 KB. Fifty codes or twenty names
  usually take less than 2 KB.

Version 1 only gains optional fields. Clients should ignore fields they do not know.

| Method and path            | Answer                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /health`              | `{"status":"up"}`, or 503 with `{"status":"unavailable","problem":"database"}` when the catalog cannot be read |
| `GET /meta`                | The API version, the oldest supported extension and an optional message                                        |
| `GET /terms`               | The terms in the catalog, latest start first                                                                   |
| `GET /courses`             | A page of courses in a term that match the filters                                                             |
| `GET /courses/{code}`      | One course in a term, or 404                                                                                   |
| `GET /courses/batch`       | Up to 16 courses in a term, from comma-separated `codes`. Unknown codes are omitted                            |
| `GET /grades`              | A course's grade records and which sections they cover                                                         |
| `GET /grades/summary`      | The grades of up to 50 courses added up, with the instructors who taught them lately                           |
| `GET /instructors`         | The grades of up to 20 instructors in each course they taught                                                  |
| `POST /schedules/generate` | Ranked schedules for courses in a catalog term                                                                 |
| `POST /schedules/preview`  | Ranked schedules for unnamed groups of sections, as the extension sends them                                   |

The examples below use the term with fictional classes that `python -m planner_etl demo` imports for
development. This sets `TERM_ID` to its ID:

```sh
API=http://127.0.0.1:8080/api/v1
TERM_ID=$(curl -fsS $API/terms | jq -r '.[] | select(.kind == "synthetic").id')
```

## Service information

```json
{"apiVersion": 1, "minExtensionVersion": "1.0.0", "notice": null}
```

`GET /meta` lets an installed extension ask whether it is current. An extension older than
`minExtensionVersion` asks the student to update it. A `notice` string, such as a planned outage,
is shown as plain text. The settings `planner.min-extension-version` and `planner.notice` hold
both values, and the route answers while the database is down.

## Terms

Each term has `id`, `label`, `starts` and `ends` dates, `source`, the name of its data source,
`kind` (`official`, `external` or `synthetic`) and `collected`, the date its data was collected.
`scope` says which courses the term has, and `example` gives a schedule to begin with: `codes`, its
courses, and `pinned`, the class numbers chosen for them. Both are null when the
[snapshot](data.md#catalog-snapshots) has none. A request from an extension gets an empty list,
because the extension plans only courses saved from myUNT.

```json
[{"id": "spring-2027", "label": "Spring 2027", "starts": "2027-01-11", "ends": "2027-05-07",
  "source": "UNT class search", "kind": "official", "collected": "2026-12-22",
  "scope": "UNT’s most-taken undergraduate courses",
  "example": {"codes": ["ZZ 1010", "ZZ 2020"], "pinned": ["10001"]}}]
```

## Courses

All three course routes need `term`. `GET /courses` returns `items` and `hasMore`, and takes
`offset` and `limit` (default 15, at most 40) with these optional filters. Blank values are
ignored.

| Filter                      | Keeps                                                                                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`                         | Part of a code, title or instructor name, or a whole class number. Several words can match in different places, and 1, 2 or 3 also finds I, II or III in a title |
| `instructor`                | Part of an instructor's name                                                                                                                                     |
| `subject`, `campus`, `mode` | Whole values, ignoring case. `campus` needs every meeting of a section to be there                                                                               |
| `status`                    | `Open`, `Closed`, `Waitlist` or `Unknown`                                                                                                                        |
| `credits`                   | Courses with that many credits, or a range that includes it (0–30, one decimal)                                                                                  |
| `day`                       | Sections that meet on that day                                                                                                                                   |
| `from`, `to`                | Sections whose every meeting starts at or after `from` and ends at or before `to`                                                                                |

`q` also finds the courses of a subject by its name: `psychology`, `psych` and `english 1310` work, because
a word of the search can start a word of the name. In a title, `us` finds United States and `stats` finds
Statistics. Periods in a word do not count, so `u.s.` is the same as `us`. The names and these words are
in [search-words.json](../backend/src/main/resources/search-words.json).

Sections without meetings never match `day`, `from`, `to` or `campus`. Filters ignore meeting
dates.

```sh
curl -fsS "$API/courses?term=$TERM_ID&q=CSCE&day=2&status=Open"
```

| Object  | Fields                                                                                                                                                                                                      |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Course  | `code`, `title`, `credits`, `creditsMax`, `description`, `prerequisites`, `corequisites`, `sections`, `options` and `matches`                                                                               |
| Section | `classNumber`, `number`, `component`, `mode`, `status`, `seats`, `capacity`, `timing` (`scheduled`, `async`, `arranged` or `unknown`), `starts`, `ends`, `instructors` with `id` and `name`, and `meetings` |
| Meeting | `day`, `start`, `end`, `campus`, `room`, `starts` and `ends`                                                                                                                                                |

- `creditsMax` is the top of a credit range whose bottom is `credits`, and null for fixed credits.
- Each entry of `options` is a set of class numbers that must be taken together.
- `matches` lists the sections that meet every filter. All sections are returned either way.
- `seats`, `capacity`, `campus` and `room` are null when unknown.
- `starts` and `ends` are inclusive `YYYY-MM-DD` dates for a section or a meeting held during part
  of the term, and null for one that runs all term. They can lie before the term starts or after it
  ends, as those of UNT's winter session do.
- An `arranged` section has no meetings, because its times are up to the instructor.

## Grades

`GET /grades?code=MATH%201710` returns `records` and `coverage`, newest period first. Both are
empty when there is nothing for the course.

- A **record** has `period` (such as `2025 Fall`), `instructor`, `source`, `url`, `convention`,
  `counts` by grade code as released, and `sample`, the sum of the counts.
- A **coverage** entry has `period`, `source`, `url` and `convention`, `shown`, the number of
  sections behind the records, and `excluded`, a list of `reason`, `sections` and `students` for
  the sections left out. `students` is null for sections that list no grades.
- `formerCode` is there only when some of the records are from when the course had another code, such
  as `HMGT 2460` for `NUTR 2460`.

Some courses have a [new code](data.md#courses-with-a-new-code). A request for the new code counts the
grades under both, and one for the old code only those under it.

[Course and grade data](data.md#which-sections-are-counted) defines the reasons and explains why
sections under five students appear in no figure. A period whose every section of five or more was
left out has a coverage entry with `shown` 0 and no records.

### Many courses at once

`GET /grades/summary` takes 1 to 50 `code` parameters and returns `courses`, in the order asked
for. A course without grades is left out, and one asked for twice appears once. The examples below
use invented courses, names and figures.

```sh
curl -fsS "$API/grades/summary?code=ZZ%201010&code=ZZ%202020"
```

```json
{"courses": [{"code": "ZZ 1010", "latest": "2025 Fall", "semesters": 5,
  "counts": {"A": 99, "B": 73, "C": 36, "D": 9, "F": 6, "W": 14}, "sample": 237,
  "source": "Example grades", "url": "https://example.org/", "convention": "Example codes",
  "instructorCount": 2, "instructors": [
    {"name": "Avery Reed", "latest": "2025 Fall", "semesters": 4,
     "counts": {"A": 84, "B": 61, "C": 30, "D": 9, "F": 6, "W": 12}, "sample": 202},
    {"name": "Jordan Lee", "latest": "2025 Spring", "semesters": 1,
     "counts": {"A": 15, "B": 12, "C": 6, "W": 2}, "sample": 35}]}]}
```

| Field             | Value                                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `latest`          | The newest period with grades                                                                                                                      |
| `semesters`       | How many periods have grades                                                                                                                       |
| `counts`          | Grades by code in every section of the course, added up over these periods                                                                         |
| `sample`          | The sum of the counts                                                                                                                              |
| `instructorCount` | How many instructors taught a section alone                                                                                                        |
| `instructors`     | All of them, with the same figures for those sections. The latest semester comes first, and within it the instructor with the most students in all |

### Instructors

`GET /instructors` takes 1 to 20 `name` parameters of at most 120 characters, written like
`First Middle Last`, and returns `instructors`, one entry for each name in the order asked for.

```sh
curl -fsS "$API/instructors?name=Avery%20Reed&name=Robin%20Hale"
```

```json
{"instructors": [
  {"name": "Avery Reed", "courses": [{"code": "ZZ 1010", "title": null, "latest": "2025 Fall",
    "semesters": 4, "counts": {"A": 84, "B": 61, "C": 30, "D": 9, "F": 6, "W": 12}, "sample": 202,
    "source": "Example grades", "url": "https://example.org/", "convention": "Example codes"}]},
  {"name": "Robin Hale", "courses": []}]}
```

- Names match regardless of letter case and repeated spaces, and `name` returns each one as asked.
  A name without grades has no `courses`.
- `courses` lists the newest `latest` first, then by code. The figures mean the same as in a
  summary and cover the sections the instructor taught alone. A course with a new code is listed once,
  under that code.
- `title` is the course's title in the latest term of the catalog that has it, or null. Terms of
  fictional classes are not used.

Both routes add up the records of `GET /grades` and show nothing beyond them. A course or an
instructor is answered from the newest release that has them, as
[Course and grade data](data.md#adding-up-grades) explains.

## Generate schedules

`POST /schedules/generate` takes a JSON object of at most 256 KiB. The proxy of a
[deployment](deployment.md) takes at most 255 KiB.

| Field         | Required | Value                                              |
| ------------- | -------- | -------------------------------------------------- |
| `term`        | Yes      | Term ID                                            |
| `courses`     | Yes      | 1–10 course codes, no two the same                 |
| `optional`    | No       | Codes from `courses` that a plan may leave out     |
| `preferences` | Yes      | Object described under [preferences](#preferences) |
| `limit`       | Yes      | Integer from 1 to 20, the most plans to return     |

```sh
curl -fsS "$API/schedules/generate" -H 'Content-Type: application/json' -d '{
  "term": "'"$TERM_ID"'",
  "courses": ["CSCE 1030", "MATH 1710", "ENGL 1310"],
  "optional": ["ENGL 1310"],
  "limit": 5,
  "preferences": {
    "earliest": 540, "latest": 1020, "travelMinutes": 20,
    "openOnly": true, "minimizeGaps": true, "fewerDays": true,
    "fewerTransfers": true, "shorterDays": true,
    "preferredInstructors": [], "pinned": [], "excluded": [],
    "blocked": [{"day": 1, "start": 720, "end": 780}]
  }
}'
```

### Preferences

Every field is required.

| Field                                                        | Value                                                                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `travelMinutes`                                              | 0–180, the time needed between meetings at two different known campuses                                      |
| `earliest`, `latest`                                         | 0–1439 and 1–1440, the preferred hours                                                                       |
| `openOnly`                                                   | `true` keeps only options whose sections are all open                                                        |
| `minimizeGaps`, `fewerDays`, `fewerTransfers`, `shorterDays` | `true` or `false`, enabling the penalty for gaps, class days, campus changes or days longer than eight hours |
| `preferredInstructors`                                       | At most 40 instructor `id` values                                                                            |
| `pinned`                                                     | At most 48 class numbers. An option must contain every pin for its course                                    |
| `excluded`                                                   | At most 200 class numbers. Numbers no longer listed are ignored                                              |
| `blocked`                                                    | At most 30 times to keep free, each with `day`, `start` and `end`                                            |

A class whose section dates are entirely before or after the term, such as one of the winter
session, is used only when it is pinned or its course has no others. What `reasons` and
`unavailable` say about a course names such a class when a pin would make it usable. A pin that no
requested course lists returns 400 and names it. A missing offering returns 422. At most 480
options may remain after these rules, and more return 400. Options of a course with the same times,
dates, campuses and match with the preferred instructors count once.

### Conflicts

Two meetings conflict when they share a weekday, their times overlap with any travel buffer, and
their dates share a day that falls on that weekday. A meeting without dates runs from the first to
the last day of the term, so a class of the winter session before it does not conflict with it.
Meetings may touch end to start. Asynchronous and arranged sections have no meetings and never
conflict. Options with a section of unknown timing are left out.

### Response

| Field                             | Value                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `plans`                           | At most `limit` plans, best first                                                                          |
| `reasons`                         | Sentences that explain an empty `plans`, otherwise empty                                                   |
| `unavailable`                     | With optional courses only: each one without an option that can be used, and why                           |
| `explored`, `completed`, `pruned` | Options tried, plans scored, and options skipped because they conflict or cannot rank among the plans kept |
| `truncated`                       | `true` when the search reached a limit. Its plans are the best found so far                                |
| `busy`                            | Present and `true` when a busy server shortened the search, so that trying again can give a full ranking   |

Each plan has:

| Field                             | Value                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------- |
| `classes`                         | The class numbers chosen for each scheduled course, such as `{"CSCE 1030": ["11001", "11101"]}`    |
| `penalty`, `breakdown`            | The total and its parts: `outsideHours`, `instructors`, `gaps`, `days`, `transfers` and `longDays` |
| `days`, `gapMinutes`, `transfers` | Class days, minutes between classes on one day, and campus changes                                 |
| `longestDay`                      | Minutes from the first start to the last end of the longest day                                    |
| `outsideMinutes`                  | Minutes outside the preferred hours                                                                |
| `omitted`                         | With optional courses only: the ones this plan leaves out                                          |

### Ranking

Plans that leave out fewer optional courses come first, whatever their penalty. Then the lower
penalty wins, and equal penalties are ordered by class number. A plan always schedules at least
one course.

| Counted                                 | Points                                      |
| --------------------------------------- | ------------------------------------------- |
| A minute outside the preferred hours    | 2                                           |
| A course without a preferred instructor | 90, when an option that can be used has one |
| A minute of gap                         | 1, with `minimizeGaps`                      |
| A class day                             | 75, with `fewerDays`                        |
| A campus change                         | 45, with `fewerTransfers`                   |
| A minute of a day beyond eight hours    | 1, with `shorterDays`                       |

These rules score one week. When a term has part-of-term meetings, it is divided into periods at
each date a meeting starts or ends. Each weekday of a period is scored and weighted by the
period's share of the term's dates on that weekday, so a class held on 8 of a term's 17 Mondays
adds 8/17 of its Monday score. The figures returned are these weekly averages, rounded, except
`longestDay`, which is the longest in any period. Plans are ordered by the unrounded total. Dates
outside the term count for nothing. A request that needs more than 32 different periods returns 400.

### Search limits

A search stops after trying 1,000,000 options, after completing 200,000 plans or after one second,
and then sets `truncated`. An empty truncated answer means that the search ended before it found a
plan. If time runs out while an empty result is being explained, `reasons` is empty too.
[Benchmarks](../benchmarks/README.md#schedule-search) show how much work real request sizes take.

## Preview schedules

`POST /schedules/preview` ranks sections that the API knows nothing else about. It takes `groups`,
`preferences` and `limit`. A group stands for a course and a slot for a section.

| Object | Field               | Value                                                                                                             |
| ------ | ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Group  | `slots`             | 1–150 slots                                                                                                       |
| Group  | `options`           | 1–120 options, each an array of 1–6 slot IDs from this group                                                      |
| Group  | `optional`          | `true` lets a plan leave the group out. May be absent                                                             |
| Slot   | `id`                | Integer from 1 to 1500, unique across groups                                                                      |
| Slot   | `open`, `preferred` | `true` or `false`                                                                                                 |
| Slot   | `timing`            | `scheduled`, `async` or `unknown`                                                                                 |
| Slot   | `times`             | At most 30 times. Not empty exactly when `timing` is `scheduled`                                                  |
| Time   | `day`               | 1 (Monday) to 7                                                                                                   |
| Time   | `start`, `end`      | Minutes, with `start` before `end`                                                                                |
| Time   | `zone`              | 0–100, a number in place of the campus. 0 means unknown                                                           |
| Time   | `from`, `to`        | Day offsets from 0 to 400, given together, for a time held during part of the term. Absent or null means all term |

- `groups` holds 1–10 groups. Counting a slot's times once for each option that lists it, a
  request may hold at most 2,400 meeting blocks.
- Offsets count days from a Monday the client chooses, so no calendar dates are sent. They must
  include the time's weekday.
- In `preferences`, `preferredInstructors` holds the word `preferred` to score the slots marked
  `preferred`, and `pinned` and `excluded` hold slot IDs as strings, such as `"4"`.

The answer has the same fields as a generated schedule. Groups are labeled `C0`, `C1` and so on in
request order, and `classes` holds slot IDs. For example, this request has one group whose only
slot meets on Wednesdays from 10:40 to 13:30:

```json
{
  "groups": [{"slots": [{"id": 1, "open": true, "preferred": false, "timing": "scheduled",
    "times": [{"day": 3, "start": 640, "end": 810, "zone": 2}]}], "options": [[1]]}],
  "limit": 1,
  "preferences": {"travelMinutes": 20, "earliest": 540, "latest": 1020, "openOnly": true,
    "minimizeGaps": true, "fewerDays": false, "fewerTransfers": false, "shorterDays": false,
    "preferredInstructors": [], "pinned": [], "excluded": [], "blocked": []}
}
```

It returns one plan:

```json
{
  "plans": [{"classes": {"C0": ["1"]}, "penalty": 0,
    "breakdown": {"outsideHours": 0, "instructors": 0, "gaps": 0, "days": 0, "transfers": 0, "longDays": 0},
    "days": 1, "gapMinutes": 0, "transfers": 0, "longestDay": 170, "outsideMinutes": 0}],
  "reasons": [], "explored": 1, "completed": 1, "pruned": 0, "truncated": false
}
```

## Requests from the extension

The API grants CORS access to `chrome-extension://` origins, without credentials, for `GET` and
`POST`, and exposes the `Retry-After` header to them. Preflight requests do not count toward the
limits below. Requests from other origins are answered without CORS headers.

## Caching

The website's browser may keep terms for five minutes, and the answers of `/grades`,
`/grades/summary` and `/instructors` for an hour. All carry a weak `ETag`, so a later request with
`If-None-Match` gets an empty 304 when nothing changed. A request with an `Origin` header, such as
one from the extension, gets the same answer with `no-store` and no `ETag`, so the courses and
instructors a student looks up there do not stay in the browser's cache. Every other answer, and
every error, is sent with `Cache-Control: no-store`.

## Request limits

A request over a limit returns 429 as `application/problem+json`, with a `Retry-After` header in
whole seconds. IPv6 addresses in one /64 network count as one client, and a 6to4 address as the
IPv4 address inside it. Behind a proxy on a loopback or private address, the client address comes
from `X-Forwarded-For`. Other peers' headers are ignored. The counts are kept in memory for the
clients seen most recently. [Design](design.md#sharing-the-server) explains the choices.

### Catalog request limits

An address may send a burst of 300 requests, then one every 25 ms. This covers every route except
`/health`, which has no limit, and the two schedule routes. A request counts even when it is
invalid.

| Property                          | Default | Meaning                          |
| --------------------------------- | ------- | -------------------------------- |
| `planner.catalog.client-burst`    | 300     | Requests in a burst              |
| `planner.catalog.client-interval` | `25ms`  | Time that earns one more request |
| `planner.catalog.tracked-clients` | 4096    | Addresses kept in memory         |

### Schedule request limits

Both schedule routes share one allowance per address: a burst of 60, then one every 250 ms. Search
time uses it up as well, one request for each 50 ms. The deployment in `infrastructure/aws` allows a
burst of 180, then one every 100 ms, because students on campus can share one address.

Searches run in slots shared by all clients. An address may run three at a time, or one less than
the number of slots if that is fewer, and as many more may wait. A request waits up to 200 ms for
its address's earlier requests and for a free slot, and then returns 429.

A search of 50 ms or more, or many shorter ones close together, marks its address as charged for a
minute. Charged addresses share all slots but one. When sixteen /64 networks of one IPv6 /48 are
charged, the whole /48 is. A search that runs in the last slot while the others are busy stops
after 50 ms and sets `busy`. Uncharged addresses in one IPv4 /24 or IPv6 /48 network may together
have at most an eighth of the request threads waiting.

| Property                              | Default                       | Meaning                                                   |
| ------------------------------------- | ----------------------------- | --------------------------------------------------------- |
| `planner.schedule.client-burst`       | 60                            | Requests in a burst                                       |
| `planner.schedule.client-interval`    | `250ms`                       | Time that earns one more request                          |
| `planner.schedule.client-concurrency` | 3, or one less than the slots | Requests in flight per address                            |
| `planner.schedule.tracked-clients`    | 4096                          | Addresses kept in memory                                  |
| `planner.schedule.token-solver-time`  | `50ms`                        | Search time that uses one request and charges the address |
| `planner.schedule.solver-slots`       | One per processor, at least 2 | Searches that run at once                                 |
| `planner.schedule.slot-wait`          | `200ms`                       | Longest wait before a refusal                             |
| `planner.schedule.time-limit`         | `1s`                          | Longest search                                            |
| `server.tomcat.threads.max`           | 64                            | Request threads                                           |

Every property can also be set through its environment variable, such as
`PLANNER_SCHEDULE_SOLVER_SLOTS`. The service refuses to start with a setting that cannot work,
such as fewer than two solver slots.

## Errors

Errors are `application/problem+json` with `title`, `status` and `detail`.

| Status | When                                                                         |
| ------ | ---------------------------------------------------------------------------- |
| 400    | A parameter, query string or request body breaks a rule                      |
| 404    | The course or path does not exist                                            |
| 405    | The path does not support the method. The `Allow` header lists those it does |
| 413    | A schedule request is larger than 256 KiB, or 255 KiB behind the proxy       |
| 414    | The address is 8 KB or longer. The body is an HTML page                      |
| 415    | A schedule request's `Content-Type` is not JSON                              |
| 422    | A requested course is not offered in the term                                |
| 429    | The client is over a [limit](#request-limits)                                |
| 502    | Only from the proxy, while the service restarts. The body is empty           |
| 503    | The catalog database cannot be read                                          |

For a schedule request, `detail` names the field by its path, with array positions counted from 0,
and the rule it breaks. It does not repeat the submitted value, except for a pinned class number
that is not listed. Unknown and repeated fields are refused. The web server refuses `TRACE`
itself, with a 405 in Spring Boot's JSON error format.

```sh
curl -sS "$API/schedules/generate" -H 'Content-Type: application/json' \
  -d '{"term":"'"$TERM_ID"'","courses":["CSCE 1030"],"limit":5}'
```

```json
{"title":"Bad Request","status":400,"detail":"preferences is required"}
```
