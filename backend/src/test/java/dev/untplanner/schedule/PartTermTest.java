package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Meeting;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Synthetic dates: 2027-01-11 is a Monday. */
class PartTermTest {
    static final LocalDate MONDAY = LocalDate.of(2027, 1, 11);

    static Meeting dated(int day, int start, int end, int from, int to) {
        return new Meeting(day, start, end, "Main", null, MONDAY.plusDays(from), MONDAY.plusDays(to));
    }

    static Meeting weekly(int day, int start, int end) {
        return new Meeting(day, start, end, "Main", null);
    }

    private static Preferences window(int earliest, boolean fewerDays) {
        return new Preferences(0, earliest, 1440, true, true, fewerDays, false, false,
                Set.of(), Set.of(), Set.of(), List.of());
    }

    @Test
    void meetingsConflictOnlyOnADateBothAreHeld() {
        var whole = weekly(1, 600, 660);
        var first = dated(1, 600, 660, 0, 55);
        var second = dated(1, 600, 660, 56, 111);
        assertThat(Scheduler.conflict(whole, first, 0)).isTrue();
        assertThat(Scheduler.conflict(first, second, 0)).isFalse();
        assertThat(Scheduler.conflict(first, dated(1, 630, 700, 49, 90), 0)).isTrue();
        assertThat(Scheduler.conflict(first, dated(1, 630, 700, 50, 90), 0)).isFalse();
        // Monday to Saturday and Tuesday to the next Saturday share only Tuesday to Saturday.
        assertThat(Scheduler.conflict(dated(1, 600, 660, 0, 5), dated(1, 600, 660, 1, 12), 0)).isFalse();
        assertThat(Scheduler.conflict(dated(2, 600, 660, 0, 5), dated(2, 600, 660, 1, 12), 0)).isTrue();
        assertThat(Scheduler.conflict(dated(1, 600, 660, 1, 4), whole, 0)).isFalse();
        assertThat(Scheduler.conflict(dated(1, 600, 660, 0, 7), dated(1, 600, 660, 7, 30), 0)).isTrue();
        var park = new Meeting(1, 670, 720, "Park", null, MONDAY, MONDAY.plusDays(55));
        assertThat(Scheduler.conflict(first, park, 10)).isFalse();
        assertThat(Scheduler.conflict(park, first, 11)).isTrue();
        assertThat(Scheduler.conflict(second, park, 60)).isFalse();
        for (var a : List.of(whole, first, second, park)) {
            for (var b : List.of(whole, first, second, park)) {
                assertThat(Scheduler.conflict(a, b, 20)).isEqualTo(Scheduler.conflict(b, a, 20));
            }
        }
    }

    @Test
    void halvesShareATimeAndOverlappingRangesAreExplained() {
        var a = course("A", section("1", dated(1, 600, 660, 0, 55)));
        var b = course("B", section("2", dated(1, 600, 660, 56, 111)));
        var plans = Scheduler.solve(List.of(a, b), MONDAY, MONDAY.plusDays(111), defaults(), 5).plans();
        assertThat(plans).extracting(p -> p.classes().toString()).containsExactly("{A=[1], B=[2]}");

        // E shares A's time in the other half, so only A, C and D cannot be combined.
        var c = course("C", section("3", dated(1, 630, 700, 49, 55)), section("4", dated(3, 600, 660, 0, 111)));
        var d = course("D", section("5", dated(3, 600, 660, 21, 27)));
        var e = course("E", section("6", dated(1, 600, 660, 56, 111)));
        var result = Scheduler.solve(List.of(a, c, d, e), MONDAY, MONDAY.plusDays(111), defaults(), 5);
        assertThat(result.plans()).isEmpty();
        assertThat(result.reasons()).containsExactly("A, C and D overlap in every combination of eligible options.");
        assertThat(Scheduler.solve(List.of(a, c, e), MONDAY, MONDAY.plusDays(111), defaults(), 5).plans()).isNotEmpty();
    }

    @Test
    void mergingKeepsSectionsWithDifferentDatesApart() {
        var a = course("A", section("1", dated(1, 600, 660, 0, 55)), section("2", dated(1, 600, 660, 56, 111)));
        var b = course("B", section("3", dated(1, 600, 660, 0, 55)));
        var plans = Scheduler.solve(List.of(a, b), defaults(), 5).plans();
        assertThat(plans).extracting(p -> p.classes().toString()).containsExactly("{A=[2], B=[3]}");
        assertThat(plans).isEqualTo(Scheduler.baseline(List.of(a, b), defaults(), 5, Long.MAX_VALUE).plans());
    }

