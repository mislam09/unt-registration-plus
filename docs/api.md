# Planner API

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

| Method and path | Parameters and response |
| --- | --- |
| GET /health | Database readiness: `{"status":"up"}`, or 503 with `{"status":"unavailable"}`. The database is asked at most once a second, and checks in between repeat its last answer. |
| GET /terms | Term dates, source, data kind and collection date. |
| GET /courses | Required `term`. Returns `items` and `hasMore`. |
| GET /courses/{code} | Full offering for `term`, or 404. |
| GET /courses/batch | Required `term` and up to 16 comma-separated `codes`. Missing courses are omitted. |
| GET /grades | Required `code`. Counts grouped by period, source, grading convention and historical instructor label. Periods run newest first, with Fall before Summer and Spring. Empty array if unavailable. |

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
client, and behind a proxy on a loopback or private address the client address comes from
`X-Forwarded-For`. The header is ignored from other peers. There is no limit on catalog
requests in flight. A request over the limit, a preflight included, returns 429 with a
`Retry-After` header in whole seconds and this `application/problem+json` body:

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

POST `/schedules/generate` with JSON, up to 10 distinct courses and a result limit of 1–20.
Both scheduling endpoints limit request bodies to 256 KiB, including chunked transfers.
Oversized requests return 413. Unknown or repeated fields, trailing JSON and fractional
minutes return 400. Use integer minutes for all times. Validation errors return
`application/problem+json`.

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
default and counts from the start of the search. The search reads the clock whenever it has
done a fixed amount of work, counted in meetings placed and scored in each ranking period, so
a search whose options are costly stops within a few milliseconds of the limit, as a cheap
one does. In the [measurements](../benchmarks/README.md#schedule-search), synthetic searches
that are not crafted to defeat the bounds took at most 128 ms, even with the whole node
budget, and at most 202 ms on a loaded machine. A stopped search sets `truncated` and
returns the best plans found so far. They are provisional, and an empty result does not
prove infeasibility. At most 480 eligible options are accepted. Leaving out an optional
course does not count as one. Missing offerings return 422.

Each client address may send a burst of 60 scheduling requests, then one per 250 ms. A
request uses one of these, plus one more for each whole 50 ms its search ran, so expensive
searches delay an address's later requests. The burst leaves room for students behind one
campus address. IPv6 addresses in the same /64 network count as one client. Both scheduling
endpoints share these limits. Searches run in solver slots shared by all clients, one per
processor and at least two. One address may have fewer requests in flight than there are
slots, three or one less than the slots if that is fewer, so it cannot hold every slot. On a
two-processor host that is one at a time. A request over its address's limit in flight waits
for one of them to finish and then for a free slot, up to 200 ms in all, so students sharing
an address, or a planner that replaces a request still running, take turns when searches
are short. As many requests per address may wait as may run, and further ones are refused at
once. For a minute after an address is charged for search time, its searches share all but
one slot with other such addresses, so the last slot stays free for the rest. A request over
its address's rate, refused, or still waiting after 200 ms returns 429 with a `Retry-After`
header in seconds. The API keeps request rates and the time of the last charge for the 4,096
most recently seen clients and counts every request in flight or waiting, in memory only,
and does not log addresses. Behind a proxy on a loopback or private address, the client address
comes from `X-Forwarded-For`. The header is ignored from other peers.

The properties `planner.schedule.client-burst`, `planner.schedule.client-interval` (for
example `250ms`), `planner.schedule.client-concurrency` and
`planner.schedule.tracked-clients` change the per-client limits, and
`planner.schedule.token-solver-time` the search time charged as one more request.
`planner.schedule.solver-slots`, `planner.schedule.slot-wait` and
`planner.schedule.time-limit` change the solver slots, the wait for an address's earlier
requests and a slot, and the time limit. The matching `PLANNER_SCHEDULE_*` environment
variables, such as `PLANNER_SCHEDULE_SOLVER_SLOTS`, work too. The service does not start
unless requests in flight per address are at least one and fewer than the solver slots, the
time limit and the charged search time are positive, the slot wait is not negative, and
every duration is under about 292 years, the most nanoseconds a signed 64-bit count can
hold.

## Preview saved public listings

POST `/schedules/preview` accepts one to ten anonymous `groups`, the same preferences and
result limit. Each group has 1–150 `slots` and 1–120 allowed `options`, each listing one to
six distinct IDs of that group's slots. A slot has an `id` from 1 to 1500, unique across
groups, booleans `open` and `preferred`, a `timing` value (scheduled, async or unknown) and
a `times` array of at most 12 entries that is non-empty exactly when the slot is scheduled.
Time entries contain day, start and end, with start before end, and an integer campus
`zone` from 0 to 100 (0 denotes an unknown location). An entry held for only part of the
term also has integer day offsets `from` and `to`, inclusive, given together with 0 ≤
`from` ≤ `to` ≤ 400. Offsets count days from a Monday that the browser chooses, so offset 0
and every multiple of seven fall on a Monday, and no calendar dates are sent. The offsets
must include a day that falls on the entry's `day`. Ranking periods then span from the
smallest `from` to the largest `to` in the request, or seven days from the smallest `from`
if that is shorter, entries without offsets run through that whole span, and a request
without offsets is scored by week. Counting a slot's times once for each option that lists
it, a request may hold at most 2,400 meeting blocks. Requests outside these limits return
400. Use the reserved preference label `preferred` to score matching slots. Responses label
the groups C0, C1 and so on in request order, and the browser maps these labels and the
numeric slot IDs back to the local course records. A group with `optional` set to `true`
works like an optional course: plans may leave it out and then list its label in `omitted`,
and `unavailable` uses its label as the key and in the reason.
When `optional` is absent, null or false, the group is required. The service does not
persist previews. Conflicts, ranking periods, reasons, truncation and request limits work
as for generated schedules.
