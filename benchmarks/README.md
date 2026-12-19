# Reproducing the measurements

## Schedule search

From `backend`, run the following on Java 21.

```sh
./mvnw -Dtest=SchedulerComparisonTest -Dplanner.report=../benchmarks/scheduler.csv test
```

[SchedulerComparisonTest](../backend/src/test/java/dev/untplanner/schedule/SchedulerComparisonTest.java)
compares the ordered top five plans, including scores, for 120 seeded synthetic inputs.
Each has 3–6 required courses and 3–5 options per course with two weekly meetings per option.
Both solvers share eligibility, time-conflict and scoring rules. Enumeration checks complete
combinations. The optimized solver indexes conflicts, eliminates infeasible branches and
bounds the remaining penalty. A node counts an attempted option at any depth.

On an Apple M6, 32 GiB, arm64 OpenJDK 21.0.13.1, all 120 ordered results matched with no
truncations. [Raw measurements](scheduler.csv) use two warmups then seven alternating
timed invocations per input and algorithm. Each CSV row reports the median elapsed time
in nanoseconds measured with `System.nanoTime()`. Table times are medians across inputs.

| Courses | Inputs | Enumeration nodes | Optimized nodes | Enumeration µs | Optimized µs |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 30 | 2,780 | 2,141 | 22.5 | 16.9 |
| 4 | 30 | 12,400 | 7,144 | 50.9 | 36.8 |
| 5 | 30 | 56,320 | 23,039 | 160.5 | 99.8 |
| 6 | 30 | 260,820 | 56,222 | 350.4 | 150.5 |
| All | 120 | 332,320 | 88,546 | 70.9 | 47.9 |

This measures in-process search including setup and ranking. It excludes SQL, HTTP and
rendering. Results are sensitive to JIT warmup, hardware and conflict density. Every seeded
case has a solution. Separate unit tests cover infeasible and truncated searches.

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