    @Test
    void segmentsAreWeightedByLengthAndRoundedForDisplay() {
        var early = course("A", section("1", dated(1, 480, 540, 0, 27)));
        var weekly = course("B", section("2", weekly(1, 600, 660), weekly(2, 600, 660)));
        var plan = Scheduler.solve(List.of(early, weekly), MONDAY, MONDAY.plusDays(55), defaults(), 1)
                .plans().getFirst();
        // Four weeks with a 60-minute early class and a 60-minute gap, then four weeks without.
        assertThat(plan.breakdown()).isEqualTo(new Scheduler.Penalties(60, 0, 30, 150, 0, 0));
        assertThat(List.of(plan.penalty(), plan.days(), plan.gapMinutes(), plan.outsideMinutes(), plan.longestDay()))
                .containsExactly(240, 2, 30, 30, 180);
        assertThat(plan.weighted()).isEqualTo(56 * 240);

        var longer = Scheduler.solve(List.of(early, weekly), MONDAY, MONDAY.plusDays(57), defaults(), 1)
                .plans().getFirst();
        // 3,360 + 1,680 + 8,700 points over 58 days: 57.9, 29.0 and 150 average to 236.9.
        assertThat(longer.breakdown()).isEqualTo(new Scheduler.Penalties(58, 0, 29, 150, 0, 0));
        assertThat(List.of(longer.penalty(), longer.days(), longer.gapMinutes(), longer.outsideMinutes()))
                .containsExactly(237, 2, 29, 29);
        assertThat(longer.weighted()).isEqualTo(13_740);

        // Three days a week, then two: 2.5 days and 187.5 points round up.
        var wednesday = course("C", section("3", dated(3, 600, 660, 0, 27)));
        var halves = Scheduler.solve(List.of(weekly, wednesday), MONDAY, MONDAY.plusDays(55), window(0, true), 1)
                .plans().getFirst();
        assertThat(List.of(halves.days(), halves.breakdown().days(), halves.penalty())).containsExactly(3, 188, 188);
        assertThat(halves.weighted()).isEqualTo(75 * (28 * 3 + 28 * 2));
    }

    @Test
    void exactTotalsOrderPlansThatDisplayTheSamePenalty() {
        // One minute before 9:00 for three Mondays, or for four, out of eight weeks.
        var a = course("A", section("9", dated(1, 539, 600, 0, 20)), section("10", dated(1, 539, 600, 0, 27)));
        var result = Scheduler.solve(List.of(a), MONDAY, MONDAY.plusDays(55), window(540, false), 5);
        assertThat(result.plans()).extracting(p -> p.classes().get("A")).containsExactly(List.of("9"), List.of("10"));
        assertThat(result.plans()).extracting(Scheduler.Plan::penalty).containsExactly(1, 1);
        assertThat(result.plans()).extracting(Scheduler.Plan::weighted).containsExactly(42L, 56L);
    }

    @Test
    void averagesRoundHalvesUp() {
        assertThat(List.of(Ranking.average(5, 2), Ranking.average(7, 4), Ranking.average(5, 4), Ranking.average(0, 9)))
                .containsExactly(3, 2, 1, 0);
    }

    @Test
    void segmentsMergeWhenTheSameMeetingsAreActive() {
        var monday = dated(1, 600, 660, 0, 2);
        var neverHeld = dated(2, 600, 660, 3, 6);
        var whole = weekly(1, 700, 760);
        var late = dated(2, 700, 760, 49, 51);
        var segments = Segments.of(MONDAY, MONDAY.plusDays(55), List.of(monday, neverHeld, whole, late));
        assertThat(segments.count()).isEqualTo(4);
        assertThat(List.of(segments.length(0), segments.length(1), segments.length(2), segments.length(3)))
                .containsExactly(3L, 8L, 42L, 3L);
        assertThat(segments.total()).isEqualTo(56);
        assertThat(List.of(monday, neverHeld, whole, late)).extracting(segments::active)
                .containsExactly(0b0001, 0, 0b1101, 0b1000);
        assertThat(segments.activeLength(whole)).isEqualTo(48);

        assertThat(Segments.of(null, null, List.of(whole))).isSameAs(Segments.WEEK);
        var derived = Segments.of(null, null, List.of(whole, monday, late));
        assertThat(derived.total()).isEqualTo(52);
        assertThat(Segments.weekday(MONDAY.toEpochDay())).isEqualTo(1);
        assertThat(Segments.weekday(MONDAY.plusDays(6).toEpochDay())).isEqualTo(7);
    }

    @Test
    void manyDistinctRangesAreRejected() {
        var weeks = new ArrayList<Meeting>();
        for (int w = 0; w <= Segments.MAX; w++) weeks.add(dated(1, 600, 660, 7 * w, 7 * w + 6));
        assertThatThrownBy(() -> Segments.of(MONDAY, MONDAY.plusDays(7 * Segments.MAX + 6), weeks))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Too many different meeting date ranges");
        weeks.removeLast();
        assertThat(Segments.of(MONDAY, MONDAY.plusDays(7 * Segments.MAX - 1), weeks).count()).isEqualTo(Segments.MAX);
    }

