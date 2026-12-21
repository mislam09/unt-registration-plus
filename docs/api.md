# UNT Registration Plus API

The development base URL is `http://127.0.0.1:8080/api/v1`. The jar's `PORT` setting or
the packaged app's `API_PORT` changes the port. Reads return JSON.
Course codes use a space between subject and number and match regardless of case. Class
numbers are strings scoped to a term. Times use local minutes after midnight, with Monday
numbered 1 and Sunday 7. Surrounding spaces in text parameters and in the `term`,
`courses` and `optional` of a generate request are ignored. These values must not contain
control characters, including tabs and line breaks. Parameter validation errors return 400
with `application/problem+json`. So does a query string to a course or grade endpoint with
more than 1,000 parameters or with percent-encoding that is malformed or not UTF-8. When the
database is unreachable or a query times out, requests that read the catalog return 503
with `application/problem+json`. Problem responses carry `title`, `status` and `detail`.

| Method and path     | Parameters and response                                                                                                                                                                                                                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /health         | Database readiness: `{"status":"up"}`, or 503 with `{"status":"unavailable"}`. The database is asked at most once a second, and checks in between repeat its last answer.                                                                                                                                        |
| GET /terms          | Terms, latest start first, each with `id`, `label`, `starts` and `ends` dates, `source`, the name of its data source, `kind` (`official`, `external` or `synthetic`) and `collected`, the date its data was collected.                                                                                           |
| GET /courses        | Required `term`. Returns `items` and `hasMore`.                                                                                                                                                                                                                                                                  |
| GET /courses/{code} | Full offering for `term`, or 404.                                                                                                                                                                                                                                                                                |
| GET /courses/batch  | Required `term` and up to 16 comma-separated `codes`. Missing courses are omitted.                                                                                                                                                                                                                               |
| GET /grades         | Required `code`. Returns `records`, counts grouped by period, source, grading convention and historical instructor label, and `coverage`, the sections shown and left out per period, source and convention. Periods run newest first, with Fall before Summer and Spring. Both are empty arrays if unavailable. |

Search by code, title, class number or instructor using `q`. Optional filters include
`subject`, `instructor`, `status` (Open, Closed, Waitlist, Unknown), `campus`, `mode`,
`credits` (0–30, at most one decimal place), `day`, `from` and `to`. Blank filter values
are ignored. `q` matches part of a code, title or instructor name, or a whole class
number. `instructor` matches part of a name, while `subject`, `campus` and `mode` match
whole values, all ignoring case. `day` keeps sections that meet on that day. `from` and
`to` keep sections whose every meeting starts at or after `from` and ends at or before
`to`. `campus` keeps sections whose every meeting is at that campus, so a meeting with
no recorded campus excludes its section. Sections without meetings, such as asynchronous
ones, never satisfy `day`, `from`, `to` or `campus`.
`credits` keeps courses with exactly that many fixed credits, or whose variable range from
`credits` to `creditsMax` includes it.
Use `offset` and `limit` (default 15, maximum 40). Invalid filters return 400.
The `matches` array identifies sections satisfying every filter. All sections stay
available for inspecting linked options. Each nested `options` array is an indivisible
selection of class numbers.

A course has `code`, `title`, `credits`, `creditsMax`, `description`, `prerequisites`,
`corequisites`, `sections`, `options` and `matches`. `creditsMax` is null for fixed credits.
For variable credits, such as independent study, `credits` is the lowest count and
`creditsMax` the highest. A section has `classNumber`, `number`, `component`,
`mode`, `status`, `seats` and `capacity` (null when unknown), `timing` (scheduled, async or
unknown), `instructors` with `id` and `name`, and `meetings`. A meeting has `day`, `start`,
`end`, `campus` and `room` (null when unrecorded), and inclusive `starts` and `ends` dates
(`YYYY-MM-DD`) when it is held for only part of the term, such as an eight-week session.
Both dates are null for a meeting that spans the whole term, whose dates `/terms` reports.
Search filters ignore meeting dates. Scheduling uses them as described below.

