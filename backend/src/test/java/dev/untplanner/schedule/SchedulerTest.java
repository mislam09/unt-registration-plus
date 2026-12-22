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
    void meetingBetweenTwoCampusesAddsAtMostOneChange() {
        // Either R option keeps one change between campuses A and B. Counting two would prune R 2.
        var p = course("P",section("10",new Meeting(1,540,600,"A",null)));
        var q = course("Q",section("20",new Meeting(1,700,760,"B",null)));
        var r = course("R",section("1",new Meeting(1,600,657,"B",null)),section("2",new Meeting(1,620,680,"A",null)));
        var prefs = new Preferences(0,0,1440,true,true,false,true,false,Set.of(),Set.of(),Set.of(),List.of());
        var plans = Scheduler.solve(List.of(p,q,r),prefs,1).plans();
        assertThat(plans).isEqualTo(Scheduler.baseline(List.of(p,q,r),prefs,1,Scheduler.Limits.NONE).plans());
        assertThat(plans.getFirst().classes().get("R")).containsExactly("2");
        assertThat(plans.getFirst().penalty()).isEqualTo(85);
    }

    @Test
    void timelineTotalsMatchRankingAcrossPlacementsAndRemovals() {
        String[] campuses = {"Main","Park","Frisco",null};
        var prefs = new Preferences(0,0,1440,false,false,false,true,true,Set.of(),Set.of(),Set.of(),List.of());
        var random = new Random(31);
        var ids = new HashMap<String,Integer>();
        int changes = 0, excess = 0;
        for (int trial=0; trial<300; trial++) {
            var timeline = new Scheduler.Timeline(64,64);
            var chosen = new ArrayList<Scheduler.Option>();
            for (int step=0; step<60; step++) {
                if (!chosen.isEmpty() && random.nextInt(3)==0) {
                    timeline.remove(Scheduler.pack(chosen.removeLast().meetings(),ids));
                } else {
                    var meetings = new ArrayList<Meeting>();
                    for (int k=0, n=1 + random.nextInt(3); k<n; k++) {
                        int start = 420 + 5 * random.nextInt(180);
                        var m = new Meeting(1 + random.nextInt(3),start,start + 20 + 5 * random.nextInt(30),
                                campuses[random.nextInt(4)],null);
                        if (chosen.stream().flatMap(o -> o.meetings().stream()).noneMatch(x -> Scheduler.conflict(m,x,0))
                                && meetings.stream().noneMatch(x -> Scheduler.conflict(m,x,0))) meetings.add(m);
                    }
                    if (meetings.isEmpty()) continue;
                    timeline.place(Scheduler.pack(meetings,ids));
                    chosen.add(new Scheduler.Option(step,"C"+step,List.of(""+step),meetings,false,0,0,List.of(),false));
                }
                var plan = Ranking.score(chosen,prefs);
                assertThat(new long[]{timeline.days,timeline.transfers,timeline.excess}).as("trial %d step %d",trial,step)
                        .containsExactly(plan.days(),plan.transfers(),plan.breakdown().longDays());
                changes += plan.transfers();
                excess += plan.breakdown().longDays();
            }
        }
        assertThat(List.of(changes,excess)).allMatch(n -> n > 1000);
    }

    @Test
    void stalePinsAreRejected() {
        var prefs = new Preferences(0,540,1020,true,true,false,false,false,
                Set.of(),Set.of("4"),Set.of(),List.of());
        assertThatThrownBy(() -> Scheduler.solve(List.of(course("A",section("1"))),prefs,1))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("section 4 is not listed");
    }

    @Test
    void staleExclusionsAreIgnored() {
        var prefs = new Preferences(0,540,1020,true,true,false,false,false,
                Set.of(),Set.of(),Set.of("4","2"),List.of());
        var plans = Scheduler.solve(List.of(course("A",section("1",at(600)),section("2",at(660)))),prefs,5).plans();
        assertThat(plans).extracting(p -> p.classes().get("A")).containsExactly(List.of("1"));
    }

    static Preferences none() {
        return new Preferences(0,0,1440,true,false,false,false,false,Set.of(),Set.of(),Set.of(),List.of());
    }

    @Test
    void boundedWhenGapsDefeatTheBound() {
        // Two classes leave the day between them open. Each other course has a long meeting that fills
        // most of it, but all of those are at the same time, so the bound expects far too little.
        var courses = new ArrayList<Course>();
        var prefs = new Preferences(0,0,1440,true,true,false,false,false,Set.of(),Set.of(),Set.of(),List.of());
        courses.add(course("A",section("1",new Meeting(1,400,410,"Main",null))));
        courses.add(course("B",section("2",new Meeting(1,1400,1410,"Main",null))));
        for (int i=1; i<8; i++) {
            var sections = new Section[20];
            for (int j=0; j<19; j++) {
                int start = 420 + 3 * (19 * i + j);
                sections[j] = section(String.valueOf(100 * i + j),new Meeting(1,start,start + 2,"Main",null));
            }
            sections[19] = section(String.valueOf(100 * i + 99),new Meeting(1,900,1390,"Main",null));
            courses.add(course("C"+i,sections));
        }
        var nodes = new Scheduler.Limits(Scheduler.MAX_NODES,Long.MAX_VALUE,Long.MAX_VALUE);
        var result = Scheduler.solve(courses,prefs,3,nodes);
        assertThat(result.truncated()).isTrue();
        assertThat(result.explored()).isEqualTo(Scheduler.MAX_NODES);
        assertThat(result.plans()).hasSize(3);
        var enumerated = Scheduler.baseline(courses,prefs,3,new Scheduler.Limits(Long.MAX_VALUE,1000,Long.MAX_VALUE));
        assertThat(enumerated.truncated()).isTrue();
        assertThat(enumerated.completed()).isEqualTo(1000);
    }

    @Test
    void interchangeableSectionsExpandInClassNumberOrder() {
        var courses = new ArrayList<Course>();
        for (int i=1; i<=9; i++) {
            courses.add(course("C"+i,section(i+"1"),section(i+"2"),section(i+"3"),
                    section(i+"4"),section(i+"5")));
        }
        var result = Scheduler.solve(courses,defaults(),3);
        assertThat(result.truncated()).isFalse();
        assertThat(result.explored()).isEqualTo(9);
        assertThat(result.plans()).extracting(p -> p.classes().get("C9"))
                .containsExactly(List.of("91"),List.of("92"),List.of("93"));
        assertThat(result.plans()).allMatch(p -> p.classes().get("C1").equals(List.of("11")));

        var a = course("A",section("9",at(600)),section("100",at(600)),section("10",at(600)));
        var b = course("B",section("2",at(720)),section("11",at(720)));
        var plans = Scheduler.solve(List.of(b,a),none(),5).plans();
        assertThat(plans).extracting(p -> p.classes().toString()).containsExactly(
                "{A=[100], B=[11]}","{A=[100], B=[2]}","{A=[10], B=[11]}","{A=[10], B=[2]}","{A=[9], B=[11]}");
        assertThat(plans).isEqualTo(Scheduler.baseline(List.of(b,a),none(),5,Scheduler.Limits.NONE).plans());
    }

    @Test
    void interchangeableSectionsCountTowardThePlanCap() {
        // One branch holds all six combinations of three and two interchangeable sections.
        var a = course("A",section("9",at(600)),section("100",at(600)),section("10",at(600)));
        var b = course("B",section("2",at(720)),section("11",at(720)));
        var capped = Scheduler.solve(List.of(b,a),none(),5,new Scheduler.Limits(Scheduler.MAX_NODES,4,Long.MAX_VALUE));
        assertThat(capped.truncated()).isTrue();
        assertThat(capped.completed()).isEqualTo(4);
        assertThat(capped.plans()).extracting(p -> p.classes().toString()).containsExactly(
                "{A=[100], B=[11]}","{A=[100], B=[2]}","{A=[10], B=[11]}","{A=[10], B=[2]}");
        var exact = Scheduler.solve(List.of(b,a),none(),5,new Scheduler.Limits(Scheduler.MAX_NODES,6,Long.MAX_VALUE));
        assertThat(exact.truncated()).isFalse();
        assertThat(exact.completed()).isEqualTo(6);
        assertThat(exact.plans()).isEqualTo(Scheduler.solve(List.of(b,a),none(),5).plans());
    }

    @Test
    void equalPenaltiesResolveWithoutVisitingEveryTie() {
        var courses = new ArrayList<Course>();
        for (int i=0; i<9; i++) {
            var sections = new Section[5];
            for (int j=0; j<5; j++) {
                int k = 5 * i + j;
                sections[j] = section(i+""+j,new Meeting(1 + k % 7,420 + 60 * (k / 7),470 + 60 * (k / 7),"Main",null));
            }
            courses.add(course("C"+i,sections));
        }
        var result = Scheduler.solve(courses,none(),3);
        assertThat(result.truncated()).isFalse();
        assertThat(result.explored()).isLessThan(1000);
        assertThat(result.plans()).extracting(Scheduler.Plan::penalty).containsOnly(0);
        assertThat(result.plans()).extracting(p -> p.classes().get("C8"))
                .containsExactly(List.of("80"),List.of("81"),List.of("82"));
    }

    @Test
    void penaltiesUseDocumentedWeights() {
        var main = course("A",section("1",new Meeting(1,540,600,"Main",null)));
        var park = course("B",section("2",new Meeting(1,640,700,"Park",null)));
        var plan = Scheduler.solve(List.of(main,park),defaults(),1).plans().getFirst();
        assertThat(plan.transfers()).isEqualTo(1);
        assertThat(plan.breakdown()).isEqualTo(new Scheduler.Penalties(0,0,40,75,45,0));
        assertThat(plan.penalty()).isEqualTo(160);
        var off = new Preferences(20,540,1020,true,true,true,false,true,Set.of(),Set.of(),Set.of(),List.of());
        var unweighted = Scheduler.solve(List.of(main,park),off,1).plans().getFirst();
        assertThat(unweighted.transfers()).isEqualTo(1);
        assertThat(unweighted.breakdown().transfers()).isZero();

        var spread = course("C",section("3",new Meeting(2,540,600,"Main",null)),
                section("4",new Meeting(1,600,640,"Main",null)));
        var days = Scheduler.solve(List.of(main,spread),defaults(),2).plans();
        assertThat(days).extracting(p -> p.classes().get("C")).containsExactly(List.of("4"),List.of("3"));
        assertThat(days).extracting(p -> p.breakdown().days()).containsExactly(75,150);

        var early = course("D",section("5",new Meeting(3,540,600,"Main",null)));
        var late = course("E",section("6",new Meeting(3,1040,1100,"Main",null)));
        var longDay = Scheduler.solve(List.of(early,late),defaults(),1).plans().getFirst();
        assertThat(longDay.longestDay()).isEqualTo(560);
        assertThat(longDay.breakdown()).isEqualTo(new Scheduler.Penalties(120,0,440,75,0,80));
    }

    @Test
    void unattainablePreferredInstructorCostsNothing() {
        var c = course("A",section("1",at(600)),section("2",at(660)));
        var prefs = new Preferences(0,540,1020,true,true,false,false,false,
                Set.of("i2"),Set.of(),Set.of("2"),List.of());
        var plan = Scheduler.solve(List.of(c),prefs,5).plans().getFirst();
        assertThat(plan.breakdown().instructors()).isZero();
        var attainable = new Preferences(0,540,1020,true,true,false,false,false,
                Set.of("i2"),Set.of(),Set.of(),List.of());
        assertThat(Scheduler.solve(List.of(c),attainable,5).plans()).extracting(p -> p.breakdown().instructors())
                .containsExactly(0,90);
    }

    @Test
    void namesEveryCourseInAConflictAndWhatRuledOutOptions() {
        var a = course("A",section("1",at(540)),section("2",at(600)));
        var b = course("B",section("3",at(540)),section("4",at(600)));
        var c = course("C",section("5",at(540)),section("6",at(600)));
        var three = Scheduler.solve(List.of(a,b,c,course("D",section("7",at(800)))),defaults(),3);
        assertThat(three.plans()).isEmpty();
        assertThat(three.reasons()).containsExactly("A, B and C overlap in every combination.");

        var art = course("ART",section("8",new Meeting(1,600,680,"Main",null)),
                new Section("9","9","Lecture","Online","Open",5,10,"unknown",List.of(),List.of()));
        var csce = course("CSCE",section("10",new Meeting(1,690,740,"Park",null)));
        var travel = Scheduler.solve(List.of(csce,art),defaults(),3);
        assertThat(travel.reasons()).containsExactly(
                "CSCE and ART fit together only with less than 20 minutes to travel between campuses.",
                "Other ART options are left out because of class times that are not announced yet.");

        var minute = new Preferences(1,540,1020,true,true,false,false,false,Set.of(),Set.of(),Set.of(),List.of());
        assertThat(Scheduler.solve(List.of(course("X",section("13",new Meeting(1,600,650,"Main",null))),
                course("Y",section("14",new Meeting(1,650,700,"Park",null)))),minute,3).reasons()).containsExactly(
                "X and Y fit together only with less than 1 minute to travel between campuses.");

        var sameCampus = Scheduler.solve(List.of(course("X",section("11",at(540))),
                course("Y",section("12",at(570)))),none(),3);
        assertThat(sameCampus.reasons()).containsExactly("X and Y overlap in every combination.");
    }

    @Test
    void saysWhichChoicesLeaveACourseWithoutAnOptionAndHowToChangeThem() {
        var closed = new Section("1","1","Lecture","In person","Closed",0,10,"scheduled",List.of(),List.of(at(600)));
        var english = course("ENGL 1310",closed,section("2",at(720)));
        assertThat(Scheduler.solve(List.of(english),pinning(Set.of("1"),Set.of()),3).reasons()).containsExactly(
                "ENGL 1310 cannot be scheduled because of your pinned sections and sections that are not open. "
                        + "Unpin a section or turn off “Only use open sections” in Preferences.");
        assertThat(Scheduler.solve(List.of(course("ENGL 1310",closed,section("2",at(720)),section("3",at(540)))),
                pinning(Set.of(),Set.of("3")),3).reasons()).containsExactly(
                "ENGL 1310 cannot be scheduled because of your excluded sections, sections that are not open and your "
                        + "busy times. Stop excluding a section, turn off “Only use open sections” or change your "
                        + "busy times in Preferences.");
    }

    @Test
    void tellsLinkedSectionsThatOverlapFromThoseTooFarApart() {
        var lecture = section("1",new Meeting(1,600,650,"Main",null));
        var near = section("2",new Meeting(1,640,680,"Main",null));
        var far = section("3",new Meeting(1,655,685,"Park",null));
        var prefs = pinning(Set.of(),Set.of());
        assertThat(Scheduler.solve(List.of(linked("A",lecture,near)),prefs,3).reasons())
                .containsExactly("A cannot be scheduled because of linked sections that overlap.");
        assertThat(Scheduler.solve(List.of(linked("A",lecture,far)),prefs,3).reasons())
                .containsExactly("A cannot be scheduled because of the travel time between campuses. "
                        + "Shorten the travel time in Preferences.");
        var incomplete = new Course("A","A",BigDecimal.ONE,"","","",List.of(lecture),List.of(),List.of());
        assertThat(Scheduler.solve(List.of(incomplete),prefs,3).reasons())
                .containsExactly("A cannot be scheduled because its linked sections are not all listed.");
    }

    /** Monday from 11:30 AM to 1:00 PM is unavailable, and only open sections are used. */
    private static Preferences pinning(Set<String> pinned, Set<String> excluded) {
        return new Preferences(20,540,1020,true,true,false,false,false,Set.of(),pinned,excluded,
                List.of(new Preferences.Block(1,690,780)));
    }

    private static Course linked(String code, Section a, Section b) {
        return new Course(code,code,BigDecimal.ONE,"","","",List.of(a,b),
                List.of(List.of(a.classNumber(),b.classNumber())),List.of());
    }
}
