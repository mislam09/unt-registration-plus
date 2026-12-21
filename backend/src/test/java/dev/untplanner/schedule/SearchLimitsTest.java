package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;
import jakarta.validation.Validation;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.function.LongSupplier;

import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;

class SearchLimitsTest {
    /**
     * A synthetic preview at the request limits that no bound prunes. Each of ten groups has
     * {@code width} options of one slot, and options of different groups never share a time, so
     * every combination is a plan. A slot has {@code meetings} twenty-minute times spread over
     * the week. Dated times run from one of 32 Mondays to offset 400, which gives 32 ranking
     * periods. The gap, day, campus-change and long-day penalties are on in an all-day window, and
     * gaps keep each plan above the bounds.
     */
    static Preview crafted(int width, int meetings, boolean dated) {
        var groups = new ArrayList<Preview.Group>();
        int id = 1;
        for (int c = 0; c < 10; c++) {
            var slots = new ArrayList<Preview.Slot>();
            var options = new ArrayList<List<Integer>>();
            for (int k = 0; k < width; k++) {
                var times = new ArrayList<Preview.Time>();
                for (int d = 0; d < meetings; d++) {
                    int start = 60 + 130 * c + k + 50 * (d / 7);
                    Integer from = dated ? 7 * ((c * width + k + d) % 32) : null;
                    times.add(new Preview.Time(d % 7 + 1, start, start + 20, 0, from, dated ? 400 : null));
                }
                slots.add(new Preview.Slot(id, true, false, "scheduled", times));
                options.add(List.of(id++));
            }
            groups.add(new Preview.Group(slots, options, null));
        }
        return new Preview(groups, penalized(), 20);
    }

    /**
     * A synthetic preview at the request limits whose options are as costly as possible to place
     * and score. Each of ten groups has three options of six slots with twelve one-minute Monday
     * times, so a plan holds 720 meetings on one weekday. Groups take earlier times in turn, so
     * each placement shifts every meeting already on the day. Two times of each option start on
     * one of 32 Mondays and the rest on offset 0, and all run to offset 400, which gives 32
     * ranking periods. As in {@link #crafted}, options of different groups never clash, the
     * same penalties are on, and nothing is pruned.
     */
    static Preview bundled() {
        var groups = new ArrayList<Preview.Group>();
        int id = 1;
        for (int c = 0; c < 10; c++) {
            var slots = new ArrayList<Preview.Slot>();
            var options = new ArrayList<List<Integer>>();
            for (int k = 0; k < 3; k++) {
                var option = new ArrayList<Integer>();
                for (int s = 0; s < 6; s++) {
                    var times = new ArrayList<Preview.Time>();
                    for (int t = 0; t < 12; t++) {
                        int m = 12 * s + t, start = 144 * (9 - c) + 2 * m;
                        int from = m < 2 ? 7 * ((6 * c + 2 * k + m) % 32) : 0;
                        times.add(new Preview.Time(1, start, start + 1, 0, from, 400));
                    }
                    slots.add(new Preview.Slot(id, true, false, "scheduled", times));
                    option.add(id++);
                }
                options.add(option);
            }
            groups.add(new Preview.Group(slots, options, null));
        }
        return new Preview(groups, penalized(), 20);
    }

    /** Gap, day, campus-change and long-day penalties in an all-day window. */
    private static Preferences penalized() {
        return new Preferences(0, 0, 1440, false, true, true, true, true, Set.of(), Set.of(), Set.of(), List.of());
    }

    @Test
    void timeLimitStopsASearchThatNoBoundPrunes() {
        var preview = crafted(20, 12, true);
        var courses = preview.courses();
        var limit = Duration.ofMillis(300);
        long started = System.nanoTime();
        var result = Scheduler.solve(courses, null, null, preview.preferences(), preview.limit(),
                Scheduler.Limits.timed(limit.toNanos()));
        var elapsed = Duration.ofNanos(System.nanoTime() - started);
        assertThat(result.truncated()).isTrue();
        assertThat(result.pruned()).isZero();
        assertThat(result.plans()).hasSize(20);
        // Neither budget ended the search.
        assertThat(result.explored()).isPositive().isLessThan(Scheduler.MAX_NODES);
        assertThat(result.completed()).isLessThan(Scheduler.MAX_PLANS);
        assertThat(elapsed).isGreaterThan(limit).isLessThan(limit.plusMillis(100));
    }

    @Test
    void timeLimitStopsASearchWhoseOptionsAreCostly() {
        var preview = bundled();
        var courses = preview.courses();
        var limit = Duration.ofMillis(300);
        long started = System.nanoTime();
        var result = Scheduler.solve(courses, null, null, preview.preferences(), preview.limit(),
                Scheduler.Limits.timed(limit.toNanos()));
        var elapsed = Duration.ofNanos(System.nanoTime() - started);
        assertThat(result.truncated()).isTrue();
        assertThat(result.pruned()).isZero();
        assertThat(result.plans()).hasSize(20);
        assertThat(result.explored()).isPositive().isLessThan(Scheduler.MAX_NODES);
        assertThat(result.completed()).isLessThan(Scheduler.MAX_PLANS);
        assertThat(elapsed).isGreaterThan(limit).isLessThan(limit.plusMillis(100));
    }

