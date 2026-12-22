package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.entry;

class OptionalCoursesTest {
    /** Solves with and without pruning, requires the same result, and returns it. */
    private static Scheduler.Result solve(List<Course> courses, Set<String> optional, Preferences prefs, int limit) {
        var top = Scheduler.solve(courses, optional, null, null, prefs, limit, Scheduler.Limits.UNTIMED);
        var full = Scheduler.baseline(courses, optional, null, null, prefs, limit, Scheduler.Limits.NONE);
        assertThat(top.plans()).isEqualTo(full.plans());
        assertThat(top.reasons()).isEqualTo(full.reasons());
        assertThat(top.unavailable()).isEqualTo(full.unavailable());
        assertThat(top.truncated()).isFalse();
        return top;
    }

    private static Section unknown(String number) {
        return new Section(number, number, "Lecture", "Online", "Open", 5, 10, "unknown", List.of(), List.of());
    }

    @Test
    void leavesOutAnOptionalCourseThatCannotFit() {
        var a = course("A", section("1", at(540)));
        var b = course("B", section("2", at(660)));
        var elective = course("E", section("3", at(560)), section("4", at(680)));
        var required = Scheduler.solve(List.of(a, b, elective), defaults(), 5);
        assertThat(required.plans()).isEmpty();
        assertThat(required.reasons()).containsExactly("A, B and E overlap in every combination.");

        var result = solve(List.of(a, b, elective), Set.of("E"), defaults(), 5);
        assertThat(result.reasons()).isEmpty();
        assertThat(result.unavailable()).isEmpty();
        assertThat(result.plans()).singleElement().satisfies(plan -> {
            assertThat(plan.classes()).containsOnlyKeys("A", "B");
            assertThat(plan.omitted()).containsExactly("E");
        });
        var fits = course("E", section("3", at(560)), section("5", at(800)));
        var included = solve(List.of(a, b, fits), Set.of("E"), defaults(), 5).plans();
        assertThat(included).extracting(Scheduler.Plan::omitted).containsExactly(List.of(), List.of("E"));
        assertThat(included.getFirst().classes()).containsEntry("E", List.of("5"));
    }

    @Test
    void includesMoreOptionalCoursesBeforeAnyPenalty() {
        var prefs = new Preferences(0, 540, 1020, true, false, false, false, false, Set.of(), Set.of(), Set.of(),
                List.of());
        // E meets only from 5 to 6 am, before the preferred hours: 120 points against none without it.
        var a = course("A", section("1", at(600)));
        var early = course("E", section("2", at(300)));
        var plans = solve(List.of(a, early), Set.of("E"), prefs, 5).plans();
        assertThat(plans).extracting(Scheduler.Plan::omitted).containsExactly(List.of(), List.of("E"));
        assertThat(plans).extracting(Scheduler.Plan::penalty).containsExactly(120, 0);

        // Equal plans that leave out as many courses order by class lists, an omitted course's last.
        var f = course("F", section("3", at(720)));
        var g = course("G", section("4", at(720)));
        var one = solve(List.of(a, f, g), Set.of("F", "G"), prefs, 5).plans();
        assertThat(one).extracting(p -> p.classes().toString()).containsExactly("{A=[1], F=[3]}", "{A=[1], G=[4]}",
                "{A=[1]}");
        assertThat(one).extracting(Scheduler.Plan::omitted).containsExactly(List.of("G"), List.of("F"),
                List.of("F", "G"));
        assertThat(one).extracting(Scheduler.Plan::penalty).containsOnly(0);
    }

    @Test
    void reportsOmissionsOnlyWhenARequestHasOptionalCourses() {
        var a = course("A", section("1", at(600)));
        var plain = Scheduler.solve(List.of(a), defaults(), 1);
        assertThat(plain.plans().getFirst().omitted()).isNull();
        assertThat(plain.unavailable()).isNull();
        var none = solve(List.of(a), Set.of(), defaults(), 1);
        assertThat(none.plans().getFirst().omitted()).isNull();
        assertThat(none.unavailable()).isNull();
        var b = course("B", section("2", at(720)));
        var some = solve(List.of(a, b), Set.of("B"), defaults(), 1);
        assertThat(some.plans().getFirst().omitted()).isEmpty();
        assertThat(some.unavailable()).isEmpty();
    }

