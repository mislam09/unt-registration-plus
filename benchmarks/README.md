# Reproducing the measurements

## Schedule search

From `backend`, run the following on Java 21. It writes [scheduler.csv](scheduler.csv),
[scheduler-scaling.csv](scheduler-scaling.csv) and [scheduler-limits.csv](scheduler-limits.csv)
and takes about six minutes.

```sh
./mvnw -Dtest=SchedulerComparisonTest -Dplanner.report=../benchmarks/scheduler.csv test
```

[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
compares the optimized solver with exhaustive enumeration, which has no budget. Neither has
a time limit in the comparison. Both share eligibility, time-conflict, meeting-date and
scoring rules. The ordered plans, scores and `reasons` must match exactly. Without a report
path the same comparison runs as an ordinary test. Every input is synthetic. The test
generates the courses, sections and preferences from fixed seeds, so each run sees the same
inputs.

- **Seeded**: the original 120 inputs, 3–6 courses with 3–5 options of two meetings each.
- **Varied**: 120 inputs with 2–5 courses, linked lecture and lab bundles, sections that
  share meeting times, unknown, asynchronous and closed sections, preferred instructors,
  pins, exclusions including a stale class number, blocked times, varied preferences and
  result limits of 1, 5 and 20.
- **Campuses**: 200 inputs with 3–5 courses of 3–6 sections. Sections meet on one to three
  of three days between 7:00 and 22:50, and each meeting is at one of three campuses or at
  an unknown location, so days often run past eight hours. Campus-change and long-day
  penalties are on. Gaps, the hour window and the open-seat filter are off, which keeps
  those bounds close to the final score. Fewer days and a 10-minute travel buffer vary, and
  each input asks for one plan.
- **5 × 20 and 6 × 15**: 12 inputs each with that many courses and options per course.
  Sections use standard MWF and TR times, and about a third of courses pair lectures with
  labs.

The larger inputs rotate through four preference profiles. **Planner** uses a 20-minute
travel buffer, a 9:00–17:00 window, open seats only and the gap, campus-change and long-day
penalties. **All** adds fewer days. **Favorites** also prefers two of six instructors.
**Ties** turns off every penalty, the travel buffer and the open-seat filter, so plans
differ only by class numbers.

The same command also runs `partTermResultsAgreeWithEnumeration`, which applies the
comparison, including each plan's unrounded total over date periods, to 300 more synthetic
inputs with 2–5 courses of 2–6 sections. Whole-term sections sit beside eight-week halves
at the same times, overlapping and disjoint date ranges, one-week ranges and short ranges
whose overlap can miss a meeting's weekday. Some sections change pattern at mid-term or
repeat another section's times with other dates. Terms of 105–118 days start on any
weekday, and every third input takes its span from the dated meetings, as previews do. The
inputs rotate through all penalties with preferred instructors, the planner profile, campus
changes and long days in an open window, and random preferences, with limits of 1, 5
and 20. The test requires that some plans hold meetings whose times overlap on the same
weekday but never on the same date, and that dates change some rankings. These inputs add no
CSV rows, so the first two tables below, from scheduler.csv and scheduler-scaling.csv, cover
whole-term meetings only.

The optimized solver merges sections with identical meeting times, dates and instructor
match into one branch, indexes conflicts and checks that every later course keeps a
compatible option. It bounds each branch by window, instructor, day, campus-change and
long-day penalties, weighted by date period and weekday as in the final ranking, and
breaks equal penalties by class numbers. A node counts an attempted option at any depth.
Pruned counts options skipped because they conflict, cannot beat the current top plans or
leave a later course without a compatible option. An overestimated bound would prune the
best plan, so [SchedulerTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerTest.java)
and [PartTermTest](../backend/src/test/java/dev/untplanner/schedule/PartTermTest.java) also
check the running day, campus-change and long-day totals against the final scoring after
random placements and removals, with weekly and part-term meetings.

The three tables in this section come from the CSVs measured at `245ef6f` on 2026-12-21, in
the second of two consecutive runs of the command above. The comparisons with the first run
come from its CSVs in [first-run](first-run). The CSVs record neither the run time above nor
the load averages, which are one-minute averages sampled during each run.

On an Apple M6 with 12 cores and 32 GiB, macOS 27.2.1 arm64 and OpenJDK 21.0.13.1, all 464
ordered results and reasons matched and neither solver truncated. 38 inputs have no
schedule. Each CSV row reports the median of seven timed runs for seeded, varied and campus
inputs, three for the larger tiers, after two warmups, alternating which solver runs first.
Table node counts are totals and times are medians across inputs. Other work ran on the
machine while this table and the scaling table below were measured, with a load average
between 3.4 and 5.4. In the first run, with a load average between 1.2 and 1.7, the tier
medians in this table differed from these by −15% to +10%, except enumeration of the varied
tier, which took 16.7 µs.

| Tier              | Inputs | No schedule | Enumeration nodes | Optimized nodes | Pruned | Enumeration µs | Optimized µs |
| ----------------- | -----: | ----------: | ----------------: | --------------: | -----: | -------------: | -----------: |
| Seeded, 3 courses |     30 |           0 |             2,780 |           1,979 |    775 |           15.4 |         15.6 |
| Seeded, 4 courses |     30 |           0 |            12,400 |           6,220 |  2,924 |           47.4 |         32.6 |
| Seeded, 5 courses |     30 |           0 |            56,320 |          18,395 |  9,449 |          162.3 |         73.0 |
| Seeded, 6 courses |     30 |           0 |           260,820 |          41,017 | 24,625 |          424.0 |        142.1 |
| Varied            |    120 |          34 |            13,853 |           1,740 |    694 |           21.3 |         21.4 |
| Campuses          |    200 |           2 |           215,279 |          17,462 | 13,446 |           37.6 |         18.0 |
| 5 × 20            |     12 |           0 |        19,973,744 |          16,280 | 12,703 |      120,963.9 |        235.1 |
| 6 × 15            |     12 |           2 |        55,428,340 |          16,987 | 12,417 |      336,657.4 |        247.5 |
| All               |    464 |          38 |        75,963,536 |         120,080 | 77,033 |           39.3 |         22.3 |

The seeded tier needs 67,611 optimized nodes, down from 88,546 in an older CSV committed at
`0d2b9cb`. Setup for merging and indexing offsets the nodes saved on three-course inputs,
which take about as long as enumeration at the median, 15.6 µs against 15.4 µs.
Enumeration of a 6 × 15 input took up to 4.8 s. The optimized solver finished every larger
input in under 0.7 ms.

`scalesTowardRequestLimits` runs only the optimized solver, with its budgets of 1,000,000
nodes and 200,000 completed plans but no time limit, on 3, 4, 6, 8 and 10 courses with 5,
10, 20 and 40 options each, four profiles and five seeds. A truncated search is rerun
without a budget to find the best penalty. Times are medians of five runs. With 20 inputs
per row, a median falls between two inputs and is their mean.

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

The one truncated input has ten courses with preferred instructors. It needs 2,010,450
nodes, and within the budget its best plan scores 1,610 against an optimum of 865. A
250,000-node budget would have stopped 8 of the 400 searches and a 500,000-node budget 3.

Gap minutes can fall when another course fills a gap, so they never bound a branch. The same
test adds five gaps-only inputs with ten courses and 465–474 options, where every lower
bound is zero and only conflicts prune. Each used the full node budget, taking 47–153 ms.
Every truncated search in scheduler-scaling.csv stopped at the node budget, so the plan cap
stopped none of the 405 searches, and the gaps-only inputs are the slowest searches in the
file. The first run matched every node count, penalty and truncation flag in scheduler.csv
and scheduler-scaling.csv. Its medians in the scaling table were within 0.09 ms of these,
and the gaps-only inputs took 52–158 ms.

### Crafted worst cases

`stopsCraftedSearches` writes [scheduler-limits.csv](scheduler-limits.csv). Its four
synthetic previews are built by `crafted` and `bundled` in
[SearchLimitsTest](../backend/src/test/java/dev/untplanner/schedule/SearchLimitsTest.java)
and pass the endpoint's request validation. Each has ten groups whose options never clash,
so every combination is a plan, with the gap, day, campus-change and long-day penalties on
in an all-day window. Gaps keep each plan above the bounds, so nothing is pruned. In the
`crafted` inputs, options have one slot with five twenty-minute meetings a week, or twelve
in the 200-option input, which makes 2,400 meeting blocks, the request limit. Dated meetings
start on one of 32 Mondays and run to day offset 400, which gives the 32 ranking periods the
API accepts. The `bundled` input has three options per group, each of six slots with twelve
one-minute Monday meetings, 2,160 blocks in all, so a plan holds 720 meetings on one day.
Two meetings of each option start on one of 32 Mondays and the rest on offset 0, and all run
to offset 400, which again gives 32 periods. Placing one of its options shifts every meeting
already on the day, and scoring a plan visits each of its 720 meetings in every period, so
its nodes cost the most. Rows without a time limit are single runs. The others are medians
of three after two warmups, with the one-second default limit. These searches ran with a
load average between 1.3 and 3.0.

| Options × meetings | Periods | Limits                |     Nodes | Completed plans | Median ms |
| ------------------ | ------: | --------------------- | --------: | --------------: | --------: |
| 480 × 5            |       1 | Nodes                 | 1,000,000 |         979,160 |   1,908.2 |
| 480 × 5            |       1 | Nodes and plans       |   204,263 |         200,000 |     395.3 |
| 480 × 5            |       1 | Nodes, plans and time |   204,263 |         200,000 |     390.0 |
| 480 × 5            |      32 | Nodes                 | 1,000,000 |         979,160 |   4,804.6 |
| 480 × 5            |      32 | Nodes and plans       |   204,263 |         200,000 |     994.7 |
| 480 × 5            |      32 | Nodes, plans and time |   204,263 |         200,000 |     998.1 |
| 200 × 12           |      32 | Nodes                 | 1,000,000 |         949,995 |  13,950.2 |
| 200 × 12           |      32 | Nodes and plans       |   210,536 |         200,000 |   2,950.2 |
| 200 × 12           |      32 | Nodes, plans and time |    71,327 |          67,753 |   1,000.1 |
| 30 × 72            |      32 | Nodes                 |    88,572 |          59,049 | 105,042.7 |
| 30 × 72            |      32 | Nodes and plans       |    88,572 |          59,049 | 106,391.5 |
| 30 × 72            |      32 | Nodes, plans and time |       815 |             540 |   1,002.1 |

Every search of the `crafted` inputs was truncated. The bundled input has only 3^10 =
59,049 plans, so it finished within both budgets, after about 106 s, and only the time limit
bounds it. Each of its nodes cost about 1.2 ms, against about 15 µs per completed plan on the
200 × 12 input and 0.05–0.15 µs per node, completed plans included, for the gaps-only inputs
above. The search reads the clock after a fixed amount of work rather than a fixed number of
nodes, so every timed median that the time limit stopped was within 2.1 ms of it, setup
included. Both 480 × 5 searches reached the plan cap first, the weekly one after 390.0 ms
and the dated one after 998.1 ms. The dated search is so close to the limit that in the
first run the time limit stopped it first, after 192,862 completed plans. The default limit
assumes a production core about half as fast as this one. There the slowest searches in
scheduler-scaling.csv, the gaps-only inputs, would take at most about 0.3 s, well inside the
limit, while the bundled search, which would run for about three and a half minutes within
both budgets, stops after about one second. The plan cap would still end the weekly crafted
search first, after about 0.78 s.

This measures in-process search including setup and ranking. It excludes SQL, HTTP and
rendering. Results are sensitive to JIT warmup, hardware and conflict density. Separate unit
tests cover truncated searches and the explanations for infeasible ones.

## Catalog, import and HTTP

Set up Docker Compose and the [Python environment](../README.md#course-data). Run
`./benchmarks/run.sh` from the repository root. The script creates a disposable
Compose project on loopback ports 55438 and 18082, builds the packaged app, waits for
migrations and cleans up on exit. Override ports with `BENCH_DB_PORT` and
`BENCH_API_PORT`. Every request comes from one address, so
[compose.yaml](compose.yaml) raises the planner's per-client catalog limit for the run.
The run replaces [catalog-results.json](catalog-results.json).

The import, HTTP and SQL figures below were measured at `245ef6f` on 2026-12-21. One-minute
load averages sampled on the Mac during the run, which the results do not record, were
between 2.0 and 2.4.

The synthetic snapshot has 40 subjects, 1,000 courses, 8,000 sections, 16,000 meetings
and 200 instructor IDs. On the same Mac, with Colima configured for four CPUs and 5 GiB,
PostgreSQL 17.12 and Java 21 running in arm64 containers, validation through commit took
0.3658 s (21,870 sections/s). This excludes input generation. Row counts and all 200
normalized names matched the fixture. A replay inserted zero sections. Negative capacity,
absent meetings on a scheduled section and duplicate class numbers each failed validation.

| Operation                               | Samples | Median ms |  p95 ms |
| --------------------------------------- | ------: | --------: | ------: |
| Four consecutive course detail requests |      30 |     5.815 |   8.800 |
| Same four courses in one batch          |      30 |     1.991 |   4.381 |
| Search with 50 concurrent clients       |   5,000 |    43.035 | 101.154 |

Each detail pair alternates execution order on a persistent connection after five warmups.
The benchmark checks response equality. Search uses 50 Python threads making 100 requests
each after four warmups and a barrier. Each client waits for its response before sending
the next request. The mix evenly covers course code, title, subject with weekday and
availability, and instructor with delivery mode. Every response must contain matching
sections. Timings include HTTP, response transfer and JSON decoding. p95 uses nearest rank.
The search run took 4.866 s (1,027.5 requests/s). This short local test excludes internet
latency and represents a single run, with no claim about production capacity.

An older run of the same workload at `bb64e5e`, before `47b85d6` revised the search query,
measured a 61.935 ms median and 111.293 ms p95. To inspect it, run
`git show bb64e5e:benchmarks/catalog-results.json`. The revised query matches titles once
per offering and builds the set of matching class numbers for the instructor filter. Keeping
the term constraint inside each subquery prevents matches from another semester. No extra
index was added for these filters.

For a single course's eight sections, PostgreSQL's chosen index scan took 0.014 ms
median versus 0.255 ms with index, index-only and bitmap scans disabled in a transaction.
Both use `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` on the same 25 lookups and discard
five warmups. The last plans show 3 and 168 shared buffer hits respectively. The index
already enforces term, course and class uniqueness. These timings measure SQL execution
only, separately from the mixed HTTP workload.