    /**
     * Two courses whose options all meet on Monday at 9:00 on one campus, so no plan exists. Each
     * option also has nineteen meetings on another day, at times of its own so that nothing
     * merges, and {@code copies} repeats each option under other class numbers.
     */
    static List<Course> clashing(int options, int copies) {
        var courses = new ArrayList<Course>();
        for (int c = 0; c < 2; c++) {
            var sections = new ArrayList<Section>();
            for (int k = 0; k < options; k++) {
                var meetings = new ArrayList<Meeting>();
                meetings.add(new Meeting(1, 540, 600, "Main", null));
                for (int j = 0; j < 19; j++) {
                    int start = 600 + 20 * j + k % 10;
                    meetings.add(new Meeting(2 + c, start, start + 1 + k / 10, "Main", null));
                }
                for (int copy = 0; copy < copies; copy++) {
                    String number = String.valueOf(1000 * (c + 1) + 10 * k + copy);
                    sections.add(section(number, meetings.toArray(Meeting[]::new)));
                }
            }
            courses.add(course(c == 0 ? "A" : "B", sections.toArray(Section[]::new)));
        }
        return courses;
    }

    /** A clock that moves on by one at each reading, so a limit of n stops at the (n + 1)th reading after the start. */
    private static LongSupplier ticks() {
        long[] now = {0};
        return () -> now[0]++;
    }

    private static Scheduler.Limits limit(long readings, LongSupplier clock) {
        return new Scheduler.Limits(Scheduler.MAX_NODES, Scheduler.MAX_PLANS, readings, clock);
    }

    @Test
    void timeLimitCoversFindingConflicts() {
        var preview = crafted(20, 12, true);
        var result = Scheduler.solve(preview.courses(), preview.preferences(), preview.limit(), limit(3, ticks()));
        assertThat(result.truncated()).isTrue();
        assertThat(result.explored()).isZero();
    }

    @Test
    void timeLimitCoversExplainingAnEmptyResult() {
        var courses = clashing(100, 1);
        long[] readings = {0};
        var full = Scheduler.solve(courses, defaults(), 5, limit(Long.MAX_VALUE, () -> readings[0]++));
        assertThat(full.truncated()).isFalse();
        assertThat(full.reasons()).containsExactly("A and B overlap in every combination of eligible options.");
        // Halfway through its clock readings, the search has finished and the explanation has not.
        var stopped = Scheduler.solve(courses, defaults(), 5, limit(readings[0] / 2, ticks()));
        assertThat(stopped.truncated()).isTrue();
        assertThat(stopped.plans()).isEmpty();
        assertThat(stopped.reasons()).isEmpty();
        assertThat(stopped.explored()).isEqualTo(full.explored()).isPositive();
        assertThat(stopped.pruned()).isEqualTo(full.pruned());
    }

    @Test
    void onlyABusyTimeLimitMarksTheResultsItStops() {
        var preview = crafted(20, 12, true);
        var busy = new Scheduler.Limits(Scheduler.MAX_NODES, Scheduler.MAX_PLANS, 3, ticks(), true);
        var stopped = Scheduler.solve(preview.courses(), preview.preferences(), preview.limit(), busy);
        assertThat(stopped.truncated()).isTrue();
        assertThat(stopped.busy()).isTrue();
        var timed = Scheduler.solve(preview.courses(), preview.preferences(), preview.limit(), limit(3, ticks()));
        assertThat(timed.truncated()).isTrue();
        assertThat(timed.busy()).isFalse();
        // A busy search that the node budget stops, or that finishes, is not marked.
        var nodes = Scheduler.solve(preview.courses(), preview.preferences(), preview.limit(),
                new Scheduler.Limits(10, Scheduler.MAX_PLANS, Long.MAX_VALUE, System::nanoTime, true));
        assertThat(nodes.truncated()).isTrue();
        assertThat(nodes.busy()).isFalse();
        var finished = Scheduler.solve(List.of(course("A", section("1", at(600)))), defaults(), 1,
                Scheduler.Limits.whileBusy(Duration.ofSeconds(10).toNanos()));
        assertThat(finished.truncated()).isFalse();
        assertThat(finished.busy()).isFalse();
    }

    @Test
    void explainingRepeatedOptionsCostsNoMoreThanExplainingEachOnce() {
        long[] once = {0}, repeated = {0};
        var single = Scheduler.solve(clashing(20, 1), defaults(), 5, limit(Long.MAX_VALUE, () -> once[0]++));
        var copies = Scheduler.solve(clashing(20, 8), defaults(), 5, limit(Long.MAX_VALUE, () -> repeated[0]++));
        assertThat(copies.reasons()).isEqualTo(single.reasons()).isNotEmpty();
        assertThat(repeated[0]).isEqualTo(once[0]);
    }

    @Test
    void craftedInputsPassRequestValidation() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            for (var preview : List.of(crafted(48, 5, false), crafted(48, 5, true), crafted(20, 12, true), bundled())) {
                assertThat(factory.getValidator().validate(preview)).isEmpty();
                var meetings = preview.courses().stream().flatMap(c -> c.sections().stream())
                        .flatMap(s -> s.meetings().stream()).toList();
                boolean dated = meetings.getFirst().starts() != null;
                assertThat(Segments.of(null, null, meetings).count()).isEqualTo(dated ? Segments.MAX : 1);
                if (preview.groups().getFirst().options().size() == 3) {
                    assertThat(meetings).hasSize(2160).allMatch(m -> m.day() == 1);
                    assertThat(preview.courses()).allMatch(c -> c.options().size() == 3
                            && c.options().stream().allMatch(o -> o.size() == 6));
                } else {
                    assertThat(meetings).hasSize(2400);
                }
            }
        }
    }
}
