package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Instructor;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class SchedulerComparisonTest {
    record Case(String tier, int seed, String profile, List<Course> courses, Preferences prefs, int limit) {}

    private static final int[] MWF = {480, 540, 600, 660, 720, 780, 840, 900};
    private static final int[] TR = {480, 570, 660, 750, 840, 930};
    private static final String[] PROFILES = {"planner", "all", "favorites", "ties"};

    private static Case seeded(int seed) {
        var random = new Random(4250L + seed);
        int width = 3 + seed % 3;
        int count = 3 + (seed / 3) % 4;
        var courses = new ArrayList<Course>();
        for (int c = 1; c <= count; c++) {
            var sections = new Section[width];
            for (int s = 0; s < width; s++) {
                int start = 450 + 30 * random.nextInt(20);
                String campus = random.nextBoolean() ? "Main" : "Park";
                int day = 1 + random.nextInt(3);
                int length = random.nextBoolean() ? 50 : 80;
                sections[s] = section(String.valueOf(c * 100 + s),
                        new Meeting(day, start, start + length, campus, null),
                        new Meeting(day + 2, start, start + length, campus, null));
            }
            courses.add(course("TEST " + c,sections));
        }
        return new Case("seeded", seed, "all", courses, defaults(), 5);
    }

    /** Linked lectures and labs, repeated meeting patterns, async, unknown and closed sections. */
    private static Case varied(int seed) {
        var random = random(9100, seed);
        var courses = new ArrayList<Course>();
        var numbers = new HashSet<String>();
        for (int c = 1, count = 2 + random.nextInt(4); c <= count; c++) {
            var lectures = new ArrayList<Section>();
            for (int s = 0, n = 2 + random.nextInt(4); s < n; s++) {
                List<Meeting> times = s > 0 && random.nextInt(3) == 0
                        ? lectures.get(random.nextInt(s)).meetings() : pattern(random, random.nextInt(4) == 0 ? "Park" : "Main");
                String timing = random.nextInt(10) == 0 ? "unknown" : random.nextInt(9) == 0 ? "async" : "scheduled";
                lectures.add(build(random, numbers, timing, timing.equals("scheduled") ? times : List.of()));
            }
            var labs = new ArrayList<Section>();
            for (int s = 0, n = random.nextInt(3) == 0 ? 1 + random.nextInt(3) : 0; s < n; s++) {
                int start = 480 + 30 * random.nextInt(18);
                labs.add(build(random, numbers, "scheduled", List.of(new Meeting(1 + random.nextInt(5), start,
                        start + 110, random.nextBoolean() ? "Park" : random.nextBoolean() ? "Main" : null, null))));
            }
            var options = new ArrayList<List<String>>();
            for (var lecture : lectures) {
                if (labs.isEmpty()) options.add(List.of(lecture.classNumber()));
                for (var lab : labs) {
                    if (random.nextInt(4) > 0) options.add(List.of(lecture.classNumber(), lab.classNumber()));
                }
            }
            var sections = new ArrayList<>(lectures);
            sections.addAll(labs);
            if (options.isEmpty()) options.add(List.of(lectures.getFirst().classNumber(), labs.getFirst().classNumber()));
            courses.add(new Course("V " + c, "", BigDecimal.ONE, "", "", "", sections, options, List.of()));
        }
        var all = courses.stream().flatMap(c -> c.sections().stream()).map(Section::classNumber).sorted().toList();
        String profile = switch (seed % 4) {
            case 0 -> "all";
            case 1 -> "planner";
            case 2 -> "ties";
            default -> "random";
        };
        boolean ties = profile.equals("ties");
        boolean free = profile.equals("random");
        var prefs = new Preferences(free ? 10 * random.nextInt(3) : ties ? 0 : 20,
                ties ? 0 : free ? 480 + 60 * random.nextInt(3) : 540, ties ? 1440 : 1020,
                random.nextBoolean(), !ties && (!free || random.nextBoolean()),
                !ties && !profile.equals("planner") && (!free || random.nextBoolean()),
                !ties && (!free || random.nextBoolean()), !ties && (!free || random.nextBoolean()),
                random.nextBoolean() ? Set.copyOf(List.of("i" + random.nextInt(6), "i" + random.nextInt(6))) : Set.of(),
                random.nextInt(4) == 0 ? Set.of(all.get(random.nextInt(all.size()))) : Set.of(),
                random.nextInt(3) == 0 ? Set.of(all.get(random.nextInt(all.size())), "99999999") : Set.of(),
                random.nextInt(3) == 0 ? List.of(new Preferences.Block(1 + random.nextInt(5), 600, 690)) : List.of());
        int[] limits = {1, 5, 20};
        return new Case("varied", seed, profile, courses, prefs, limits[seed / 4 % 3]);
    }

    /** Sections share standard MWF and TR times, and a third of courses link lectures with labs. */
    private static Case scaled(int count, int width, String profile, int seed) {
        var random = random(count, width, seed);
        var numbers = new HashSet<String>();
        var courses = new ArrayList<Course>();
        for (int c = 1; c <= count; c++) {
            String home = random.nextInt(4) == 0 ? "Park" : "Main";
            var patterns = new ArrayList<List<Meeting>>();
            for (int p = 0, n = 4 + random.nextInt(6); p < n; p++) patterns.add(pattern(random, home));
            boolean labs = random.nextInt(3) == 0;
            int lectures = labs ? Math.max(1, width / 5) : width;
            var sections = new ArrayList<Section>();
            for (int s = 0; s < lectures; s++) {
                boolean online = !labs && random.nextInt(10) == 0;
                sections.add(build(random, numbers, online ? "async" : "scheduled",
                        online ? List.of() : patterns.get(random.nextInt(patterns.size()))));
            }
            var options = new ArrayList<List<String>>();
            for (int s = 0; labs && s < width / lectures; s++) {
                int start = 480 + 120 * random.nextInt(5);
                var lab = build(random, numbers, "scheduled",
                        List.of(new Meeting(1 + random.nextInt(5), start, start + 110, home, null)));
                sections.add(lab);
                for (int l = 0; l < lectures; l++) options.add(List.of(sections.get(l).classNumber(), lab.classNumber()));
            }
            if (!labs) sections.forEach(x -> options.add(List.of(x.classNumber())));
            courses.add(new Course("S " + c, "", BigDecimal.ONE, "", "", "", sections, options, List.of()));
        }
        boolean ties = profile.equals("ties"), gaps = profile.equals("gaps");
        var prefs = new Preferences(ties || gaps ? 0 : 20, ties || gaps ? 0 : 540, ties || gaps ? 1440 : 1020,
                !ties && !gaps, !ties, profile.equals("all") || profile.equals("favorites"), !ties && !gaps,
                !ties && !gaps, profile.equals("favorites") ? Set.of("i1", "i3") : Set.of(), Set.of(), Set.of(), List.of());
        return new Case(count + "x" + width, seed, profile, courses, prefs, 5);
    }

    /**
     * Each meeting is at one of three campuses or unknown, and days often run past eight hours,
     * so the campus-change and long-day bounds decide which branches survive a single-plan limit.
     */
    private static Case campuses(int seed) {
        String[] places = {"Main", "Park", "Frisco", null};
        var random = random(7300, seed);
        var numbers = new HashSet<String>();
        var courses = new ArrayList<Course>();
        for (int c = 1, count = 3 + random.nextInt(3); c <= count; c++) {
            var sections = new ArrayList<Section>();
            for (int s = 0, n = 3 + random.nextInt(4); s < n; s++) {
                var meetings = new ArrayList<Meeting>();
                for (int day = 1, first = 1 + random.nextInt(3); day <= 3; day++) {
                    if (day != first && random.nextInt(3) == 0) continue;
                    int start = 420 + 15 * random.nextInt(56);
                    meetings.add(new Meeting(day, start, start + 50 + 15 * random.nextInt(6),
                            places[random.nextInt(places.length)], null));
                }
                sections.add(build(random, numbers, "scheduled", meetings));
            }
            courses.add(new Course("M " + c, "", BigDecimal.ONE, "", "", "", sections,
                    sections.stream().map(x -> List.of(x.classNumber())).toList(), List.of()));
        }
        var prefs = new Preferences(10 * random.nextInt(2), 0, 1440, false, false,
                random.nextBoolean(), true, true, Set.of(), Set.of(), Set.of(), List.of());
        return new Case("campuses", seed, "campuses", courses, prefs, 1);
    }

    /** Spreads nearby seeds apart, since Random's first draws barely differ for consecutive seeds. */
    private static Random random(long... parts) {
        long seed = 0;
        for (long part : parts) seed = (seed + part) * 0x9E3779B97F4A7C15L;
        return new Random(seed);
    }

    private static List<Meeting> pattern(Random random, String campus) {
        if (random.nextBoolean()) {
            int start = MWF[random.nextInt(MWF.length)];
            return List.of(new Meeting(1, start, start + 50, campus, null), new Meeting(3, start, start + 50, campus, null),
                    new Meeting(5, start, start + 50, campus, null));
        }
        int start = TR[random.nextInt(TR.length)];
        return List.of(new Meeting(2, start, start + 80, campus, null), new Meeting(4, start, start + 80, campus, null));
    }

    private static Section build(Random random, Set<String> numbers, String timing, List<Meeting> meetings) {
        String number;
        do {
            number = String.valueOf(1 + random.nextInt(random.nextBoolean() ? 99 : 20000));
        } while (!numbers.add(number));
        return new Section(number, number, "Lecture", "In person", random.nextInt(7) == 0 ? "Closed" : "Open",
                5, 10, timing, List.of(new Instructor("i" + random.nextInt(6), "Sample")), meetings);
    }

    private static List<Case> cases() {
        var cases = new ArrayList<Case>();
        for (int seed = 0; seed < 120; seed++) cases.add(seeded(seed));
        for (int seed = 0; seed < 120; seed++) cases.add(varied(seed));
        for (int seed = 0; seed < 200; seed++) cases.add(campuses(seed));
        for (int seed = 0; seed < 12; seed++) cases.add(scaled(5, 20, PROFILES[seed % 4], seed));
        for (int seed = 0; seed < 12; seed++) cases.add(scaled(6, 15, PROFILES[seed % 4], seed));
        return cases;
    }

    @Test
    void rankedResultsAgreeWithEnumeration() throws IOException {
        String path = System.getProperty("planner.report");
        var lines = new ArrayList<String>();
        lines.add("tier,seed,profile,limit,courses,options,baseline_nodes,optimized_nodes,pruned,"
                + "truncated,ranked_plans,baseline_ns,optimized_ns");
        int infeasible = 0, favorites = 0, linked = 0, changes = 0, longDays = 0;
        for (var c : cases()) {
            String label = c.tier() + " " + c.seed();
            var full = Scheduler.baseline(c.courses(), c.prefs(), c.limit(), Long.MAX_VALUE);
            var top = Scheduler.solve(c.courses(), c.prefs(), c.limit());
            assertThat(full.truncated()).as(label).isFalse();
            assertThat(top.truncated()).as(label).isFalse();
            assertThat(top.plans()).as(label).isEqualTo(full.plans());
            assertThat(top.reasons()).as(label).isEqualTo(full.reasons());
            if (top.plans().isEmpty()) infeasible++;
            for (var plan : top.plans()) {
                if (plan.breakdown().instructors() > 0) favorites++;
                if (plan.classes().values().stream().anyMatch(n -> n.size() > 1)) linked++;
                if (plan.breakdown().transfers() > 0) changes++;
                if (plan.breakdown().longDays() > 0) longDays++;
            }
            if (path != null) {
                long[] times = measure(c, c.tier().matches("\\d+x\\d+") ? 3 : 7, true);
                lines.add(String.join(",", c.tier(), String.valueOf(c.seed()), c.profile(),
                        String.valueOf(c.limit()), String.valueOf(c.courses().size()),
                        String.valueOf(c.courses().stream().mapToInt(x -> x.options().size()).sum()),
                        String.valueOf(full.explored()), String.valueOf(top.explored()), String.valueOf(top.pruned()),
                        String.valueOf(top.truncated()), String.valueOf(top.plans().size()),
                        String.valueOf(times[0]), String.valueOf(times[1])));
            }
        }
        assertThat(List.of(infeasible, favorites, linked, changes, longDays)).allMatch(n -> n > 0);
        if (path != null) Files.write(Path.of(path),lines);
    }

    /**
     * Optimized search only, toward the 10-course and 480-option request limits. Truncated searches
     * are rerun without a budget, except the gaps-only block, which no bound prunes and which
     * measures how long exhausting the budget takes.
     */
    @Test
    void scalesTowardRequestLimits() throws IOException {
        String path = System.getProperty("planner.report");
        assumeTrue(path != null, "benchmark runs only when a report path is set");
        var cases = new ArrayList<Case>();
        for (int count : new int[]{3, 4, 6, 8, 10}) {
            for (int width : new int[]{5, 10, 20, 40}) {
                for (String profile : PROFILES) {
                    for (int seed = 0; seed < 5; seed++) cases.add(scaled(count, width, profile, seed));
                }
            }
        }
        for (int seed = 0; seed < 5; seed++) cases.add(scaled(10, 48, "gaps", seed));
        var lines = new ArrayList<String>();
        lines.add("courses,width,profile,seed,options,nodes,pruned,truncated,penalty,exact_nodes,exact_penalty,optimized_ns");
        for (var c : cases) {
            var top = Scheduler.solve(c.courses(), c.prefs(), c.limit());
            boolean rerun = top.truncated() && !c.profile().equals("gaps");
            var exact = rerun ? Scheduler.solve(c.courses(), c.prefs(), c.limit(), Long.MAX_VALUE) : top;
            assertThat(exact.plans().isEmpty()).isEqualTo(top.plans().isEmpty());
            lines.add(String.join(",", c.tier().replace('x', ','), c.profile(), String.valueOf(c.seed()),
                    String.valueOf(c.courses().stream().mapToInt(x -> x.options().size()).sum()),
                    String.valueOf(top.explored()), String.valueOf(top.pruned()), String.valueOf(top.truncated()),
                    penalty(top), exact.truncated() ? "" : String.valueOf(exact.explored()),
                    exact.truncated() ? "" : penalty(exact), String.valueOf(measure(c, 5, false)[1])));
        }
        Files.write(Path.of(path).resolveSibling("scheduler-scaling.csv"), lines);
    }

    private static String penalty(Scheduler.Result result) {
        return result.plans().isEmpty() ? "" : String.valueOf(result.plans().getFirst().penalty());
    }

    /** Median nanoseconds of timed runs after two warmups, alternating which solver runs first. */
    private long[] measure(Case c, int runs, boolean baseline) {
        long[][] nanos = new long[2][runs];
        for (int i = -2; i < runs; i++) {
            for (int j = 0; j < 2; j++) {
                int index = (i + j) & 1;
                if (index == 0 && !baseline) continue;
                long start = System.nanoTime();
                var result = index == 0 ? Scheduler.baseline(c.courses(), c.prefs(), c.limit(), Long.MAX_VALUE)
                        : Scheduler.solve(c.courses(), c.prefs(), c.limit());
                long elapsed = System.nanoTime() - start;
                if (baseline) assertThat(result.truncated()).isFalse();
                if (i >= 0) nanos[index][i] = elapsed;
            }
        }
        Arrays.sort(nanos[0]);
        Arrays.sort(nanos[1]);
        return new long[]{nanos[0][runs / 2],nanos[1][runs / 2]};
    }
}
