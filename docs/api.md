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
