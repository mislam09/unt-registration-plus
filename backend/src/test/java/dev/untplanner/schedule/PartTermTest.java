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
        assertThat(result.reasons()).containsExactly("A, C and D overlap in every combination.");
        assertThat(Scheduler.solve(List.of(a, c, e), MONDAY, MONDAY.plusDays(111), defaults(), 5).plans()).isNotEmpty();
    }

    @Test
    void classesOutsideTheTermLeaveItsTimesAndScoresAlone() {
        var ends = MONDAY.plusDays(111);
        var winter = course("A", section("1", dated(1, 480, 720, -28, -3), dated(2, 480, 720, -28, -3)));
        var term = course("B", section("2", weekly(1, 600, 660), weekly(2, 600, 660)));
        var half = course("C", section("3", dated(1, 480, 540, 56, 111)));
        var alone = Scheduler.solve(List.of(term, half), MONDAY, ends, defaults(), 5).plans();
        var plans = Scheduler.solve(List.of(winter, term, half), MONDAY, ends, defaults(), 5).plans();
        assertThat(plans).extracting(p -> p.classes().toString()).containsExactly("{A=[1], B=[2], C=[3]}");
        assertThat(plans.getFirst().weighted()).isEqualTo(alone.getFirst().weighted());
        assertThat(plans.getFirst().breakdown()).isEqualTo(alone.getFirst().breakdown());
        assertThat(plans).isEqualTo(Scheduler.baseline(List.of(winter, term, half), MONDAY, ends, defaults(), 5,
                Scheduler.Limits.NONE).plans());

        // One that lasts into the term meets its classes there, and two outside it can meet each other.
        for (var late : List.of(dated(2, 480, 720, -28, 8), dated(1, 480, 720, 105, 130))) {
            assertThat(Scheduler.solve(List.of(course("A", section("1", late)), term), MONDAY, ends, defaults(), 5)
                    .plans()).isEmpty();
        }
        var other = course("D", section("4", dated(1, 700, 760, -14, -14)));
        assertThat(Scheduler.solve(List.of(winter, other), MONDAY, ends, defaults(), 5).plans()).isEmpty();
    }

    @Test
    void aSessionOutsideTheTermIsPlannedOnlyWhenPinnedOrTheOnlyOne() {
        var starts = MONDAY;
        var ends = MONDAY.plusDays(116);
        var winter = online("1", MONDAY.minusDays(28), MONDAY.minusDays(3));
        var half = online("2", MONDAY.plusDays(63), ends);
        var whole = section("3", weekly(1, 600, 660));
        var a = course("A", winter, half, whole);
        assertThat(Scheduler.solve(List.of(a), starts, ends, defaults(), 5).plans())
                .extracting(p -> p.classes().get("A")).containsExactly(List.of("2"), List.of("3"));

        var pinned = new Preferences(0, 540, 1020, true, true, true, true, true, Set.of(), Set.of("1"), Set.of(),
                List.of());
        assertThat(Scheduler.solve(List.of(a), starts, ends, pinned, 5).plans())
                .extracting(p -> p.classes().get("A")).containsExactly(List.of("1"));
        assertThat(Scheduler.solve(List.of(course("B", winter)), starts, ends, defaults(), 5).plans()).hasSize(1);

        // A closed class of the term does not bring the earlier session back.
        var closed = new Course.Section("4", "4", "Lecture", "In person", "Closed", 0, 30, "scheduled", List.of(),
                List.of(weekly(1, 600, 660)));
        var c = course("C", winter, closed);
        var none = Scheduler.solve(List.of(c), starts, ends, defaults(), 5);
        assertThat(none.plans()).isEmpty();
        assertThat(none.reasons()).singleElement().asString().startsWith("C cannot be scheduled because of ")
                .endsWith(" C has an open section before the term. Pin it to use it.");
        var optional = Scheduler.solve(List.of(a, c), Set.of("C"), starts, ends, defaults(), 5, Scheduler.Limits.NONE);
        assertThat(optional.plans()).isNotEmpty();
        assertThat(optional.unavailable().get("C"))
                .endsWith(" C has an open section before the term. Pin it to use it.");
    }

    @Test
    void theReasonNamesOnlyClassesOutsideTheTermThatAPinWouldUse() {
        var ends = MONDAY.plusDays(116);
        var winter = online("1", MONDAY.minusDays(28), MONDAY.minusDays(3));
        var second = online("2", MONDAY.minusDays(28), MONDAY.minusDays(3));
        var may = online("3", ends.plusDays(3), ends.plusDays(17));
        var term = section("4", weekly(1, 600, 660));
        var busy = List.of(new Preferences.Block(1, 600, 660));
        for (var expected : Map.of(List.of(winter), "A has an open section before the term. Pin it to use it.",
                List.of(may), "A has an open section after the term. Pin it to use it.",
                List.of(winter, second), "A has open sections before the term. Pin one to use it.",
                List.of(winter, may), "A has open sections before and after the term. Pin one to use it.").entrySet()) {
            var sections = new ArrayList<>(expected.getKey());
            sections.add(term);
            var a = course("A", sections.toArray(Course.Section[]::new));
            assertThat(reason(a, ends, true, Set.of(), busy)).endsWith(" " + expected.getValue());
        }
        var a = course("A", winter, term);
        assertThat(reason(a, ends, false, Set.of(), busy)).endsWith(" A has a section before the term. Pin it to use it.");
        assertThat(reason(a, ends, true, Set.of("1"), busy)).doesNotContain("before the term");
        var full = new Course.Section("1", "1", "Lecture", "Online", "Closed", 0, 30, "async", winter.starts(),
                winter.ends(), List.of(), List.of());
        assertThat(reason(course("A", full, term), ends, true, Set.of(), busy)).doesNotContain("before the term");

        // It can also be the way out when the courses overlap.
        var b = course("B", section("5", weekly(1, 630, 690)));
        assertThat(Scheduler.solve(List.of(b, a), MONDAY, ends, defaults(), 5).reasons()).hasSize(2)
                .last().isEqualTo("A has an open section before the term. Pin it to use it.");
    }

    private static String reason(Course course, LocalDate ends, boolean openOnly, Set<String> excluded,
                                 List<Preferences.Block> busy) {
        var prefs = new Preferences(0, 540, 1020, openOnly, true, true, true, true, Set.of(), Set.of(), excluded, busy);
        var result = Scheduler.solve(List.of(course), MONDAY, ends, prefs, 5);
        assertThat(result.plans()).isEmpty();
        return String.join("\n", result.reasons());
    }

    private static Course.Section online(String number, LocalDate starts, LocalDate ends) {
        return new Course.Section(number, number, "Lecture", "Online", "Open", 5, 30, "async", starts, ends, List.of(),
                List.of());
    }

    @Test
    void mergingKeepsSectionsWithDifferentDatesApart() {
        var a = course("A", section("1", dated(1, 600, 660, 0, 55)), section("2", dated(1, 600, 660, 56, 111)));
        var b = course("B", section("3", dated(1, 600, 660, 0, 55)));
        var plans = Scheduler.solve(List.of(a, b), defaults(), 5).plans();
        assertThat(plans).extracting(p -> p.classes().toString()).containsExactly("{A=[2], B=[3]}");
        assertThat(plans).isEqualTo(Scheduler.baseline(List.of(a, b), defaults(), 5, Scheduler.Limits.NONE).plans());
    }

    @Test
    void weekdaysAreWeightedByTheirDatesAndRoundedForDisplay() {
        var early = course("A", section("1", dated(1, 480, 540, 0, 27)));
        var weekly = course("B", section("2", weekly(1, 600, 660), weekly(2, 600, 660)));
        var plan = Scheduler.solve(List.of(early, weekly), MONDAY, MONDAY.plusDays(55), defaults(), 1)
                .plans().getFirst();
        // Four of eight Mondays with a 60-minute early class and a 60-minute gap.
        assertThat(plan.breakdown()).isEqualTo(new Scheduler.Penalties(60, 0, 30, 150, 0, 0));
        assertThat(List.of(plan.penalty(), plan.days(), plan.gapMinutes(), plan.outsideMinutes(), plan.longestDay()))
                .containsExactly(240, 2, 30, 30, 180);
        assertThat(plan.weighted()).isEqualTo(8 * 240);

        var longer = Scheduler.solve(List.of(early, weekly), MONDAY, MONDAY.plusDays(57), defaults(), 1)
                .plans().getFirst();
        // Four of nine Mondays: 120 and 60 points times 4/9 are 53.3 and 26.7, plus 150 for two days.
        assertThat(longer.breakdown()).isEqualTo(new Scheduler.Penalties(53, 0, 27, 150, 0, 0));
        assertThat(List.of(longer.penalty(), longer.days(), longer.gapMinutes(), longer.outsideMinutes()))
                .containsExactly(230, 2, 27, 27);
        // Nine Mondays and Tuesdays and eight of every other weekday make each weekday weigh 72.
        assertThat(longer.weighted()).isEqualTo(72 * 150 + 32 * 180);

        // Three days a week, then two: 2.5 days and 187.5 points round up.
        var wednesday = course("C", section("3", dated(3, 600, 660, 0, 27)));
        var halves = Scheduler.solve(List.of(weekly, wednesday), MONDAY, MONDAY.plusDays(55), window(0, true), 1)
                .plans().getFirst();
        assertThat(List.of(halves.days(), halves.breakdown().days(), halves.penalty())).containsExactly(3, 188, 188);
        assertThat(halves.weighted()).isEqualTo(75 * (4 * 3 + 4 * 2));
    }

    @Test
    void exactTotalsOrderPlansThatDisplayTheSamePenalty() {
        // One minute before 9:00 on three Mondays, or on four, out of eight.
        var a = course("A", section("9", dated(1, 539, 600, 0, 20)), section("10", dated(1, 539, 600, 0, 27)));
        var result = Scheduler.solve(List.of(a), MONDAY, MONDAY.plusDays(55), window(540, false), 5);
        assertThat(result.plans()).extracting(p -> p.classes().get("A")).containsExactly(List.of("9"), List.of("10"));
        assertThat(result.plans()).extracting(Scheduler.Plan::penalty).containsExactly(1, 1);
        assertThat(result.plans()).extracting(Scheduler.Plan::weighted).containsExactly(6L, 8L);
    }

    /** 2027-01-11 to 2027-05-07: 17 of each weekday from Monday to Friday and 16 Saturdays and Sundays. */
    private static final LocalDate FRIDAY = MONDAY.plusDays(116);

    @Test
    void wholeTermPlansKeepWeeklyFiguresWhenOtherSectionsCutTheTerm() {
        var a = course("A", section("1", weekly(1, 600, 660), weekly(1, 720, 780), weekly(3, 600, 660),
                weekly(3, 720, 780)));
        var tuesday = section("2", weekly(2, 600, 660));
        // Halves that end on a Friday and resume on a Monday leave a weekend between them.
        var halves = course("B", tuesday, section("3", dated(2, 800, 860, 0, 53)),
                section("4", dated(2, 800, 860, 56, 116)));
        var prefs = new Preferences(0, 0, 1440, false, true, true, false, false, Set.of(), Set.of("1", "2"),
                Set.of(), List.of());
        var alone = Scheduler.solve(List.of(a, course("B", tuesday)), MONDAY, FRIDAY, prefs, 1).plans();
        var cut = Scheduler.solve(List.of(a, halves), MONDAY, FRIDAY, prefs, 1).plans();
        var weekly = Scheduler.solve(List.of(a, course("B", tuesday)), prefs, 1).plans();
        assertThat(List.of(alone, cut)).allSatisfy(plans -> {
            assertThat(plans).extracting(p -> List.of(p.classes(), p.penalty(), p.breakdown(), p.days(),
                    p.gapMinutes(), p.longestDay(), p.outsideMinutes())).containsExactly(List.of(
                    weekly.getFirst().classes(), 345, new Scheduler.Penalties(0, 0, 120, 225, 0, 0), 3, 120, 180, 0));
            assertThat(plans.getFirst().weighted()).isEqualTo(272 * 345);
        });
    }

    @Test
    void sectionsThatCannotBeChosenLeaveAnotherCoursesOrderAlone() {
        // 65 minutes before 8:00 every Monday, or 61 every Wednesday.
        var x = course("X", section("11", weekly(1, 415, 480)), section("12", weekly(3, 419, 480)));
        var pinned = section("20", weekly(5, 600, 660));
        var weeks = new ArrayList<Course.Section>(List.of(pinned));
        for (int w = 0; w < 4; w++) weeks.add(section("2" + (w + 1), dated(2, 600, 660, 7 * w + 1, 7 * w + 6)));
        var prefs = new Preferences(0, 480, 1440, false, false, false, false, false, Set.of(), Set.of("20"),
                Set.of(), List.of());
        for (var y : List.of(new Course("Y", "", BigDecimal.ONE, "", "", "", weeks,
                weeks.stream().map(s -> List.of(s.classNumber())).toList(), List.of()), course("Y", pinned))) {
            var plans = Scheduler.solve(List.of(x, y), MONDAY, FRIDAY, prefs, 5).plans();
            assertThat(plans).extracting(p -> List.of(p.classes().get("X"), p.outsideMinutes()))
                    .containsExactly(List.of(List.of("12"), 61), List.of(List.of("11"), 65));
            assertThat(plans).extracting(Scheduler.Plan::weighted).containsExactly(272 * 122L, 272 * 130L);
        }
    }

    @Test
    void weekdaysWithAsManyDatesStayTiedWhereverOtherSectionsCutTheTerm() {
        // Every weekday from Monday to Friday has 17 dates, so Monday and Wednesday weigh as much
        // as Tuesday and Thursday however another course's halves divide the term. These halves
        // leave Thursday to Sunday between them.
        var early = course("E", section("31", weekly(2, 480, 530), weekly(4, 480, 530)),
                section("32", weekly(1, 480, 530), weekly(3, 480, 530)));
        var split = course("S", section("41", dated(5, 600, 660, 0, 51), dated(5, 600, 660, 56, 116)));
        var window = window(540, false);
        var tied = Scheduler.solve(List.of(early), MONDAY, FRIDAY, window, 5).plans();
        var divided = Scheduler.solve(List.of(early, split), MONDAY, FRIDAY, window, 5).plans();
        assertThat(tied).extracting(Scheduler.Plan::penalty).containsExactly(200, 200);
        assertThat(divided).extracting(p -> p.classes().get("E")).containsExactly(List.of("31"), List.of("32"));
        assertThat(divided).extracting(Scheduler.Plan::weighted).containsExactly(272 * 200L, 272 * 200L);
    }

    @Test
    void aPlanScoresAloneAsAmongOtherSections() {
        int[][] ranges = {{0, 53}, {56, 116}, {0, 51}, {4, 12}, {20, 26}, {60, 62}, {30, 95}, {54, 55}};
        var random = new Random(23);
        var pool = new ArrayList<Meeting>();
        for (int i = 0; i < 200; i++) {
            int start = 420 + 5 * random.nextInt(160), day = 1 + random.nextInt(7);
            int end = start + 20 + 5 * random.nextInt(60);
            String campus = new String[]{"Main", "Park", null}[random.nextInt(3)];
            int[] range = ranges[random.nextInt(ranges.length)];
            pool.add(random.nextInt(3) == 0 ? new Meeting(day, start, end, campus, null)
                    : new Meeting(day, start, end, campus, null, MONDAY.plusDays(range[0]), MONDAY.plusDays(range[1])));
        }
        var all = Segments.of(MONDAY, FRIDAY, pool);
        assertThat(all.count()).isGreaterThan(8);
        var prefs = new Preferences(0, 540, 1020, false, true, true, true, true, Set.of(), Set.of(), Set.of(),
                List.of());
        int fractional = 0;
        for (int trial = 0; trial < 300; trial++) {
            var meetings = new ArrayList<Meeting>();
            for (int k = 0, n = 1 + random.nextInt(8); k < n; k++) {
                var m = pool.get(random.nextInt(pool.size()));
                if (meetings.stream().noneMatch(x -> Scheduler.conflict(m, x, 0))) meetings.add(m);
            }
            var chosen = List.of(new Scheduler.Option(0, "A", List.of("1"), meetings, false, 0, 0, List.of(), false));
            var own = Segments.of(MONDAY, FRIDAY, meetings);
            assertThat(own.scale()).isEqualTo(all.scale());
            var plan = Ranking.score(chosen, prefs, all);
            assertThat(plan).as("trial %d", trial).isEqualTo(Ranking.score(chosen, prefs, own));
            if (plan.weighted() % all.scale() != 0) fractional++;
        }
        assertThat(fractional).isGreaterThan(100);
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
        // Monday to Wednesday, Thursday to Sunday twice, six whole weeks, and Monday to Wednesday.
        var weights = new ArrayList<List<Long>>();
        for (int k = 0; k < 4; k++) {
            var week = new ArrayList<Long>();
            for (int d = 1; d <= 7; d++) week.add(segments.weight(k, d));
            weights.add(week);
        }
        assertThat(weights).containsExactly(List.of(1L, 1L, 1L, 0L, 0L, 0L, 0L), List.of(0L, 0L, 0L, 2L, 2L, 2L, 2L),
                List.of(6L, 6L, 6L, 6L, 6L, 6L, 6L), List.of(1L, 1L, 1L, 0L, 0L, 0L, 0L));
        assertThat(segments.scale()).isEqualTo(8);
        assertThat(List.of(monday, neverHeld, whole, late)).extracting(segments::active)
                .containsExactly(0b0001, 0, 0b1101, 0b1000);
        assertThat(List.of(monday, neverHeld, whole, late)).extracting(segments::activeWeight)
                .containsExactly(1L, 0L, 8L, 1L);

        assertThat(Segments.of(null, null, List.of(whole))).isSameAs(Segments.WEEK);
        // 52 days hold eight Mondays, Tuesdays and Wednesdays and seven of every other weekday.
        var derived = Segments.of(null, null, List.of(whole, monday, late));
        assertThat(derived.scale()).isEqualTo(56);
        assertThat(List.of(derived.activeWeight(whole), derived.activeWeight(late), derived.weight(1, 4)))
                .containsExactly(56L, 7L, 56L);
        assertThat(Segments.weekday(MONDAY.toEpochDay())).isEqualTo(1);
        assertThat(Segments.weekday(MONDAY.plusDays(6).toEpochDay())).isEqualTo(7);
    }

    @Test
    void derivedSpansRunToTheLatestEndAndHoldEveryWeekday() {
        // The meeting that starts last is not the one that ends last.
        var late = dated(2, 700, 760, 49, 51);
        var term = dated(1, 600, 660, 0, 111);
        var sixteenWeeks = Segments.of(null, null, List.of(late, term));
        assertThat(List.of(sixteenWeeks.scale(), sixteenWeeks.activeWeight(term), sixteenWeeks.activeWeight(late)))
                .containsExactly(16L, 16L, 1L);

        // A lone Saturday holds no Monday, so the span runs a week and an undated Monday counts.
        var saturday = dated(6, 600, 660, 5, 5);
        var monday = weekly(1, 480, 540);
        var week = Segments.of(null, null, List.of(saturday, monday));
        assertThat(List.of(week.count(), week.scale(), week.activeWeight(saturday), week.activeWeight(monday)))
                .containsExactly(2, 1L, 1L, 1L);
        var prefs = window(540, true);
        var plan = Scheduler.solve(List.of(course("A", section("1", monday)), course("B", section("2", saturday))),
                prefs, 1).plans().getFirst();
        var undated = Scheduler.solve(List.of(course("A", section("1", monday)),
                course("B", section("2", weekly(6, 600, 660)))), prefs, 1).plans().getFirst();
        assertThat(plan).isEqualTo(undated);
        assertThat(List.of(plan.penalty(), plan.outsideMinutes(), plan.days())).containsExactly(270, 60, 2);
    }

    @Test
    void manyDistinctRangesAreRejected() {
        var weeks = new ArrayList<Meeting>();
        for (int w = 0; w <= Segments.MAX; w++) weeks.add(dated(1, 600, 660, 7 * w, 7 * w + 6));
        assertThatThrownBy(() -> Segments.of(MONDAY, MONDAY.plusDays(7 * Segments.MAX + 6), weeks))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("These classes have too many different dates to compare. Remove a course to continue.");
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
        Preferences days = measure(false, true, false, false), changes = measure(false, false, true, false);
        Preferences spans = measure(false, false, false, true), gaps = measure(true, false, false, false);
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
                            List.of(), false));
                }
                assertThat(new long[]{timeline.days, timeline.transfers, timeline.excess, timeline.gaps})
                        .as("trial %d step %d", trial, step)
                        .containsExactly(Ranking.score(chosen, days, segments).weighted() / Ranking.DAY,
                                Ranking.score(chosen, changes, segments).weighted() / Ranking.TRANSFER,
                                Ranking.score(chosen, spans, segments).weighted(),
                                Ranking.score(chosen, gaps, segments).weighted());
                totals += timeline.transfers + timeline.excess + timeline.gaps;
            }
        }
        assertThat(totals).isGreaterThan(100_000);
    }

    @Test
    void onlyMeetingsBetweenOthersFillAGap() {
        var ids = new HashMap<String,Integer>();
        var placed = List.of(dated(1, 480, 540, 0, 111), dated(1, 900, 960, 0, 55), dated(2, 480, 540, 0, 111));
        var others = List.of(weekly(1, 600, 660), weekly(1, 1000, 1060), weekly(1, 400, 460), weekly(2, 600, 660),
                weekly(3, 600, 660), dated(1, 700, 750, 56, 111));
        var all = new ArrayList<>(placed);
        all.addAll(others);
        var segments = Segments.of(MONDAY, MONDAY.plusDays(111), all);
        var timeline = new Scheduler.Timeline(8, 2, segments);
        timeline.place(Scheduler.pack(placed, ids, segments));
        // Only in the first half of the Mondays are there two classes, with a gap of six hours.
        assertThat(timeline.gaps).isEqualTo(360 * segments.scale() / 2);
        assertThat(others).extracting(m -> timeline.filled(Scheduler.pack(List.of(m), ids, segments)))
                .containsExactly(60 * segments.scale() / 2, 0L, 0L, 0L, 0L, 0L);
    }

    private static Preferences measure(boolean gaps, boolean days, boolean transfers, boolean spans) {
        return new Preferences(0, 0, 1440, false, gaps, days, transfers, spans,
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
                .isEqualTo(weekly.plans().stream().map(p -> 272 * p.weighted()).toList());
        assertThat(List.of(term.explored(), term.pruned())).isEqualTo(List.of(weekly.explored(), weekly.pruned()));
    }
}
