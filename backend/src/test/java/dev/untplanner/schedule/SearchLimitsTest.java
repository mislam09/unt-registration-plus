package dev.untplanner.schedule;

import jakarta.validation.Validation;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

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