    @Test
    void timelineTotalsMatchRankingInEverySegment() {
        String[] campuses = {"Main", "Park", "Frisco", null};
        int[][] ranges = {{0, 55}, {56, 111}, {21, 83}, {0, 6}, {3, 9}, {40, 44}, {14, 104}};
        var random = new Random(47);
        var pool = new ArrayList<Meeting>();
        for (int i = 0; i < 400; i++) {
            int start = 420 + 5 * random.nextInt(160), day = 1 + random.nextInt(3);
            int end = start + 20 + 5 * random.nextInt(30);
            String campus = campuses[random.nextInt(4)];
            int[] range = ranges[random.nextInt(ranges.length + 2) % ranges.length];
            pool.add(random.nextInt(3) == 0 ? new Meeting(day, start, end, campus, null)
                    : new Meeting(day, start, end, campus, null, MONDAY.plusDays(range[0]), MONDAY.plusDays(range[1])));
        }
        var segments = Segments.of(MONDAY, MONDAY.plusDays(111), pool);
        assertThat(segments.count()).isGreaterThan(5);
        Preferences days = measure(true, false, false), changes = measure(false, true, false);
        Preferences spans = measure(false, false, true);
        var ids = new HashMap<String,Integer>();
        long totals = 0;
        for (int trial = 0; trial < 200; trial++) {
            var timeline = new Scheduler.Timeline(64, 64, segments);
            var chosen = new ArrayList<Scheduler.Option>();
            for (int step = 0; step < 60; step++) {
                if (!chosen.isEmpty() && random.nextInt(3) == 0) {
                    timeline.remove(Scheduler.pack(chosen.removeLast().meetings(), ids, segments));
                } else {
                    var meetings = new ArrayList<Meeting>();
                    for (int k = 0, n = 1 + random.nextInt(3); k < n; k++) {
                        var m = pool.get(random.nextInt(pool.size()));
                        var placed = chosen.stream().flatMap(o -> o.meetings().stream());
                        if (placed.noneMatch(x -> Scheduler.conflict(m, x, 0))
                                && meetings.stream().noneMatch(x -> Scheduler.conflict(m, x, 0))) meetings.add(m);
                    }
                    if (meetings.isEmpty()) continue;
                    timeline.place(Scheduler.pack(meetings, ids, segments));
                    chosen.add(new Scheduler.Option(step, "C" + step, List.of("" + step), meetings, false, 0, 0,
                            List.of()));
                }
                assertThat(new long[]{timeline.days, timeline.transfers, timeline.excess})
                        .as("trial %d step %d", trial, step)
                        .containsExactly(Ranking.score(chosen, days, segments).weighted() / Ranking.DAY,
                                Ranking.score(chosen, changes, segments).weighted() / Ranking.TRANSFER,
                                Ranking.score(chosen, spans, segments).weighted());
                totals += timeline.transfers + timeline.excess;
            }
        }
        assertThat(totals).isGreaterThan(100_000);
    }

    private static Preferences measure(boolean days, boolean transfers, boolean spans) {
        return new Preferences(0, 0, 1440, false, false, days, transfers, spans,
                Set.of(), Set.of(), Set.of(), List.of());
    }

    @Test
    void wholeTermSpansKeepWeeklyScoresAndOrder() {
        var courses = new ArrayList<Course>();
        var random = new Random(8);
        for (int c = 0; c < 4; c++) {
            var sections = new ArrayList<Course.Section>();
            for (int s = 0; s < 4; s++) {
                int start = 450 + 30 * random.nextInt(20);
                sections.add(section(c + "" + s, new Meeting(1 + random.nextInt(3), start, start + 80,
                        random.nextBoolean() ? "Main" : "Park", null)));
            }
            courses.add(new Course("W " + c, "", BigDecimal.ONE, "", "", "", sections,
                    sections.stream().map(x -> List.of(x.classNumber())).toList(), List.of()));
        }
        var weekly = Scheduler.solve(courses, defaults(), 5);
        var term = Scheduler.solve(courses, MONDAY, MONDAY.plusDays(116), defaults(), 5);
        assertThat(term.plans()).extracting(p -> List.of(p.classes(), p.penalty(), p.breakdown(), p.days(),
                p.gapMinutes(), p.transfers(), p.longestDay(), p.outsideMinutes())).isEqualTo(weekly.plans().stream()
                .map(p -> List.of(p.classes(), p.penalty(), p.breakdown(), p.days(), p.gapMinutes(), p.transfers(),
                        p.longestDay(), p.outsideMinutes())).toList());
        assertThat(term.plans()).extracting(Scheduler.Plan::weighted)
                .isEqualTo(weekly.plans().stream().map(p -> 117 * p.weighted()).toList());
        assertThat(List.of(term.explored(), term.pruned())).isEqualTo(List.of(weekly.explored(), weekly.pruned()));
    }
}