    @Test
    void explainsOnlyConflictsBetweenRequiredCourses() {
        var a = course("A", section("1", at(540)));
        var b = course("B", section("2", at(560)));
        var c = course("C", section("3", at(700)));
        var elective = course("E", section("4", at(530)), unknown("5"));
        var result = solve(List.of(elective, a, c, b), Set.of("E"), defaults(), 5);
        assertThat(result.plans()).isEmpty();
        assertThat(result.reasons()).containsExactly("A and B overlap in every combination.");
        var last = solve(List.of(a, b, course("F", section("7", at(570)))), Set.of("F"), defaults(), 5);
        assertThat(last.reasons()).containsExactly("A and B overlap in every combination.");

        var closed = course("D", unknown("6"));
        var missing = solve(List.of(a, closed, elective), Set.of("E"), defaults(), 5);
        assertThat(missing.reasons()).containsExactly("D cannot be scheduled because of class times that are not announced yet.");
    }

    @Test
    void leavesOutAnOptionalCourseWithoutEligibleOptions() {
        var a = course("A", section("1", at(540)));
        var elective = course("E", unknown("2"));
        var result = solve(List.of(a, elective), Set.of("E"), defaults(), 5);
        assertThat(result.reasons()).isEmpty();
        assertThat(result.unavailable())
                .containsExactly(entry("E", "E cannot be scheduled because of class times that are not announced yet."));
        assertThat(result.plans()).singleElement().satisfies(plan -> {
            assertThat(plan.classes()).containsOnlyKeys("A");
            assertThat(plan.omitted()).containsExactly("E");
        });

        // Only courses without an eligible option are unavailable, in code order. F has one but cannot
        // fit, and Z's only section is closed while open seats are required.
        var closed = new Section("3", "3", "Lecture", "In person", "Closed", 0, 10, "scheduled", List.of(),
                List.of(at(700)));
        var f = course("F", section("4", at(560)));
        var several = solve(List.of(a, course("Z", closed), f, elective), Set.of("Z", "F", "E"), defaults(), 5);
        assertThat(several.reasons()).isEmpty();
        assertThat(several.unavailable()).containsExactly(
                entry("E", "E cannot be scheduled because of class times that are not announced yet."),
                entry("Z", "Z cannot be scheduled because of sections that are not open. Turn off “Only use open sections” in Preferences."));
        assertThat(several.plans()).singleElement()
                .satisfies(plan -> assertThat(plan.omitted()).containsExactly("E", "F", "Z"));
    }

    @Test
    void schedulesAtLeastOneCourseWhenEveryCourseIsOptional() {
        var a = course("A", section("1", at(540)), section("2", at(600)));
        var b = course("B", section("3", at(540)));
        var plans = solve(List.of(a, b), Set.of("A", "B"), defaults(), 20).plans();
        assertThat(plans).extracting(p -> p.classes().toString())
                .containsExactly("{A=[2], B=[3]}", "{A=[1]}", "{A=[2]}", "{B=[3]}");
        assertThat(plans).allMatch(p -> !p.classes().isEmpty());

        var none = solve(List.of(course("C", unknown("4")), course("D", unknown("5"))), Set.of("C", "D"),
                defaults(), 5);
        assertThat(none.plans()).isEmpty();
        assertThat(none.reasons()).containsExactly("C cannot be scheduled because of class times that are not announced yet.",
                "D cannot be scheduled because of class times that are not announced yet.");
        assertThat(none.unavailable()).containsExactly(entry("C", "C cannot be scheduled because of class times that are not announced yet."),
                entry("D", "D cannot be scheduled because of class times that are not announced yet."));
    }

    @Test
    void pinsNarrowAnOptionalCourseWithoutRequiringIt() {
        var a = course("A", section("1", at(540)));
        var elective = course("E", section("2", at(540)), section("3", at(700)));
        var prefs = new Preferences(20, 540, 1020, true, true, true, true, true, Set.of(), Set.of("2"), Set.of(),
                List.of());
        var plans = solve(List.of(a, elective), Set.of("E"), prefs, 5).plans();
        assertThat(plans).singleElement().satisfies(plan -> assertThat(plan.omitted()).containsExactly("E"));
    }

    @Test
    void optionalCoursesDoNotCountTowardTheOptionLimit() {
        // 480 eligible options are allowed, and leaving out each of two optional courses adds none.
        var courses = new java.util.ArrayList<Course>();
        for (int c = 0; c < 10; c++) {
            var sections = new Section[48];
            for (int s = 0; s < 48; s++) {
                sections[s] = section(String.valueOf(1000 * c + s), new Meeting(1 + c % 5, 400 + 20 * s,
                        410 + 20 * s, "Main", null));
            }
            courses.add(course("C" + c, sections));
        }
        var prefs = new Preferences(0, 0, 1440, true, false, false, false, false, Set.of(), Set.of(), Set.of(),
                List.of());
        var result = Scheduler.solve(courses, Set.of("C0", "C1"), null, null, prefs, 1, Scheduler.Limits.UNTIMED);
        assertThat(result.plans()).singleElement().satisfies(plan -> assertThat(plan.omitted()).isEmpty());
    }
}
