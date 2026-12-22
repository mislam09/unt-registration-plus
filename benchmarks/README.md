# Benchmarks

These measure how much work the schedule search saves over trying every combination, how long it
takes near the API's limits, how the limits share a server between clients, and how fast the importer
and the catalog API are. Every input is synthetic, except that the runs about grades on myUNT read the
[grade releases](../docs/data.md#grade-records). The figures come from an Apple M6 with 12 cores and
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
running on the machine during the first two sets, with a one-minute load average of 3.4 to 5.4,
and of 1.3 to 3.0 during the third. Load changes the times and, in searches that the time limit
stops, the node counts.

### Against trying every combination

[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
runs the solver and an exhaustive baseline with the same conflict and scoring rules, and requires
the same ordered plans, scores and reasons from both. All 464 inputs match.

- **Seeded**: 3–6 courses with 3–5 options of two meetings each.
- **Varied**: 2–5 courses with linked labs, shared meeting times, closed and asynchronous
  sections, pins, exclusions, blocked times and varied preferences.
- **Campuses**: 3–5 courses of 3–6 sections at three campuses or an unknown one, with the
  campus-change and long-day penalties on.
- **5 × 20 and 6 × 15**: that many courses and options per course, on standard class times, with
  linked labs in about a third of the courses and four preference profiles.

Node counts are totals. Times are medians across inputs of each input's median: seven timed runs
for the first three tiers and three for the larger ones, after two warmups.

| Tier              | Inputs | No schedule | Baseline nodes | Solver nodes | Pruned | Baseline µs | Solver µs |
| ----------------- | -----: | ----------: | -------------: | -----------: | -----: | ----------: | --------: |
| Seeded, 3 courses |     30 |           0 |          2,780 |        1,979 |    775 |        15.4 |      15.6 |
| Seeded, 4 courses |     30 |           0 |         12,400 |        6,220 |  2,924 |        47.4 |      32.6 |
| Seeded, 5 courses |     30 |           0 |         56,320 |       18,395 |  9,449 |       162.3 |      73.0 |
| Seeded, 6 courses |     30 |           0 |        260,820 |       41,017 | 24,625 |       424.0 |     142.1 |
| Varied            |    120 |          34 |         13,853 |        1,740 |    694 |        21.3 |      21.4 |
| Campuses          |    200 |           2 |        215,279 |       17,462 | 13,446 |        37.6 |      18.0 |
| 5 × 20            |     12 |           0 |     19,973,744 |       16,280 | 12,703 |   120,963.9 |     235.1 |
| 6 × 15            |     12 |           2 |     55,428,340 |       16,987 | 12,417 |   336,657.4 |     247.5 |
| All               |    464 |          38 |     75,963,536 |      120,080 | 77,033 |        39.3 |      22.3 |

On three courses, setup takes as long as the solver saves. On the larger tiers it is about 500 to
1,400 times faster at the median, and it finished every input in under 0.7 ms.

The same command compares the two on 300 more inputs with part-of-term meetings, and on 740 of all
these inputs with some courses optional. They add no rows to the tables.

### Toward the request limits

This set runs the solver alone, with its limits of 1,000,000 nodes and 200,000 plans but no time
limit, on 3 to 10 courses with 5 to 40 options each, four preference profiles and five seeds.
Times are medians of five runs.

| Courses × options | Inputs | No schedule | Median nodes | Max nodes | Truncated | Median ms | Max ms |
| ----------------- | -----: | ----------: | -----------: | --------: | --------: | --------: | -----: |
| 3 × 5             |     20 |          12 |            0 |        51 |         0 |      0.00 |   0.02 |
| 3 × 10            |     20 |           0 |         51.5 |       114 |         0 |      0.03 |   0.06 |
| 3 × 20            |     20 |           0 |          210 |       852 |         0 |      0.07 |   0.13 |
| 3 × 40            |     20 |           0 |          120 |     1,156 |         0 |      0.09 |   0.29 |
| 4 × 5             |     20 |           0 |           86 |       190 |         0 |      0.03 |   0.05 |
| 4 × 10            |     20 |           0 |          125 |       431 |         0 |      0.05 |   0.11 |
| 4 × 20            |     20 |           0 |        261.5 |     1,466 |         0 |      0.09 |   0.45 |
| 4 × 40            |     20 |           0 |          390 |     6,178 |         0 |      0.19 |   0.76 |
| 6 × 5             |     20 |          14 |           20 |       266 |         0 |      0.03 |   0.07 |
| 6 × 10            |     20 |           0 |          678 |     4,815 |         0 |      0.13 |   0.96 |
| 6 × 20            |     20 |           0 |        2,606 |    16,344 |         0 |      0.38 |   1.21 |
| 6 × 40            |     20 |           0 |      9,442.5 |    78,692 |         0 |      0.71 |   5.15 |
| 8 × 5             |     20 |          17 |         27.5 |       248 |         0 |      0.07 |   0.23 |
| 8 × 10            |     20 |           6 |        278.5 |    13,360 |         0 |      0.11 |   1.47 |
| 8 × 20            |     20 |           0 |        3,471 |   126,038 |         0 |      0.42 |   4.78 |
| 8 × 40            |     20 |           0 |        8,232 |   661,372 |         0 |      0.92 |  40.22 |
| 10 × 5            |     20 |          19 |            0 |       157 |         0 |      0.02 |   0.07 |
| 10 × 10           |     20 |           6 |        1,688 |    22,782 |         0 |      0.19 |   2.41 |
| 10 × 20           |     20 |           0 |     48,862.5 |   660,190 |         0 |      2.16 |  35.07 |
| 10 × 40           |     20 |           3 |       32,993 | 1,000,000 |         1 |      2.46 |  32.09 |

One of the 400 searches reached the node limit. It needs 2,010,450 nodes, and within the limit its
best plan scores 1,610 against an optimum of 865.

Gaps are the hardest preference, because a gap can shrink as courses are added and so gives no
bound. Five inputs with ten courses, 465 to 474 options and only the gap penalty all use the full
node limit, in 47 to 153 ms.

### Worst cases

Four requests in
[SearchLimitsTest](../backend/src/test/java/dev/untplanner/schedule/SearchLimitsTest.java) are
built so that nothing can be pruned: ten groups whose options never clash, with every penalty on.
They pass the API's validation. Each row adds a limit. Rows with the one-second time limit are
medians of three runs and the others are single runs.

| Options × meetings | Periods | Limits                |     Nodes |   Plans | Median ms |
| ------------------ | ------: | --------------------- | --------: | ------: | --------: |
| 480 × 5            |       1 | Nodes                 | 1,000,000 | 979,160 |   1,908.2 |
| 480 × 5            |       1 | Nodes and plans       |   204,263 | 200,000 |     395.3 |
| 480 × 5            |       1 | Nodes, plans and time |   204,263 | 200,000 |     390.0 |
| 480 × 5            |      32 | Nodes                 | 1,000,000 | 979,160 |   4,804.6 |
| 480 × 5            |      32 | Nodes and plans       |   204,263 | 200,000 |     994.7 |
| 480 × 5            |      32 | Nodes, plans and time |   204,263 | 200,000 |     998.1 |
| 200 × 12           |      32 | Nodes                 | 1,000,000 | 949,995 |  13,950.2 |
| 200 × 12           |      32 | Nodes and plans       |   210,536 | 200,000 |   2,950.2 |
| 200 × 12           |      32 | Nodes, plans and time |    71,327 |  67,753 |   1,000.1 |
| 30 × 72            |      32 | Nodes                 |    88,572 |  59,049 | 105,042.7 |
| 30 × 72            |      32 | Nodes and plans       |    88,572 |  59,049 | 106,391.5 |
| 30 × 72            |      32 | Nodes, plans and time |       815 |     540 |   1,002.1 |

Counting nodes alone is not enough. The last request has only 59,049 plans, but each one has 720
meetings on one day, so it would run for about 106 seconds within both count limits. The search
reads the clock after a fixed amount of work instead of a fixed number of nodes, and stopped
within 2.1 ms of the limit.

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
