# Reproducing the measurements

## Schedule search

From `backend`, run the following on Java 21. It writes [scheduler.csv](scheduler.csv) and
[scheduler-scaling.csv](scheduler-scaling.csv) and takes about 90 seconds.

```sh
./mvnw -Dtest=SchedulerComparisonTest -Dplanner.report=../benchmarks/scheduler.csv test
```

[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
compares the optimized solver with exhaustive enumeration, which has no node budget. Both
share eligibility, time-conflict and scoring rules. The ordered plans, scores and `reasons`
must match exactly. Without a report path the same comparison runs as an ordinary test.

- **Seeded**: the original 120 inputs, 3–6 courses with 3–5 options of two meetings each.
- **Varied**: 120 inputs with 2–5 courses, linked lecture and lab bundles, sections that
  share meeting times, unknown, asynchronous and closed sections, preferred instructors,
  pins, exclusions including a stale class number, blocked times, varied preferences and
  result limits of 1, 5 and 20.
- **5 × 20 and 6 × 15**: 12 inputs each with that many courses and options per course.
  Sections use standard MWF and TR times, and about a third of courses pair lectures with
  labs.

The larger inputs rotate through four preference profiles. **Planner** uses a 20-minute
travel buffer, a 9:00–17:00 window, open seats only and the gap, campus-change and long-day
penalties. **All** adds fewer days. **Favorites** also prefers two of six instructors.
**Ties** turns off every penalty, the travel buffer and the open-seat filter, so plans
differ only by class numbers.

The optimized solver merges sections with identical meeting times and instructor match into
one branch, indexes conflicts and checks that every later course keeps a compatible option.
It bounds each branch by window, instructor, day, campus-change and long-day penalties and
breaks equal penalties by class numbers. A node counts an attempted option at any depth.
Pruned counts options skipped because they conflict, cannot beat the current top plans or
leave a later course without a compatible option.

On an Apple M6 with 12 cores and 32 GiB, macOS 27.2 arm64 and OpenJDK 21.0.13.1, all 264
ordered results and reasons matched and neither solver truncated. 36 inputs have no
schedule. Each CSV row reports the median of seven timed runs for seeded and varied inputs,
three for the larger tiers, after two warmups, alternating which solver runs first. Table
times are medians across inputs. Other work ran on the machine, with a load average near 2.

| Tier | Inputs | No schedule | Enumeration nodes | Optimized nodes | Pruned | Enumeration µs | Optimized µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Seeded, 3 courses | 30 | 0 | 2,780 | 1,979 | 775 | 23.4 | 32.1 |
| Seeded, 4 courses | 30 | 0 | 12,400 | 6,220 | 2,924 | 63.0 | 47.4 |
| Seeded, 5 courses | 30 | 0 | 56,320 | 18,395 | 9,449 | 204.1 | 110.8 |
| Seeded, 6 courses | 30 | 0 | 260,820 | 41,017 | 24,625 | 434.9 | 158.9 |
| Varied | 120 | 34 | 13,853 | 1,740 | 694 | 20.3 | 24.6 |
| 5 × 20 | 12 | 0 | 19,973,744 | 16,280 | 12,703 | 91,393.9 | 219.3 |
| 6 × 15 | 12 | 2 | 55,428,340 | 16,987 | 12,417 | 201,855.0 | 182.4 |
| All | 264 | 36 | 75,748,257 | 102,618 | 63,587 | 46.8 | 43.3 |

The seeded tier needs 67,611 optimized nodes, down from 88,546 at commit `0d2b9cb`. Setup
for merging and indexing makes three-course inputs slower than enumeration, by about 9 µs
at the median. Enumeration of a 6 × 15 input took up to 4.5 s. The optimized solver
finished every larger input in under 0.6 ms.

`scalesTowardRequestLimits` runs only the optimized solver, with its 1,000,000-node budget,
on 3, 4, 6, 8 and 10 courses with 5, 10, 20 and 40 options each, four profiles and five
seeds. A truncated search is rerun without a budget to find the best penalty. Times are
medians of five runs.

| Courses × options | Inputs | No schedule | Median nodes | Max nodes | Truncated | Median ms | Max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 × 5 | 20 | 12 | 0 | 51 | 0 | 0.00 | 0.0 |
| 3 × 10 | 20 | 0 | 51 | 114 | 0 | 0.03 | 0.0 |
| 3 × 20 | 20 | 0 | 210 | 852 | 0 | 0.05 | 0.1 |
| 3 × 40 | 20 | 0 | 120 | 1,156 | 0 | 0.07 | 0.1 |
| 4 × 5 | 20 | 0 | 86 | 190 | 0 | 0.03 | 0.0 |
| 4 × 10 | 20 | 0 | 125 | 431 | 0 | 0.04 | 0.1 |
| 4 × 20 | 20 | 0 | 261 | 1,466 | 0 | 0.06 | 0.2 |
| 4 × 40 | 20 | 0 | 390 | 6,178 | 0 | 0.12 | 0.6 |
| 6 × 5 | 20 | 14 | 20 | 266 | 0 | 0.03 | 0.1 |
| 6 × 10 | 20 | 0 | 678 | 4,815 | 0 | 0.10 | 0.8 |
| 6 × 20 | 20 | 0 | 2,606 | 16,344 | 0 | 0.26 | 0.9 |
| 6 × 40 | 20 | 0 | 9,442 | 78,692 | 0 | 0.55 | 3.5 |
| 8 × 5 | 20 | 17 | 27 | 248 | 0 | 0.04 | 0.1 |
| 8 × 10 | 20 | 6 | 278 | 13,360 | 0 | 0.11 | 1.3 |
| 8 × 20 | 20 | 0 | 3,471 | 126,038 | 0 | 0.36 | 4.2 |
| 8 × 40 | 20 | 0 | 8,232 | 661,372 | 0 | 0.74 | 34.2 |
| 10 × 5 | 20 | 19 | 0 | 157 | 0 | 0.01 | 0.1 |
| 10 × 10 | 20 | 6 | 1,688 | 22,782 | 0 | 0.18 | 2.1 |
| 10 × 20 | 20 | 0 | 48,862 | 660,190 | 0 | 1.77 | 30.5 |
| 10 × 40 | 20 | 3 | 32,993 | 1,000,000 | 1 | 5.19 | 21.5 |

The one truncated input has ten courses with preferred instructors. It needs 2,010,450
nodes, and within the budget its best plan scores 1,610 against an optimum of 865. A
250,000-node budget would have stopped 8 of the 400 searches and a 500,000-node budget 3.
The previous solver at `0d2b9cb`, run once on the same generated inputs, stopped at its
250,000-node budget on 120 of these 400 and 8 of the 24 larger comparison inputs. Of its 96
truncated searches without preferred instructors, 41 returned a worse best plan. Inputs
with preferred instructors are left out of that count because their scoring changed.

Gap minutes can fall when another course fills a gap, so they never bound a branch. The
same test adds five gaps-only inputs with ten courses and 465–474 options, where every
lower bound is zero and only conflicts prune. Each used the full budget, taking 43–130 ms.
That is the cost of the budget on this machine when no bound applies.

This measures in-process search including setup and ranking. It excludes SQL, HTTP and
rendering. Results are sensitive to JIT warmup, hardware and conflict density. Separate unit
tests cover truncated searches and the explanations for infeasible ones.

## Catalog, import and HTTP

Set up Docker Compose and the [Python environment](../README.md#course-data). Run
`./benchmarks/run.sh` from the repository root. The script creates a disposable
Compose project on loopback ports 55438 and 18082, builds the packaged app, waits for
migrations and cleans up on exit. Override ports with `BENCH_DB_PORT` and
`BENCH_API_PORT`. The run replaces [catalog-results.json](catalog-results.json).

The synthetic snapshot has 40 subjects, 1,000 courses, 8,000 sections, 16,000 meetings
and 200 instructor IDs. On the same Mac, with Colima configured for four CPUs and 5 GiB,
PostgreSQL 17.12 and Java 21 running in arm64 containers, validation through commit took
0.3055 s (26,188 sections/s). This excludes input generation. Row counts and all 200
normalized names matched the fixture. A replay inserted zero sections. Negative capacity,
absent meetings on a scheduled section and duplicate class numbers each failed validation.

| Operation | Samples | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Four consecutive course detail requests | 30 | 5.322 | 10.434 |
| Same four courses in one batch | 30 | 2.126 | 4.090 |
| Search with 50 concurrent clients | 5,000 | 40.087 | 83.954 |

Each detail pair alternates execution order on a persistent connection after five warmups.
The benchmark checks response equality. Search uses 50 Python threads making 100 requests
each after four warmups and a barrier. Each client waits for its response before sending
the next request. The mix evenly covers course code, title, subject with weekday and
availability, and instructor with delivery mode. Every response must contain matching
sections. Timings include HTTP, response transfer and JSON decoding. p95 uses nearest rank.
The search run took 4.394 s (1,137.87 requests/s). This short local test excludes internet
latency and represents a single run, with no claim about production capacity.

The same workload at commit `bb64e5e` measured a 61.935 ms median and 111.293 ms p95.
To inspect the baseline, run `git show bb64e5e:benchmarks/catalog-results.json`. The
revised query matches titles once per offering and builds the set of matching class
numbers for the instructor filter. Keeping the term constraint inside each subquery
prevents matches from another semester. No extra index was added for these filters.

For a single course's eight sections, PostgreSQL's chosen index scan took 0.0185 ms
median versus 0.256 ms with index, index-only and bitmap scans disabled in a transaction.
Both use `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` on the same 25 lookups and discard
five warmups. The last plans show 3 and 168 shared buffer hits respectively. The index
already enforces term, course and class uniqueness. These timings measure SQL execution
only, separately from the mixed HTTP workload.
