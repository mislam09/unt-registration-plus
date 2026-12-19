package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.*;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SchedulerTest {
    static Preferences defaults() {
        return new Preferences(20,540,1020,true,true,true,true,true,
                Set.of(),Set.of(),Set.of(),List.of());
    }

    static Meeting at(int start) {
        return new Meeting(1,start,start + 60,"Main",null);
    }

    static Section section(String number,Meeting... meetings) {
        return new Section(number,number,"Lecture","In person","Open",5,10,
                meetings.length==0 ? "async" : "scheduled",
                List.of(new Instructor("i"+number,"Sample")),List.of(meetings));
    }

    static Course course(String code,Section... sections) {
        return new Course(code,code,BigDecimal.ONE,"","","",List.of(sections),
                Arrays.stream(sections).map(s -> List.of(s.classNumber())).toList(),List.of());
    }

    @Test
    void halfOpenIntervalsAndCampusBuffer() {
        assertThat(Scheduler.conflict(at(540),at(600),20)).isFalse();
        assertThat(Scheduler.conflict(at(540),at(599),0)).isTrue();
        var park = new Meeting(1,610,660,"Park",null);
        assertThat(Scheduler.conflict(park,at(540),10)).isFalse();
        assertThat(Scheduler.conflict(at(540),park,11)).isTrue();
        assertThat(Scheduler.conflict(at(540),new Meeting(2,540,600,"Park",null),20)).isFalse();
        assertThat(Scheduler.conflict(at(540),new Meeting(1,600,650,null,null),20)).isFalse();
    }

    @Test
    void preservesLinkedChoicesAndExplainsPinConflicts() {
        var linked = new Course("A","A",BigDecimal.ONE,"","","",
                List.of(section("1",at(540)),section("2",at(600)),section("3",at(640))),
                List.of(List.of("1","2"),List.of("1","3")),List.of());
        var prefs = new Preferences(0,480,1100,true,true,false,false,false,
                Set.of(),Set.of("1"),Set.of("3"),List.of());
        var valid = Scheduler.solve(List.of(linked),prefs,5);
        assertThat(valid.plans()).hasSize(1);
        assertThat(valid.plans().getFirst().classes().get("A")).containsExactly("1","2");
        var impossible = Scheduler.solve(List.of(linked,course("B",section("4",at(630)))),prefs,5);
        assertThat(impossible.plans()).isEmpty();
        assertThat(impossible.reasons().getFirst()).contains("A","B");
    }

    @Test
    void rejectsInternalConflictsAndUnavailableMeetings() {
        var linked = new Course("A","A",BigDecimal.ONE,"","","",
                List.of(section("1",at(540)),section("2",at(550))),
                List.of(List.of("1","2")),List.of());
        assertThat(Scheduler.solve(List.of(linked),defaults(),1).plans()).isEmpty();
        var prefs = new Preferences(0,480,1100,true,true,false,false,false,
                Set.of(),Set.of(),Set.of(),List.of(new Preferences.Block(1,570,600)));
        var c = course("X",section("1",at(540)),section("2",at(600)));
        var result = Scheduler.solve(List.of(c),prefs,2);
        assertThat(result.plans()).hasSize(1);
        assertThat(result.plans().getFirst().classes().get("X")).containsExactly("2");
    }

    @Test
    void unknownIsDistinctFromAsynchronous() {
        var c = course("A",section("1"),new Section("2","2","Lab","Web","Open",1,1,
                "unknown",List.of(),List.of()));
        var plans = Scheduler.solve(List.of(c),defaults(),3).plans();
        assertThat(plans).hasSize(1);
        assertThat(plans.getFirst().days()).isZero();
        assertThat(plans.getFirst().classes().get("A")).containsExactly("1");
    }

    @Test
    void preferredInstructorAndHoursAffectRank() {
        var course = course("A",section("1",at(480)),section("2",at(600)),section("3",at(780)));
        var prefs = new Preferences(0,540,1020,true,true,false,false,false,
                Set.of("i3"),Set.of(),Set.of(),List.of());
        var result = Scheduler.solve(List.of(course),prefs,3);
        assertThat(result.plans()).extracting(Scheduler.Plan::penalty).containsExactly(0,90,210);
        assertThat(result.plans().getFirst().classes().get("A")).containsExactly("3");
    }

    @Test
    void addingMeetingCanReduceGap() {
        var a = course("A",section("1",at(600)));
        var b = course("B",section("2",at(720)));
        var c = course("C",section("3",at(660)),section("4",at(830)));
        var plan = Scheduler.solve(List.of(a,b,c),defaults(),1).plans().getFirst();
        assertThat(plan.gapMinutes()).isZero();
        assertThat(plan.longestDay()).isEqualTo(180);
        assertThat(plan.classes().get("C")).containsExactly("3");
    }

    @Test
    void stalePinsAreRejected() {
        var prefs = new Preferences(0,540,1020,true,true,false,false,false,
                Set.of(),Set.of("4"),Set.of(),List.of());
        assertThatThrownBy(() -> Scheduler.solve(List.of(course("A",section("1"))),prefs,1))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void boundedEvenWhenEverythingTies() {
        var courses = new ArrayList<Course>();
        for (int i=1; i<=9; i++) {
            courses.add(course("C"+i,section(i+"1"),section(i+"2"),section(i+"3"),
                    section(i+"4"),section(i+"5")));
        }
        var result = Scheduler.solve(courses,defaults(),3);
        assertThat(result.truncated()).isTrue();
        assertThat(result.explored()).isEqualTo(250000);
        assertThat(result.plans()).hasSize(3);
    }
}