A grade record has `period` (such as `2025 Fall`), `instructor`, `source`, `url`,
`convention`, `counts` by grade code as released and `sample`, the sum of the counts. Codes
include withdrawals, incompletes and codes outside UNT's grading system, such as WA, WB and
AU. A coverage entry has `period`, `source`, `url` and `convention`, `shown`, the number of
sections the records of that period and series sum, and `excluded`, the sections the import
left out for each `reason` with their number (`sections`) and enrollment as released
(`students`), in the order the import checks the reasons: `no_grades`, sections that list no
grade, whose `students` is null, then `missing_instructor`, `ambiguous_instructor`,
`blank_grade`, `zero_count`, `duplicate_grade` and `enrollment_mismatch`, defined in
[historical grade data](data.md#validation-and-coverage). Sections under five students
appear in no count, so nothing in the response depends on them, as
[privacy.md](privacy.md#grade-data) explains. A period whose every section of five or more
was left out has a coverage entry with `shown` 0 and no records, and a period whose every
section was under five has neither. A period with records but no coverage entry was
imported before coverage was recorded.

```sh
curl -fsS 'http://127.0.0.1:8080/api/v1/courses?term=demo-2027&q=CSCE&day=2&status=Open'
curl -fsS 'http://127.0.0.1:8080/api/v1/grades?code=MATH%201710'
```

## Catalog request limits

Each client address may send a burst of 300 requests to paths under `/api/v1` other than
`/health`, `/schedules/generate` and `/schedules/preview`, then one per 50 ms. This covers
the term, course, batch and grade reads. A request counts before its parameters are checked,
so invalid requests, unknown paths and CORS preflight requests use up the burst too.
Requests refused before routing completes do not count: those with a method that the path
does not support, which get 405, and those that Tomcat rejects itself, such as a path
containing an encoded slash. `/health` is never limited. Scheduling has its own limits,
described below, so browsing cannot use up an address's scheduling budget, nor scheduling
its catalog budget. As for scheduling, IPv6 addresses in the same /64 network count as one
client, a 6to4 address as the IPv4 address it is derived from, and behind a proxy on a
loopback or private address the client address comes from `X-Forwarded-For`. The header is
ignored from other peers. There is no limit on catalog requests in flight. A request over
the limit, a preflight included, returns 429 with a `Retry-After` header in whole seconds
and this `application/problem+json` body:

```json
{"title":"Too Many Requests","status":429,"detail":"Too many catalog requests from this address. Try again shortly."}
```

The API keeps the next allowed request time for the 4,096 most recently seen clients,
separately from the scheduling limits and in memory only, and does not log addresses.
[Deployment](deployment.md) describes the measurements behind the defaults. The properties
`planner.catalog.client-burst`, `planner.catalog.client-interval` (for example `50ms`) and
`planner.catalog.tracked-clients`, or the matching `PLANNER_CATALOG_*` environment
variables, such as `PLANNER_CATALOG_CLIENT_BURST`, change these limits. The service does not
start unless the burst and the tracked clients are at least one, the interval is positive,
and the burst times the interval is under about 292 years, the most nanoseconds a signed
64-bit count can hold.

## Generate schedules

POST `/schedules/generate` with a JSON object. Both scheduling endpoints limit request
bodies to 256 KiB, including chunked transfers. Oversized requests return 413. A body whose
Content-Type is missing or is neither `application/json` nor an `application/*+json` type
returns 415 with the detail `Send the request body with Content-Type application/json.` A
Content-Type that cannot be parsed, such as one naming an unknown charset, returns 415 with the
detail `The Content-Type header could not be parsed. Send application/json, optionally with charset=UTF-8.`
A body that breaks the rules below returns 400 as described under [request errors](#request-errors).

| Field         | Required | Value                                                                                                                                                                                |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `term`        | Yes      | Term ID, a non-blank string of at most 64 characters                                                                                                                                 |
| `courses`     | Yes      | Array of 1–10 course codes, each a non-blank string of at most 32 characters, no two the same course                                                                                 |
| `optional`    | No       | Array of at most 10 codes that are also in `courses`, each a non-blank string of at most 32 characters, no two the same course. Absent or `null` means that every course is required |
| `preferences` | Yes      | Object described under [preferences](#preferences)                                                                                                                                   |
| `limit`       | Yes      | Integer from 1 to 20, the most plans to return                                                                                                                                       |

```json
{
  "term": "demo-2027",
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
}
```

### Response

An accepted request returns 200 with an object of these fields. A complete example follows
under [previews](#preview-saved-public-listings).

| Field                             | Value                                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `plans`                           | Array of at most `limit` plans, best first, in the order described below                                                                                                                                           |
| `reasons`                         | Array of sentences that explain an empty `plans`, otherwise empty                                                                                                                                                  |
| `unavailable`                     | Only when the request lists optional courses: an object that maps each optional course without an eligible option to the reason                                                                                    |
| `explored`, `completed`, `pruned` | Integers that describe the search: the options it tried, the plans it completed and scored, and the options and branches it skipped because they conflict with earlier choices or cannot rank among the plans kept |
| `truncated`                       | `true` when the search stopped early, as described below, otherwise `false`                                                                                                                                        |
| `busy`                            | Only when `true`: the shorter time limit of a busy server stopped the search                                                                                                                                       |

Each plan has these fields:

| Field                             | Value                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `classes`                         | Object that maps the code of each course the plan schedules, as the catalog writes it, to the class numbers of its chosen option as strings, such as `{"CSCE 1030": ["11001", "11101"]}`. A course the plan leaves out has no entry. Previews use group labels and slot IDs instead                                                                               |
| `penalty`                         | Integer total of the enabled penalties, lower is better                                                                                                                                                                                                                                                                                                           |
| `breakdown`                       | Object with the integer parts of the penalty: `outsideHours`, two points per minute outside the preferred window (`outsideMinutes` holds the minutes), `instructors`, the points for missed preferred instructors, and `gaps`, `days`, `transfers` and `longDays`, which are 0 unless `minimizeGaps`, `fewerDays`, `fewerTransfers` or `shorterDays` enables them |
| `days`, `gapMinutes`, `transfers` | Integer measures, counted whether or not their penalties are enabled: occupied days, minutes between classes on the same day and campus changes                                                                                                                                                                                                                   |
| `longestDay`                      | Integer minutes from the first start to the last end of the plan's longest day                                                                                                                                                                                                                                                                                    |
| `outsideMinutes`                  | Integer minutes outside the preferred window                                                                                                                                                                                                                                                                                                                      |
| `omitted`                         | Only when the request lists optional courses: the codes of the optional courses the plan leaves out                                                                                                                                                                                                                                                               |

The measures and penalties are weekly figures, as explained below for terms with part-of-term
meetings.

### Preferences

Both scheduling endpoints take the same `preferences` object. Every field is required and
none has a default. Times are integer minutes after midnight.

| Field                                                        | Value                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `travelMinutes`                                              | Integer from 0 to 180, the buffer needed between meetings at different known campuses                                                                                                                                                                       |
| `earliest`, `latest`                                         | Integers from 0 to 1439 and from 1 to 1440, with `earliest` before `latest`, bounding the preferred window                                                                                                                                                  |
| `openOnly`                                                   | `true` or `false`. When `true`, an option is eligible only if all its sections are open                                                                                                                                                                     |
| `minimizeGaps`, `fewerDays`, `fewerTransfers`, `shorterDays` | `true` or `false` each, enabling the penalty for gap minutes, occupied days, campus changes or daily span beyond eight hours                                                                                                                                |
| `preferredInstructors`                                       | Array of at most 40 instructor `id` values from course sections, each a non-blank string of at most 129 characters                                                                                                                                          |
| `pinned`                                                     | Array of at most 48 class numbers, each a string of 1 to 8 digits                                                                                                                                                                                           |
| `excluded`                                                   | Array of at most 200 class numbers, each a string of 1 to 8 digits                                                                                                                                                                                          |
| `blocked`                                                    | Array of at most 30 times to keep free, each an object with required integers `day` from 1 to 7, `start` from 0 to 1439 and `end` from 1 to 1440, with `start` before `end`. An option with a meeting that overlaps a blocked time on its day is ineligible |

Repeated entries in `preferredInstructors`, `pinned` and `excluded` count once. These
preferences rule out no option and add no penalty:

```json
{"travelMinutes": 0, "earliest": 0, "latest": 1440, "openOnly": false,
 "minimizeGaps": false, "fewerDays": false, "fewerTransfers": false, "shorterDays": false,
 "preferredInstructors": [], "pinned": [], "excluded": [], "blocked": []}
```

Pin or exclude class numbers. A choice must contain every pin for that course. A pin that
none of the requested courses lists returns 400 naming it, for
example `Pinned section 999 is not listed for these courses. Unpin to continue.` Excluded
class numbers that are no longer listed are ignored. Unknown times are ineligible.
Asynchronous courses have no meeting blocks. Intervals can touch except where a travel
buffer applies between known different campuses. Two meetings conflict only when they
share a weekday, their times overlap with any travel buffer, and their dates share a day
that falls on that weekday. A meeting without dates runs for the whole term, so sections
in different halves of a term can meet at the same time.

Every course is required unless it is listed in `optional`, up to ten codes of courses that
a plan may leave out. Each optional code must also be in `courses`, compared as course codes
are, ignoring case and surrounding spaces. An optional code missing from `courses` or listed
twice returns 400. A plan may leave out optional courses, but it always schedules at least
one course. Pins and exclusions narrow an optional course's options without requiring it.
When the request lists optional courses, each plan has `omitted`, the codes of the optional
courses it leaves out, in code order, or an empty array. The response then also has
`unavailable`, an object that maps each optional course without an eligible option, in code
order, to the reason, such as
`{"ENGL 1310": "ENGL 1310 has no eligible option. Check open seats."}`, or is empty. Every
plan leaves those courses out. Without optional courses, plans have no `omitted` field, the
response has no `unavailable` field, and responses are the same as when `optional` is absent.

Plans sort first by how many optional courses they leave out, fewest first. This order is
lexicographic, not a penalty, so a plan that includes one more optional course ranks ahead
whatever its penalty. Plans that leave out as many sort by their exact, unrounded penalty
total and then by each course's class numbers in course code order, with a course that is
left out after any of its sections. A plan's penalty counts only the courses it schedules. A
minute outside the preferred window costs two points. Missing a preferred instructor costs
90 per course, but only when one of that course's eligible options has a preferred
instructor. Enabled penalties add one per gap minute, 75 per occupied day, 45 per campus
change and one per minute of daily span beyond eight hours. The breakdown and unweighted
measures are included with each plan.

These rules score one week. To account for meetings held during part of the term, the
term's `starts` to `ends` dates are divided into periods on each date when a meeting of
any section of the requested courses starts and on the day after one ends. A meeting counts
in a period when its dates contain the period and its weekday occurs in it. Each weekday of
each period is scored with the rules above and weighted by the share of the term's dates on
that weekday that fall in the period. For example, a class held on 8 of a term's 17 Mondays
adds 8/17 of its Monday score. The penalty, each breakdown entry, `days`, `gapMinutes`,
`transfers` and `outsideMinutes` are these weekly averages rounded half up, so breakdown
entries may not add up to the penalty. A meeting held on every date of its weekday counts
fully however other sections divide the term, so a plan of whole-term meetings keeps its
weekly scores. `longestDay` is the longest day in any period. Because plans are ordered by
the unrounded total, plans showing the same penalty can still differ in rank. Periods in
which the same meetings count are combined, and more than 32 combined periods return 400.

Empty `plans` include `reasons` unless the search was truncated. A course without an
eligible option is named with the rules that removed its options. Otherwise the first
reason names a small set of courses that cannot be combined. It blames the travel buffer
only when those courses would fit without it. Each named course that also lost options to
a rule gets another line, such as
`ART 1300 also has options ruled out. Check unconfirmed times.` Optional courses can always
be left out, so plans are empty only when the required courses cannot be scheduled, and
reasons name only required courses. An optional course without an eligible option is left
out of every plan, and `unavailable` gives its reason whether or not plans exist. When every
course is optional and none has an eligible option, no plan exists, and `reasons` also names
each course.

A search stops early after trying 1,000,000 options, after completing 200,000 plans, which
cost far more to score, or when its time limit has passed. The limit is one second by
default and counts from the start of the search. Finding which options conflict, the search
itself and explaining an empty result read the clock whenever they have done a fixed amount
of work, counted in meetings compared, placed and scored in each ranking period, so a search
whose options are costly stops within a few milliseconds of the limit, as a cheap one does.
Building the options from the courses, merging those of a course that meet at the same times
and setting up the conflict table come first and count toward the limit, but do not stop
early, and neither does merging the eligible options again before an empty result is
explained. In a local test, everything before the first clock reading took a median of under
0.5 ms, and merging under 0.1 ms, for 480 options of five meetings or 30 options of 72
meetings. Reading, parsing and validating the request, turning a preview's groups into
courses and, for `generate`, loading the offerings happen before the search starts and are
not counted. In the [measurements](../benchmarks/README.md#schedule-search), synthetic
searches that are not crafted to defeat the bounds took at most 158 ms, even with the whole
node budget, in either of two consecutive runs. A stopped search sets `truncated` and
returns the best plans found so far. They are provisional, and an empty result does not
prove infeasibility. If the limit passes while an empty result is being explained, the
result is truncated and has no reasons. When the shorter limit of a busy server, described
below, stopped the search, the response also has `"busy": true`, and trying again when the
server is less busy may give the full ranking. That search took a whole charge unit, so for
a minute the address may only use the other slots, and a request that finds them all still
busy gets 429. Otherwise the response has no `busy` field. At most 480 eligible options are
accepted. Leaving out an optional course does not count as one. Missing offerings return 422.

Each client address may send a burst of 60 scheduling requests, then one per 250 ms. The
time its searches run is added up, and a request uses one of these, plus one more each time
that sum passes another whole 50 ms, so expensive searches delay an address's later
requests. The burst leaves room for students behind one campus address. Over time an address
can keep up about 3.2 requests a second whose searches take 12 ms, 2.9 whose searches take
19 ms and 2 whose searches take 49 ms. Faster requests use up the burst, so an address
sending a 12 ms search four times a second has about a minute before about one request in
five is refused. IPv6 addresses in the same /64 network count as one client, and a 6to4
address, in `2002::/16`, counts as the IPv4 address it is derived from. Both scheduling
endpoints share these limits.

Searches run in solver slots shared by all clients, one per processor and at least two. One
address may have fewer requests in flight than there are slots, three or one less than the
slots if that is fewer, so it cannot hold every slot. On a two-processor host that is one at
a time. A request over its address's limit in flight waits for one of them to finish and
then for a free slot, up to 200 ms in all, so students sharing an address, or a planner that
replaces a request still running, take turns when searches are short. As many requests per
address may wait as may run. Requests waiting for a slot take one in the order they arrived.

A search of 50 ms or more charges its address for a minute. Each search also adds its time
to a load kept for its address, which drains by 100 ms each second, and whenever the load
reaches 200 ms, the address counts as charged for a minute as well. That drain is about the
most search time an address's tokens allow over time for searches shorter than 50 ms, so
such searches charge it only when many come at once, as five of 49 ms one after another do.
An address sending a 12 ms search four times a second, or a 19 ms search three times a
second, is never charged, although its tokens run out after about one and seven minutes.
Every address in an IPv6 /48 network counts as charged while sixteen of its /64 networks
have been charged within the last minute, so a subscriber that moves to another /64 network
whenever one is charged has only about sixteen searches a minute treated as uncharged in
each /48 it holds. Fewer charged /64 networks, or any number that are not charged, charge no
other. Students on many /64 networks of a campus /48, or subscribers of a provider that
gives each of them a /64 or a /60 from one /48, are charged together only when sixteen of
their /64 networks are charged within a minute, such as by searches of 50 ms or more. This
protects subscribers only from each other: one subscriber holding a /60 or a larger prefix
can reach sixteen charged /64 networks alone, which charges every address in its /48 for a
minute, other subscribers of the same provider /48 included. That is the cost of grouping by
/48. A /56 is not counted apart, because it is one subscriber's network at some providers and
is shared by many at others. Searches from charged addresses share all but one slot with each
other, and only as many of their requests may wait for a slot as there are such slots. The last
slot is for the rest, and goes to the first of their waiting requests. A /48 with four /64
networks charged within the last minute is flagged, and requests from its uncharged
addresses take the last slot only when no request from an uncharged address outside a
flagged /48 waits for it, so that a subscriber moving between /64 networks, once four of
them have been charged, uses that slot
only when others leave it free, and a campus /48 whose students ran a few long searches
still has it then. A search that runs there because the other slots are busy stops after
50 ms, so the slot soon frees again whoever holds it. Uncharged addresses in one IPv4 /24 or
IPv6 /48 network may together have at most an eighth of the server's request threads waiting
for a slot, 8 by default, so one address pool cannot hold them all. Requests that would have
to wait beyond these limits are refused at once. A request keeps its place, and counts
against the limit it began to wait under, even if its address is charged, or its charge
ends, while it waits. Requests from eight or more pools can still hold every request thread,
each for up to 200 ms, and health checks and catalog reads then wait for a thread as well.
There is no limit on all waiting requests, because requests from enough address pools would
fill it and have ordinary scheduling requests refused at once.

A request over its address's rate, refused, or still waiting after 200 ms returns 429 with a
`Retry-After` header in seconds. A request that would be refused at once gets the same
response before its body is read. The API keeps request rates for the 4,096 most recently
seen clients, search time, loads and charges for the 4,096 most recently seen addresses,
and, for up to 4,096 recently used IPv6 /48 networks, the sixteen /64 networks in them
charged most recently. A load or charge pushed out by newer ones is forgotten. The API
counts every request in flight or waiting, in memory only, and does not log addresses.
Behind a proxy on a loopback or private address, the client address comes from
`X-Forwarded-For`. The header is ignored from other peers.

The properties `planner.schedule.client-burst`, `planner.schedule.client-interval` (for
example `250ms`), `planner.schedule.client-concurrency` and
`planner.schedule.tracked-clients` change the per-client limits, and
`planner.schedule.token-solver-time` the search time charged as one more request. A search
that long charges its address, and so does a load of four times that time, which drains by
that much every two seconds. That time also limits a search in the last slot when it is
shorter than the time limit. `planner.schedule.solver-slots`, `planner.schedule.slot-wait`
and `planner.schedule.time-limit` change the solver slots, the wait for an address's earlier
requests and a slot, and the time limit, and `server.tomcat.threads.max`, 64 by default, the
request threads and so the waiting limit per address pool. The matching environment
variables, such as `PLANNER_SCHEDULE_SOLVER_SLOTS` and `SERVER_TOMCAT_THREADS_MAX`, work
too. The service does not start unless there are at least two solver slots, requests in
flight per address are at least one and fewer than the solver slots, the burst and the
tracked clients are at least one, the client interval and the slot wait are not negative,
the time limit and the charged search time are positive, and every duration, and the burst
times the client interval, is under about 292 years, the most nanoseconds a signed 64-bit
count can hold. An address can owe at most about 73 years of requests, however long its
searches.

## Preview saved public listings

POST `/schedules/preview` with a JSON object of three required fields: `groups`, an array of
1–10 anonymous groups, and the [preferences](#preferences) and `limit` of a generate
request. The groups hold slots, which stand for sections, and their times. Every field
below is required unless the table says otherwise.

| Object | Field               | Value                                                                                                                                                    |
| ------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Group  | `slots`             | Array of 1–150 slots                                                                                                                                     |
| Group  | `options`           | Array of 1–120 allowed options, each an array of one to six distinct IDs of that group's slots                                                           |
| Group  | `optional`          | Optional, `true` or `false`. Absent or `null` means `false`                                                                                              |
| Slot   | `id`                | Integer from 1 to 1500, unique across groups                                                                                                             |
| Slot   | `open`, `preferred` | `true` or `false` each                                                                                                                                   |
| Slot   | `timing`            | `scheduled`, `async` or `unknown`                                                                                                                        |
| Slot   | `times`             | Array of at most 12 times, non-empty exactly when `timing` is `scheduled`                                                                                |
| Time   | `day`               | Integer from 1 (Monday) to 7                                                                                                                             |
| Time   | `start`, `end`      | Integers from 0 to 1439 and from 1 to 1440, with `start` before `end`                                                                                    |
| Time   | `zone`              | Integer campus zone from 0 to 100, where 0 denotes an unknown location                                                                                   |
| Time   | `from`, `to`        | Optional integer day offsets from 0 to 400, inclusive, given together with `from` no greater than `to`. Both absent or `null` for a time held throughout |

Offsets count days from a Monday that the browser chooses, so offset 0
and every multiple of seven fall on a Monday, and no calendar dates are sent. The offsets
must include a day that falls on the entry's `day`. Ranking periods then span from the
smallest `from` to the largest `to` in the request, or seven days from the smallest `from`
if that is shorter, entries without offsets run through that whole span, and a request
without offsets is scored by week. Counting a slot's times once for each option that lists
it, a request may hold at most 2,400 meeting blocks. Requests outside these limits
return 400. Use the reserved preference label `preferred` to score matching slots, and give
`pinned` and `excluded` as slot IDs written as strings, such as `"4"`. A group with
`optional` set to `true` works like an optional course. The service does not persist
previews. Conflicts, ranking periods, reasons, truncation and request limits work as for
generated schedules.

A preview response has the [fields](#response) of a generate response. Responses label the
groups C0, C1 and so on in request order and use these labels where a generate response uses
course codes: as the keys of a plan's `classes` and of `unavailable`, in `omitted`, and in
the sentences of `reasons` and `unavailable`. The values in `classes` are the IDs of the
slots in the chosen option, as strings in ascending order. The service never learns which
sections the slots stand for, so the client keeps that mapping: the planner numbers the
sections of the courses it sends from 1 and maps each label back to the course at that
position and each ID to its section. For example, this preview of one group whose only slot
meets on Wednesdays from 10:40 to 13:30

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

returns one plan that schedules slot 1 for group C0:

```json
{
  "plans": [{"classes": {"C0": ["1"]}, "penalty": 0,
    "breakdown": {"outsideHours": 0, "instructors": 0, "gaps": 0, "days": 0, "transfers": 0, "longDays": 0},
    "days": 1, "gapMinutes": 0, "transfers": 0, "longestDay": 170, "outsideMinutes": 0}],
  "reasons": [], "explored": 1, "completed": 1, "pruned": 0, "truncated": false
}
```

## Request errors

A scheduling request whose body breaks the rules above returns 400 with
`application/problem+json`, unless it is refused first: a request that the
[limits](#generate-schedules) would refuse at once, such as one over its address's rate,
returns 429 before its body is read. For the problems below, the `detail` names the field
by its path, with array positions counted from 0, and the rule it breaks, without repeating
a submitted value or the name of an unknown field. When a body has several problems, the
detail names one of them.

| Problem                                                                                                                                                                                                                      | Detail                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Not JSON, such as truncated input, characters after the object that are not a JSON value, or bytes that the request's charset cannot decode                                                                                  | `The request body is not valid JSON.`                                                                                                |
| Empty, `null`, not an object, or followed by another JSON value                                                                                                                                                              | `The request body must be a single JSON object.`                                                                                     |
| Beyond a limit of the JSON parser, such as a number of more than 1,000 digits, a field name longer than 50,000 bytes in UTF-8 or 50,000 UTF-16 code units in other charsets, or arrays and objects nested more than 500 deep | `The request body exceeds a JSON parser limit.`                                                                                      |
| Required field missing or `null`                                                                                                                                                                                             | `preferences.openOnly is required`                                                                                                   |
| Array entry `null`                                                                                                                                                                                                           | `preferences.blocked[0] must not be null`                                                                                            |
| Value of another type, including a fractional number for an integer and an empty or blank string for an integer or boolean                                                                                                   | `preferences.earliest must be an integer`, or `must be true or false`, `must be a string`, `must be an array` or `must be an object` |
| Unknown field, also when it is repeated or its value repeats a field                                                                                                                                                         | `preferences.blocked[0] has an unknown field. Known fields: day, start, end.`                                                        |
| Known field repeated in one object                                                                                                                                                                                           | `limit is repeated`                                                                                                                  |
| Integer out of range                                                                                                                                                                                                         | `limit must be between 1 and 20`, or `groups[0].options[0][0] is out of range` for a slot ID too large for an integer                |
| Text or array size                                                                                                                                                                                                           | `term must be at most 64 characters`, `courses must have 1 to 10 entries`                                                            |
| Blank text                                                                                                                                                                                                                   | `courses[0] must not be blank`                                                                                                       |
| Text pattern                                                                                                                                                                                                                 | `optional[0] must not contain control characters`, `groups[0].slots[0].timing must be scheduled, unknown or async`                   |
| Entry of `preferredInstructors`, `pinned` or `excluded`, named without a position since repeated entries count once                                                                                                          | `An entry in preferences.pinned must be a string`, `An entry in preferences.pinned must be a class number of 1 to 8 digits`          |
| Order of two fields                                                                                                                                                                                                          | `preferences.earliest must be before latest`, `preferences.blocked[0].start must be before end`                                      |

```sh
curl -sS http://127.0.0.1:8080/api/v1/schedules/generate -H 'Content-Type: application/json' \
  -d '{"term":"demo-2027","courses":["CSCE 1030"],"limit":5}'
```

```json
{"title":"Bad Request","status":400,"detail":"preferences is required"}
```

The remaining rules are checked after the body is read and return their own details, such
as `Duplicate courses`, `Optional courses must also be listed in courses`, `Invalid meeting
dates` or `Too many options. Pin sections to narrow the search.` For compatibility, an
integer or boolean may also be sent as a JSON string, such as `"5"` or `"true"`, a boolean as
an integer, where 0 is `false` and any other integer `true`, and a text field as a number but
not as a boolean. The string `"null"` counts as `null` for `from`, `to`, a group's `optional`
and the entries of `options`.

A method that a path does not support, such as `DELETE` on `/terms` or `GET` on
`/schedules/preview`, returns 405 with an `Allow` header that names the supported methods and
this `application/problem+json` body, which does not repeat the method:

```json
{"title":"Method Not Allowed","status":405,"detail":"The request method is not supported for this path."}
```

The web server refuses `TRACE` on every path before routing, with a 405 of its own in
Spring Boot's `application/json` error format, whose `path` field names the request path
without its query string.
