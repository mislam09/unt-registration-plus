# Benchmarks

These measure how much work the schedule search saves over trying every combination, how long it
takes near the API's limits, how the limits share a server between clients, and how fast the importer
and the catalog API are. The inputs are synthetic, except for the
[popular courses of Spring 2027](#popular-courses-of-a-real-term) and the
[grade releases](../docs/data.md#grade-records) in the runs about grades on myUNT. The figures come from an Apple M6 with 12 cores and
32 GiB, macOS 27.2.1 and OpenJDK 21.0.13.1.

## Schedule search

From `backend`, with Java 21, this takes about six minutes and writes
[scheduler.csv](scheduler.csv), [scheduler-scaling.csv](scheduler-scaling.csv) and
[scheduler-limits.csv](scheduler-limits.csv):

```sh
./mvnw -Dtest=SchedulerComparisonTest -Dplanner.report=../benchmarks/scheduler.csv test
```

The times cover the search itself, with setup and ranking, and leave out SQL, HTTP and rendering.
A _node_ is one option tried at any depth. _Pruned_ counts options skipped because they conflict,
cannot beat the plans kept or leave a later course without a compatible option. Other work was
running on the machine, with a one-minute load average of 2.4 to 4.3. Load changes the times and, in
searches that the time limit stops, the node counts.

### Against trying every combination

[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
runs the solver and an exhaustive baseline with the same conflict and scoring rules, and requires
the same ordered plans, scores and reasons from both. All 664 inputs match.

- **Seeded**: 3–6 courses with 3–5 options of two meetings each.
- **Varied**: 2–5 courses with linked labs, shared meeting times, closed and asynchronous
  sections, pins, exclusions, blocked times and varied preferences.
- **Campuses**: 3–5 courses of 3–6 sections at three campuses or an unknown one, with the
  campus-change and long-day penalties on.
- **Gaps**: 3–6 courses of 2–5 sections with short and long meetings on two days, where one course
  often fills the gap between others, with gaps as the only or the largest penalty.
- **5 × 20 and 6 × 15**: that many courses and options per course, on standard class times, with
  linked labs in about a third of the courses and four preference profiles.

Node counts are totals. Times are medians across inputs of each input's median: seven timed runs
for the first four tiers and three for the larger ones, after two warmups.

| Tier              | Inputs | No schedule | Baseline nodes | Solver nodes | Pruned | Baseline µs | Solver µs |
| ----------------- | -----: | ----------: | -------------: | -----------: | -----: | ----------: | --------: |
| Seeded, 3 courses |     30 |           0 |          2,780 |        1,721 |    992 |        24.2 |      22.8 |
| Seeded, 4 courses |     30 |           0 |         12,400 |        3,826 |  2,514 |        67.4 |      39.2 |
| Seeded, 5 courses |     30 |           0 |         56,320 |        7,773 |  5,432 |       200.6 |      53.7 |
| Seeded, 6 courses |     30 |           0 |        260,820 |       13,969 | 10,222 |       603.5 |      68.6 |
| Varied            |    120 |          34 |         13,853 |        1,578 |    736 |        23.2 |      22.5 |
| Campuses          |    200 |           2 |        215,279 |       17,462 | 13,446 |        46.1 |      23.7 |
| Gaps              |    200 |          24 |        189,878 |       10,489 |  7,232 |        36.1 |      23.6 |
| 5 × 20            |     12 |           0 |     19,973,744 |        8,066 |  7,107 |   151,619.0 |     213.6 |
| 6 × 15            |     12 |           2 |     55,428,340 |        2,761 |  2,326 |   339,075.0 |     188.7 |
| All               |    664 |          62 |     76,153,414 |       67,645 | 50,007 |        43.2 |      26.3 |

On three courses, setup takes as long as the solver saves. On the larger tiers it is about 700 to
1,800 times faster at the median, and it finished every input in under 0.6 ms.

The same command compares the two on 300 more inputs with part-of-term meetings, and on 940 of all
these inputs with some courses optional. They add no rows to the tables.

### Toward the request limits

This set runs the solver alone, with its limits of 1,000,000 nodes and 200,000 plans but no time
limit, on 3 to 10 courses with 5 to 40 options each, four preference profiles and five seeds.
Times are medians of five runs. No search reaches a limit.

| Courses × options | Inputs | No schedule | Median nodes | Max nodes | Truncated | Median ms | Max ms |
| ----------------- | -----: | ----------: | -----------: | --------: | --------: | --------: | -----: |
| 3 × 5             |     20 |          12 |            0 |        49 |         0 |      0.01 |   0.02 |
| 3 × 10            |     20 |           0 |           48 |        96 |         0 |      0.03 |   0.04 |
| 3 × 20            |     20 |           0 |          131 |       708 |         0 |      0.06 |   0.10 |
| 3 × 40            |     20 |           0 |           77 |       857 |         0 |      0.09 |   0.15 |
| 4 × 5             |     20 |           0 |         46.5 |       125 |         0 |      0.02 |   0.03 |
| 4 × 10            |     20 |           0 |           98 |       311 |         0 |      0.05 |   0.08 |
| 4 × 20            |     20 |           0 |        138.5 |       878 |         0 |      0.07 |   0.15 |
| 4 × 40            |     20 |           0 |          321 |     2,742 |         0 |      0.12 |   0.32 |
| 6 × 5             |     20 |          14 |           20 |       171 |         0 |      0.03 |   0.05 |
| 6 × 10            |     20 |           0 |          240 |       687 |         0 |      0.07 |   0.15 |
| 6 × 20            |     20 |           0 |        668.5 |     4,437 |         0 |      0.14 |   0.31 |
| 6 × 40            |     20 |           0 |        2,305 |    16,483 |         0 |      0.32 |   1.16 |
| 8 × 5             |     20 |          17 |         27.5 |       248 |         0 |      0.05 |   0.14 |
| 8 × 10            |     20 |           6 |        163.5 |       606 |         0 |      0.10 |   0.17 |
| 8 × 20            |     20 |           0 |      1,100.5 |    54,735 |         0 |      0.25 |   2.69 |
| 8 × 40            |     20 |           0 |      2,654.5 |   147,529 |         0 |      0.45 |   9.84 |
| 10 × 5            |     20 |          19 |            0 |       157 |         0 |      0.02 |   0.08 |
| 10 × 10           |     20 |           6 |          671 |     4,665 |         0 |      0.15 |   0.28 |
| 10 × 20           |     20 |           0 |     14,536.5 |    67,037 |         0 |      1.30 |   5.23 |
| 10 × 40           |     20 |           3 |     13,347.5 |   640,479 |         0 |      1.18 |  39.78 |

Gaps are the hardest preference, because a gap can shrink as courses are added. So a gap counts
toward the bound only for the minutes that the courses still to come cannot fill. Five inputs with
ten courses, 465 to 474 options and only the gap penalty take 38,028 to 253,068 nodes and 6 to 36
ms.

### Popular courses of a real term

The catalog of Spring 2027 has 187 courses with 1,843 sections. A course has 7 options at the median
and 85 at most, in ENGL 1320. Each row has 1,000 sets drawn at random from its 40 most-taken courses,
with the preferences that the planner starts with and at most 20 plans. The program that draws them
was written for these runs and is not in the repository. The load average was 6.8.

| Courses | No schedule | Median nodes | Max nodes | Truncated | Median ms | p99 ms | Max ms |
| ------: | ----------: | -----------: | --------: | --------: | --------: | -----: | -----: |
|       4 |         101 |          209 |     9,027 |         0 |      0.26 |   1.30 |    3.8 |
|       5 |         106 |          354 |    91,024 |         0 |      0.32 |   1.63 |    9.4 |
|       6 |         150 |          619 |    50,044 |         0 |      0.44 |   2.14 |    9.6 |
|       7 |         181 |          926 |    51,354 |         0 |      0.76 |   3.55 |    8.9 |

A set mostly has no schedule because one of its courses had no open section on that day. The answer
names the course and the setting to change.

With the memory limits of the server and two processors, the packaged planner answered 200 requests
of each kind one after another. A page of 12 courses took 5.6 ms at the median and 9.8 ms at p95. It
is 47 KB at the median, and the largest is 9 KB once the proxy has compressed it. A schedule of 4 to 6
courses took 6 to 8 ms at the median and at most 36 ms.

### Worst cases

Four requests in
[SearchLimitsTest](../backend/src/test/java/dev/untplanner/schedule/SearchLimitsTest.java) are built
to take as long as possible: ten groups whose options never clash, with every penalty on, most of
which show only in the last groups. They pass the API's validation. Each row adds a limit. Rows with
the one-second time limit are medians of three runs and the others are single runs.

| Options × meetings | Periods | Limits                |     Nodes | Plans | Median ms |
| ------------------ | ------: | --------------------- | --------: | ----: | --------: |
| 480 × 5            |       1 | Nodes                 | 1,000,000 |    66 |      79.2 |
| 480 × 5            |       1 | Nodes and plans       | 1,000,000 |    66 |      80.1 |
| 480 × 5            |       1 | Nodes, plans and time | 1,000,000 |    66 |      78.3 |
| 480 × 5            |      32 | Nodes                 | 1,000,000 | 1,100 |   1,485.0 |
| 480 × 5            |      32 | Nodes and plans       | 1,000,000 | 1,100 |   1,445.4 |
| 480 × 5            |      32 | Nodes, plans and time |   754,561 | 1,077 |   1,000.1 |
| 200 × 12           |      32 | Nodes                 | 1,000,000 |   353 |   3,568.0 |
| 200 × 12           |      32 | Nodes and plans       | 1,000,000 |   353 |   3,571.7 |
| 200 × 12           |      32 | Nodes, plans and time |   286,656 |   284 |   1,000.1 |
| 30 × 72            |      32 | Nodes                 |    88,572 |    60 | 100,621.9 |
| 30 × 72            |      32 | Nodes and plans       |    88,572 |    60 | 112,864.0 |
| 30 × 72            |      32 | Nodes, plans and time |       699 |    55 |   1,002.5 |

Counting nodes alone is not enough. The last request takes only 88,572 nodes, but each of its plans
has 720 meetings on one day, so it would run for about 100 seconds within both count limits. The
search reads the clock after a fixed amount of work instead of a fixed number of nodes, and stopped
within 2.5 ms of the limit.

## Sharing the server

These runs show what the [limits per address](../docs/api.md#request-limits), at their defaults, leave
for ordinary clients while others try to keep the server busy. The attacking clients sent a request
whenever they were allowed to, most of them built to search for the full second. The clients were
written for these runs and are not in the repository.

In each one-minute run, the ordinary clients sent 555 previews after the first ten seconds:

- from one IPv4 address each, three courses every 0.5 s, five courses every second, and six small
  courses three times a second;
- from five /64 networks of one IPv6 /48, the six small courses three times a second between them;
- from two /64 networks of another /48, three courses every 0.5 s and five courses every 5 s.

The last column counts the ordinary previews that got a 429, once for each run. The planner had two
solver slots, as it does on a server with two processors. Other work ran on the machine, so the counts
vary between runs.

| Attack                                                                                                  |       Refused |
| ------------------------------------------------------------------------------------------------------- | ------------: |
| Two requests at a time from each of ten /64 networks in different /48s                                  |             0 |
| Eight at a time, rotating through 64, 128 or 256 /64 networks of one /56                                |       0, 0, 0 |
| The same with each /64 network in a /56 of its own                                                      |       0, 0, 0 |
| Eight at a time from ten or twenty /48s, each from a new /64, beside two addresses with costly searches |          0, 0 |
| Eight at a time, rotating through 256 IPv4 addresses of one /24                                         |            11 |
| The same through 256 IPv6 /48s                                                                          |        14, 12 |
| The same through 1,024 IPv4 addresses                                                                   |           260 |
| The same through 1,024 IPv6 /48s                                                                        |      276, 279 |
| The same through 4,096 IPv6 /48s                                                                        | 346, 353, 370 |
| Thirty /64 networks, one request at a time, each search 20 to 40 ms                                     |       77, 100 |
| 48 connections with 217 KB requests from one /24, beside two addresses with costly searches             |        18, 15 |
| 150 connections with those requests from 4,096 IPv4 addresses, beside the same two                      |             0 |

A costly search charges its address, so each address gets about one search a minute in the slot kept
for ordinary use. It takes about a thousand addresses or /48 networks to have half of the ordinary
requests refused. With four slots and twelve requests at a time, 256 /48s had 9 refused, and about a
thousand addresses 179 to 195. During the run with 150 connections the health check took 54 ms at the
median and at most 109 ms.

**A campus on one /48.** While two other addresses sent costly searches, twenty /64 networks of one
/48 sent 12 ms searches 14 times a second between them. None of 693 were refused while five more /64
networks of that /48 each ran a search of about 100 ms every 30 s. With twenty-four such networks the
whole /48 was charged, and 254 of 693 were refused.

**Catalog reads.** A scripted student at a brisk pace searched, filtered, opened twelve courses with
their grades, saved six and reloaded three times. That took 47 catalog reads and 10 schedule requests
in 19 s. By those times, the catalog limit admits 21 such students who start at the same moment
behind one address, and the schedule limit 8.

**Grades on myUNT.** The extension shows grades without a click, so each page a student opens there
sends one or two catalog reads. These runs gave the packaged planner, its proxy and PostgreSQL with
both grade releases a fifth of two processors, which is what the server has once its CPU credits are
used up. Scripted students opened pages of search results with up to 50 courses, and half as often the
class options of one course.

| Students, and what other addresses sent                                                    | Requests | Refused | Failed | Median |    p95 | Longest |
| ------------------------------------------------------------------------------------------ | -------: | ------: | -----: | -----: | -----: | ------: |
| 300 behind one address, all starting within a minute, a page every 12 s on average         |    9,157 |       0 |      0 |   4 ms |  53 ms |  0.27 s |
| 100 at addresses of their own, while one asks for the 50 largest courses on 50 connections |      578 |       0 |      0 | 153 ms | 363 ms |  0.84 s |
| The same, while 16 addresses share 50 such connections                                     |      578 |       0 |      0 | 232 ms | 1.00 s |  1.73 s |
| The same, while 16 addresses have 50 such connections each                                 |      578 |       0 |      0 | 4.68 s | 6.82 s |  8.33 s |

A request counts as failed when the extension's one retry gets no answer either. The connections send
their next request as soon as they have an answer, or 20 ms after a refusal. The one address had
82,000 of its 87,000 requests refused. Without such an address, and with 16 of the students' requests
at a time, the planner answered 106 a second.

## Catalog, import and HTTP

With Docker and the [importer's environment](../docs/development.md#importer) set up, run this
from the repository root. It replaces [catalog-results.json](catalog-results.json).

```sh
./benchmarks/run.sh
```

The script builds the packaged app in a disposable Compose project on loopback ports 55438 and
18082, and removes it on exit. `BENCH_DB_PORT` and `BENCH_API_PORT` choose other ports. All
requests come from one address, so [compose.yaml](compose.yaml) raises the per-address limit for
the run.

The figures are from one local run on the same machine, with PostgreSQL 17.12 and Java 21 in arm64
containers on four CPUs and 5 GiB. They include no internet latency. The one-minute load average
was 2.0 to 2.4.

**Import.** A term of 1,000 courses, 8,000 sections and 16,000 meetings took 0.3658 s from
validation to commit, or 21,870 sections a second.

**HTTP.** Times include the response and JSON decoding. p95 is by nearest rank.

| Operation                               | Samples | Median ms |  p95 ms |
| --------------------------------------- | ------: | --------: | ------: |
| Four consecutive course detail requests |      30 |     5.815 |   8.800 |
| Same four courses in one batch          |      30 |     1.991 |   4.381 |
| Search with 50 concurrent clients       |   5,000 |    43.035 | 101.154 |

The search row is 50 threads sending 100 requests each, evenly split between course codes, titles,
subject with weekday and availability, and instructor with mode. It ran at 1,027.5 requests a
second.

**Index.** Finding one course's eight sections took 0.014 ms at the median with the index
PostgreSQL chooses, and 0.255 ms with index scans turned off, over 25 lookups after five warmups.
This is SQL execution alone.
