# Planner API

The development base URL is `http://127.0.0.1:8080/api/v1`. Reads return JSON.
Course codes use a space between subject and number. Class numbers are strings scoped
to a term. Times use local minutes after midnight, with Monday numbered 1 and Sunday 7.

| Method and path | Parameters and response |
| --- | --- |
| GET /health | Database readiness. Returns 503 if unavailable. |
| GET /terms | Term dates, source, data kind and collection date. |
| GET /courses | Required `term`. Returns `items` and `hasMore`. |
| GET /courses/{code} | Full offering for `term`, or 404. |
| GET /courses/batch | Required `term` and up to 16 comma-separated `codes`. Missing courses are omitted. |
| GET /grades | Required `code`. Counts grouped by period, source, grading convention and historical instructor label. Empty array if unavailable. |

Search by code, title, class number or instructor using `q`. Optional filters include
`subject`, `instructor`, `status` (Open, Closed, Waitlist, Unknown), `campus`, `mode`,
`credits`, `day`, `from` and `to`. Time bounds contain a meeting on the specified day.
Use `offset` and `limit` (default 15, maximum 40). Invalid filters return 400.
The `matches` array identifies sections satisfying the search. All sections stay
available for inspecting linked options. Each nested `options` array is an indivisible
selection of class numbers.

```sh
curl -fsS 'http://127.0.0.1:8080/api/v1/courses?term=demo-2027&q=CSCE&day=2&status=Open'
curl -fsS 'http://127.0.0.1:8080/api/v1/grades?code=MATH%201710'
```

## Generate schedules

POST `/schedules/generate` with JSON, up to 10 distinct courses and a result limit of 1–20.

```json
{
  "term": "demo-2027",
  "courses": ["CSCE 1030", "MATH 1710", "ENGL 1310"],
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

Pin or exclude class numbers. All courses are required. A choice must contain every pin
for that course. Unknown times are ineligible. Asynchronous courses have no meeting blocks.
Intervals can touch except where a travel buffer applies between known different campuses.

Plans sort by ascending penalty and then by course and class numbers. A minute outside the
preferred window costs two points. Missing a preferred instructor costs 90 per applicable
course. Enabled penalties add one per gap minute, 75 per occupied day, 45 per campus change
and one per minute of daily span beyond eight hours. The breakdown and unweighted measures
are included with each plan.

Empty `plans` can include conflict `reasons`. If `truncated` is true the 250,000-node
budget was reached. The returned plans are provisional and an empty result does not prove
infeasibility. At most 480 eligible options and four concurrent solver requests are accepted.
Stale sections return 400, missing offerings 422 and saturated workers 429.
