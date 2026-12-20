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
            groups.add(new Preview.Group(slots, options));
        }
        var prefs = new Preferences(0, 0, 1440, false, true, true, true, true, Set.of(), Set.of(), Set.of(),
                List.of());
        return new Preview(groups, prefs, 20);
    }

    @Test
    void timeLimitStopsASearchThatNoBoundPrunes() {
        var preview = crafted(20, 12, true);
        var courses = preview.courses();
        var limit = Duration.ofMillis(300);
        long started = System.nanoTime();
        var result = Scheduler.solve(courses, null, null, preview.preferences(), preview.limit(), limit);
        var elapsed = Duration.ofNanos(System.nanoTime() - started);
        assertThat(result.truncated()).isTrue();
        assertThat(result.pruned()).isZero();
        assertThat(result.plans()).hasSize(20);
        // Neither budget ended the search, and the clock is read only between whole blocks of nodes.
        assertThat(result.explored()).isPositive().isLessThan(Scheduler.MAX_NODES);
        assertThat(result.explored() % Scheduler.CLOCK_NODES).isZero();
        assertThat(result.completed()).isLessThan(Scheduler.MAX_PLANS);
        assertThat(elapsed).isGreaterThan(limit).isLessThan(limit.plusSeconds(1));
    }

    @Test
    void craftedInputsPassRequestValidation() {
        try (var factory = Validation.buildDefaultValidatorFactory()) {
            for (var preview : List.of(crafted(48, 5, false), crafted(48, 5, true), crafted(20, 12, true))) {
                assertThat(factory.getValidator().validate(preview)).isEmpty();
                var meetings = preview.courses().stream().flatMap(c -> c.sections().stream())
                        .flatMap(s -> s.meetings().stream()).toList();
                assertThat(meetings).hasSize(2400);
                boolean dated = meetings.getFirst().starts() != null;
                assertThat(Segments.of(null, null, meetings).count()).isEqualTo(dated ? Segments.MAX : 1);
            }
        }
    }
}
