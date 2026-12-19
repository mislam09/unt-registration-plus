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
