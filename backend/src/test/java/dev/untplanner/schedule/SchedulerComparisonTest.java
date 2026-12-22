package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Instructor;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;

import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class SchedulerComparisonTest {
    record Case(String tier, int seed, String profile, List<Course> courses, Preferences prefs, int limit) {}

    private static final int[] MWF = {480, 540, 600, 660, 720, 780, 840, 900};
    private static final int[] TR = {480, 570, 660, 750, 840, 930};
    private static final String[] PROFILES = {"planner", "all", "favorites", "ties"};
    private static final String[] PLACES = {"Main", "Park", "Frisco", null};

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

    /**
     * Long and short meetings on two days, so that a course often fills a gap between others, with
     * gaps as the only or the largest penalty.
     */
    private static Case gaps(int seed) {
        var random = random(8800, seed);
        var numbers = new HashSet<String>();
        var courses = new ArrayList<Course>();
        for (int c = 1, count = 3 + random.nextInt(4); c <= count; c++) {
            var sections = new ArrayList<Section>();
            for (int s = 0, n = 2 + random.nextInt(4); s < n; s++) {
                var meetings = new ArrayList<Meeting>();
                for (int day = 1, only = random.nextInt(4); day <= 2; day++) {
                    if (day == only) continue;
                    int start = 480 + 10 * random.nextInt(60);
                    meetings.add(new Meeting(day, start, start + 20 + 10 * random.nextInt(16), "Main", null));
                }
                sections.add(build(random, numbers, "scheduled", meetings));
            }
            courses.add(new Course("G " + c, "", BigDecimal.ONE, "", "", "", sections,
                    sections.stream().map(x -> List.of(x.classNumber())).toList(), List.of()));
        }
        boolean only = seed % 2 == 0;
        var prefs = new Preferences(0, only ? 0 : 540, 1440, false, true, !only && random.nextBoolean(), false,
                !only, Set.of(), Set.of(), Set.of(), List.of());
        return new Case("gaps", seed, "gaps", courses, prefs, 1 + seed % 3);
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
        for (int seed = 0; seed < 200; seed++) cases.add(gaps(seed));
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
            var full = Scheduler.baseline(c.courses(), c.prefs(), c.limit(), Scheduler.Limits.NONE);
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

    record Dated(int seed, List<Course> courses, LocalDate starts, LocalDate ends, Preferences prefs, int limit) {}

    /**
     * Whole-term sections beside eight-week halves, overlapping and disjoint ranges, week-long
     * ranges, and short ranges whose intersection can miss a meeting's weekday. Some sections
     * change pattern at mid-term, and some repeat another section's times with the same or other
     * dates. Terms start on any weekday. Every third input takes its span from the dated meetings.
     */
    private static Dated partTerm(int seed) {
        var random = random(6100, seed);
        var starts = LocalDate.of(2027, 1, 11).plusDays(random.nextInt(7));
        int length = 105 + random.nextInt(14), half = length / 2;
        int[][] ranges = {null, {0, half - 1}, {half, length - 1}, {21, 76}, {35, 41}, {0, 4}, {2, 8},
                {half - 3, half + 3}, {14, length - 15}};
        var numbers = new HashSet<String>();
        var courses = new ArrayList<Course>();
        for (int c = 1, count = 2 + random.nextInt(4); c <= count; c++) {
            var sections = new ArrayList<Section>();
            for (int s = 0, n = 2 + random.nextInt(5); s < n; s++) {
                List<Meeting> meetings;
                if (s > 0 && random.nextInt(3) == 0) {
                    var other = sections.get(random.nextInt(s)).meetings();
                    int[] range = ranges[random.nextInt(ranges.length)];
                    meetings = random.nextBoolean() ? other : dated(other, starts, range);
                } else if (random.nextInt(4) == 0) {
                    meetings = new ArrayList<>(dated(times(random), starts, ranges[1]));
                    meetings.addAll(dated(times(random), starts, ranges[2]));
                } else {
                    meetings = dated(times(random), starts, ranges[random.nextInt(ranges.length)]);
                }
                sections.add(build(random, numbers, "scheduled", meetings));
            }
            courses.add(new Course("P " + c, "", BigDecimal.ONE, "", "", "", sections,
                    sections.stream().map(x -> List.of(x.classNumber())).toList(), List.of()));
        }
        boolean free = seed % 4 == 3;
        var prefs = switch (seed % 4) {
            case 0 -> new Preferences(20, 540, 1020, false, true, true, true, true, Set.of("i1", "i3"),
                    Set.of(), Set.of(), List.of());
            case 1 -> new Preferences(20, 540, 1020, true, true, false, true, true, Set.of(), Set.of(), Set.of(),
                    List.of());
            case 2 -> new Preferences(10 * random.nextInt(2), 0, 1440, false, false, random.nextBoolean(), true,
                    true, Set.of(), Set.of(), Set.of(), List.of());
            default -> new Preferences(10 * random.nextInt(3), 480 + 60 * random.nextInt(3), 1020,
                    random.nextBoolean(), random.nextBoolean(), random.nextBoolean(), random.nextBoolean(),
                    random.nextBoolean(), random.nextBoolean() ? Set.of("i" + random.nextInt(6)) : Set.of(),
                    Set.of(), Set.of(), random.nextInt(3) == 0
                            ? List.of(new Preferences.Block(1 + random.nextInt(5), 600, 690)) : List.of());
        };
        int[] limits = {1, 5, 20};
        boolean derived = seed % 3 == 2;
        return new Dated(seed, courses, derived ? null : starts, derived ? null : starts.plusDays(length - 1),
                prefs, limits[free ? random.nextInt(3) : seed / 4 % 3]);
    }

    /** Standard MWF or TR times at one campus, or one to three meetings at any campus and time. */
    private static List<Meeting> times(Random random) {
        if (random.nextBoolean()) return pattern(random, PLACES[random.nextInt(2)]);
        var meetings = new ArrayList<Meeting>();
        for (int day = 1, first = 1 + random.nextInt(3); day <= 3; day++) {
            if (day != first && random.nextInt(3) == 0) continue;
            int start = 420 + 15 * random.nextInt(56);
            meetings.add(new Meeting(day, start, start + 50 + 15 * random.nextInt(6),
                    PLACES[random.nextInt(PLACES.length)], null));
        }
        return meetings;
    }

    /** Offsets are inclusive days from the term's first day, and a null range spans the term. */
    private static List<Meeting> dated(List<Meeting> meetings, LocalDate starts, int[] range) {
        return meetings.stream().map(m -> range == null ? new Meeting(m.day(), m.start(), m.end(), m.campus(), null)
                : new Meeting(m.day(), m.start(), m.end(), m.campus(), null, starts.plusDays(range[0]),
                        starts.plusDays(range[1]))).toList();
    }

    private static List<Course> undated(List<Course> courses) {
        return courses.stream().map(c -> new Course(c.code(), c.title(), c.credits(), c.description(),
                c.prerequisites(), c.corequisites(), c.sections().stream().map(s -> new Section(s.classNumber(),
                        s.number(), s.component(), s.mode(), s.status(), s.seats(), s.capacity(), s.timing(),
                        s.instructors(), dated(s.meetings(), null, null))).toList(), c.options(), c.matches()))
                .toList();
    }

    @Test
    void partTermResultsAgreeWithEnumeration() {
        int infeasible = 0, segmented = 0, changed = 0, shared = 0, fractional = 0, days = 0, changes = 0, longDays = 0;
        for (int seed = 0; seed < 300; seed++) {
            var c = partTerm(seed);
            String label = "part-term " + seed;
            var full = Scheduler.baseline(c.courses(), c.starts(), c.ends(), c.prefs(), c.limit(), Scheduler.Limits.NONE);
            var top = Scheduler.solve(c.courses(), c.starts(), c.ends(), c.prefs(), c.limit(), Scheduler.Limits.UNTIMED);
            assertThat(full.truncated()).as(label).isFalse();
            assertThat(top.truncated()).as(label).isFalse();
            assertThat(top.plans()).as(label).isEqualTo(full.plans());
            assertThat(top.reasons()).as(label).isEqualTo(full.reasons());
            var sections = c.courses().stream().flatMap(x -> x.sections().stream())
                    .collect(Collectors.toMap(Section::classNumber, x -> x));
            var segments = Segments.of(c.starts(), c.ends(),
                    sections.values().stream().flatMap(x -> x.meetings().stream()).toList());
            if (segments.count() > 1) segmented++;
            if (top.plans().isEmpty()) infeasible++;
            var weekly = Scheduler.solve(undated(c.courses()), c.prefs(), c.limit()).plans();
            if (!weekly.stream().map(Scheduler.Plan::classes).toList()
                    .equals(top.plans().stream().map(Scheduler.Plan::classes).toList())) changed++;
            for (var plan : top.plans()) {
                var meetings = plan.classes().values().stream().flatMap(List::stream)
                        .flatMap(n -> sections.get(n).meetings().stream()).toList();
                for (int i = 0; i < meetings.size(); i++) {
                    for (int j = 0; j < i; j++) {
                        var a = meetings.get(i);
                        var b = meetings.get(j);
                        if (a.day() == b.day() && a.start() < b.end() && b.start() < a.end()) shared++;
                    }
                }
                if (plan.weighted() % segments.scale() != 0) fractional++;
                if (plan.breakdown().days() > 0) days++;
                if (plan.breakdown().transfers() > 0) changes++;
                if (plan.breakdown().longDays() > 0) longDays++;
            }
        }
        assertThat(List.of(infeasible, segmented, changed, shared, fractional, days, changes, longDays))
                .allMatch(n -> n > 0);
    }

    /** Each course is optional with probability one third, every course in every ninth input, and at least one. */
    private static Set<String> optional(List<Course> courses, int seed) {
        var random = random(5300, seed);
        var codes = new TreeSet<String>();
        for (var c : courses) {
            if (seed % 9 == 0 || random.nextInt(3) == 0) codes.add(c.code());
        }
        if (codes.isEmpty()) codes.add(courses.get(random.nextInt(courses.size())).code());
        return codes;
    }

    /** The span a request without dates ranks over, so that every subset of its courses is weighted alike. */
    private static LocalDate[] span(Dated c) {
        if (c.starts() != null) return new LocalDate[]{c.starts(), c.ends()};
        LocalDate starts = null, ends = null;
        for (var m : c.courses().stream().flatMap(x -> x.sections().stream()).flatMap(x -> x.meetings().stream())
                .toList()) {
            if (m.starts() == null) continue;
            if (starts == null || m.starts().isBefore(starts)) starts = m.starts();
            if (ends == null || m.ends().isAfter(ends)) ends = m.ends();
        }
        if (starts == null) return new LocalDate[2];
        return new LocalDate[]{starts, ends.isBefore(starts.plusDays(6)) ? starts.plusDays(6) : ends};
    }

    /** The preferences with only the pins that these courses list. */
    private static Preferences pinning(Preferences p, List<Course> courses) {
        var pinned = new HashSet<>(p.pinned());
        pinned.retainAll(courses.stream().flatMap(x -> x.sections().stream()).map(Section::classNumber).toList());
        return new Preferences(p.travelMinutes(), p.earliest(), p.latest(), p.openOnly(), p.minimizeGaps(),
                p.fewerDays(), p.fewerTransfers(), p.shorterDays(), p.preferredInstructors(), pinned, p.excluded(),
                p.blocked());
    }

    private static String lists(Scheduler.Plan plan) {
        var all = new TreeMap<>(plan.classes());
        for (String code : plan.omitted()) all.put(code, List.of());
        return all.toString();
    }

    /**
     * Solves every subset of the optional courses as required courses, lists the rest as omitted
     * and keeps the plans that leave out the fewest, then the least penalized, then by class lists
     * with an omitted course's empty list last. Without a plan, the reasons are those for the
     * required courses alone, or for each course when every course is optional. The unavailable
     * courses are the optional ones that have no plan when solved alone, with that reason.
     */
    private static Scheduler.Result subsets(Dated c, Set<String> optional) {
        var span = span(c);
        var flexible = c.courses().stream().map(Course::code).filter(optional::contains).toList();
        var plans = new ArrayList<Scheduler.Plan>();
        var reasons = new ArrayList<String>();
        for (int mask = 0; mask < 1 << flexible.size(); mask++) {
            var left = new ArrayList<String>();
            for (int k = 0; k < flexible.size(); k++) {
                if ((mask >> k & 1) == 0) left.add(flexible.get(k));
            }
            var courses = c.courses().stream().filter(x -> !left.contains(x.code())).toList();
            if (courses.isEmpty()) continue;
            var result = Scheduler.baseline(courses, span[0], span[1], pinning(c.prefs(), courses), c.limit(),
                    Scheduler.Limits.NONE);
            assertThat(result.truncated()).isFalse();
            if (mask == 0) reasons.addAll(result.reasons());
            if (left.size() == flexible.size() - 1 && flexible.size() == c.courses().size()) {
                reasons.addAll(result.reasons());
            }
            var omitted = left.stream().sorted().toList();
            for (var plan : result.plans()) {
                plans.add(new Scheduler.Plan(plan.classes(), plan.penalty(), plan.breakdown(), plan.days(),
                        plan.gapMinutes(), plan.transfers(), plan.longestDay(), plan.outsideMinutes(), omitted,
                        plan.weighted()));
            }
        }
        plans.sort(Comparator.<Scheduler.Plan>comparingInt(p -> p.omitted().size())
                .thenComparingLong(Scheduler.Plan::weighted).thenComparing(SchedulerComparisonTest::lists));
        var best = plans.stream().limit(c.limit()).toList();
        var unavailable = new TreeMap<String,String>();
        for (var code : flexible) {
            var course = c.courses().stream().filter(x -> x.code().equals(code)).toList();
            var alone = Scheduler.baseline(course, span[0], span[1], pinning(c.prefs(), course), 1,
                    Scheduler.Limits.NONE);
            if (alone.plans().isEmpty()) unavailable.put(code, alone.reasons().getFirst());
        }
        return new Scheduler.Result(best, best.isEmpty() ? reasons : List.of(), unavailable, 0, 0, 0, false, false);
    }

    /**
     * Optional courses on the seeded, varied, campus and part-term inputs above. The optimized
     * search must return exactly the enumerated plans and reasons, and both must equal the best
     * plans of every subset of the optional courses solved as required.
     */
    @Test
    void optionalResultsAgreeWithEnumeration() {
        var inputs = new ArrayList<Dated>();
        for (int seed = 0; seed < 120; seed++) {
            for (var c : List.of(seeded(seed), varied(seed))) {
                inputs.add(new Dated(inputs.size(), c.courses(), null, null, c.prefs(), c.limit()));
            }
        }
        for (int seed = 0; seed < 200; seed++) {
            var c = campuses(seed);
            inputs.add(new Dated(inputs.size(), c.courses(), null, null, c.prefs(), c.limit()));
        }
        for (int seed = 0; seed < 200; seed++) {
            var c = gaps(seed);
            inputs.add(new Dated(inputs.size(), c.courses(), null, null, c.prefs(), c.limit()));
        }
        int partTerm = inputs.size();
        for (int seed = 0; seed < 300; seed++) {
            var c = partTerm(seed);
            inputs.add(new Dated(inputs.size(), c.courses(), c.starts(), c.ends(), c.prefs(), c.limit()));
        }
        int omitting = 0, ranked = 0, ties = 0, infeasible = 0, ineligible = 0, all = 0, dated = 0;
        for (var c : inputs) {
            var optional = optional(c.courses(), c.seed());
            String label = "optional " + c.seed() + " " + optional;
            var full = Scheduler.baseline(c.courses(), optional, c.starts(), c.ends(), c.prefs(), c.limit(),
                    Scheduler.Limits.NONE);
            var top = Scheduler.solve(c.courses(), optional, c.starts(), c.ends(), c.prefs(), c.limit(),
                    Scheduler.Limits.UNTIMED);
            assertThat(full.truncated()).as(label).isFalse();
            assertThat(top.truncated()).as(label).isFalse();
            assertThat(top.plans()).as(label).isEqualTo(full.plans());
            assertThat(top.reasons()).as(label).isEqualTo(full.reasons());
            assertThat(top.unavailable()).as(label).isEqualTo(full.unavailable());
            var expected = subsets(c, optional);
            assertThat(top.plans()).as(label).isEqualTo(expected.plans());
            assertThat(top.reasons()).as(label).isEqualTo(expected.reasons());
            assertThat(top.unavailable()).as(label).isEqualTo(expected.unavailable());

            var plans = top.plans();
            if (plans.isEmpty()) {
                infeasible++;
            } else if (optional.size() == c.courses().size()) {
                all++;
            }
            for (var code : optional) {
                var course = c.courses().stream().filter(x -> x.code().equals(code)).toList();
                var alone = Scheduler.baseline(course, pinning(c.prefs(), course), 1, Scheduler.Limits.NONE);
                if (!plans.isEmpty() && alone.plans().isEmpty()) ineligible++;
            }
            boolean segmented = Segments.of(c.starts(), c.ends(), c.courses().stream()
                    .flatMap(x -> x.sections().stream()).flatMap(x -> x.meetings().stream()).toList()).count() > 1;
            for (int i = 0; i < plans.size(); i++) {
                var plan = plans.get(i);
                if (!plan.omitted().isEmpty()) {
                    omitting++;
                    if (segmented && c.seed() >= partTerm) dated++;
                }
                for (int j = i + 1; j < plans.size(); j++) {
                    var later = plans.get(j);
                    if (later.omitted().size() > plan.omitted().size() && later.weighted() < plan.weighted()) ranked++;
                    if (later.omitted().size() == plan.omitted().size() && later.weighted() == plan.weighted()
                            && !later.omitted().equals(plan.omitted())) {
                        ties++;
                    }
                }
            }
        }
        assertThat(List.of(omitting, ranked, ties, infeasible, ineligible, all, dated))
                .allMatch(n -> n > 0);
    }

    /**
     * Optimized search only, toward the 10-course and 480-option request limits. Truncated searches
     * are rerun without a budget. The last five inputs have only the gap penalty.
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
            var exact = top.truncated() ? Scheduler.solve(c.courses(), c.prefs(), c.limit(), Scheduler.Limits.NONE) : top;
            assertThat(exact.plans().isEmpty()).isEqualTo(top.plans().isEmpty());
            lines.add(String.join(",", c.tier().replace('x', ','), c.profile(), String.valueOf(c.seed()),
                    String.valueOf(c.courses().stream().mapToInt(x -> x.options().size()).sum()),
                    String.valueOf(top.explored()), String.valueOf(top.pruned()), String.valueOf(top.truncated()),
                    penalty(top), exact.truncated() ? "" : String.valueOf(exact.explored()),
                    exact.truncated() ? "" : penalty(exact), String.valueOf(measure(c, 5, false)[1])));
        }
        Files.write(Path.of(path).resolveSibling("scheduler-scaling.csv"), lines);
    }

    record Snapshot(LocalDate starts, LocalDate ends, List<Course> courses) {}

    /**
     * Optimized search only, on sets of the 40 most-taken courses that UNT offers in Spring 2027,
     * with the preferences and the limit of the planner. Times are medians of five runs, after one
     * run of every set. A new reading of the catalog changes the rows.
     */
    @Test
    void schedulesPopularCoursesOfARealTerm() throws IOException {
        String path = System.getProperty("planner.report");
        assumeTrue(path != null, "benchmark runs only when a report path is set");
        var term = JsonMapper.builder().propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE).build()
                .readValue(Path.of("../ingestion/catalogs/spring-2027.json").toFile(), Snapshot.class);
        var offered = term.courses().stream().collect(Collectors.toMap(Course::code, c -> c));
        var popular = Files.readAllLines(Path.of("../scripts/collect-catalog-courses.txt")).stream()
                .filter(offered::containsKey).limit(40).map(offered::get).toList();
        var prefs = new Preferences(20, 540, 1020, true, true, false, true, true, Set.of(), Set.of(), Set.of(), List.of());
        var sets = new ArrayList<List<Course>>();
        for (int count = 4; count <= 7; count++) {
            for (int seed = 0; seed < 250; seed++) {
                var courses = new ArrayList<>(popular);
                Collections.shuffle(courses, random(count, seed));
                sets.add(List.copyOf(courses.subList(0, count)));
            }
        }
        for (var courses : sets) {
            Scheduler.solve(courses, term.starts(), term.ends(), prefs, 5, Scheduler.Limits.UNTIMED);
        }
        var lines = new ArrayList<String>();
        lines.add("courses,codes,options,nodes,pruned,truncated,ranked_plans,optimized_ns");
        for (var courses : sets) {
            long[] nanos = new long[5];
            Scheduler.Result result = null;
            for (int i = 0; i < nanos.length; i++) {
                long start = System.nanoTime();
                result = Scheduler.solve(courses, term.starts(), term.ends(), prefs, 5, Scheduler.Limits.UNTIMED);
                nanos[i] = System.nanoTime() - start;
            }
            Arrays.sort(nanos);
            lines.add(String.join(",", String.valueOf(courses.size()),
                    courses.stream().map(Course::code).collect(Collectors.joining(" + ")),
                    String.valueOf(courses.stream().mapToInt(c -> c.options().size()).sum()),
                    String.valueOf(result.explored()), String.valueOf(result.pruned()),
                    String.valueOf(result.truncated()), String.valueOf(result.plans().size()),
                    String.valueOf(nanos[2])));
        }
        Files.write(Path.of(path).resolveSibling("scheduler-popular.csv"), lines);
    }

    /**
     * Crafted previews at the request limits that take the most work, under the node budget alone,
     * under both budgets, and with the default one-second time limit as well. Untimed rows are
     * single runs, and timed rows are medians of three after two warmups.
     */
    @Test
    void stopsCraftedSearches() throws IOException {
        String path = System.getProperty("planner.report");
        assumeTrue(path != null, "benchmark runs only when a report path is set");
        var limits = new LinkedHashMap<String,Scheduler.Limits>();
        limits.put("nodes", new Scheduler.Limits(Scheduler.MAX_NODES, Long.MAX_VALUE, Long.MAX_VALUE));
        limits.put("nodes and plans", Scheduler.Limits.UNTIMED);
        limits.put("1 s", Scheduler.Limits.timed(1_000_000_000L));
        var lines = new ArrayList<String>();
        lines.add("options,meetings_per_option,periods,limits,nodes,completed,truncated,runs,median_ms");
        var bundled = SearchLimitsTest.bundled();
        for (var preview : List.of(SearchLimitsTest.crafted(48, 5, false), SearchLimitsTest.crafted(48, 5, true),
                SearchLimitsTest.crafted(20, 12, true), bundled)) {
            var courses = preview.courses();
            var meetings = courses.stream().flatMap(c -> c.sections().stream()).flatMap(x -> x.meetings().stream())
                    .toList();
            int options = courses.stream().mapToInt(c -> c.options().size()).sum();
            for (int i = 0; i < 2; i++) {
                Scheduler.solve(courses, preview.preferences(), preview.limit(), limits.get("1 s"));
            }
            for (var entry : limits.entrySet()) {
                boolean timed = entry.getKey().equals("1 s");
                int runs = timed ? 3 : 1;
                long[] nanos = new long[runs];
                Scheduler.Result result = null;
                for (int i = 0; i < runs; i++) {
                    long start = System.nanoTime();
                    result = Scheduler.solve(courses, preview.preferences(), preview.limit(), entry.getValue());
                    nanos[i] = System.nanoTime() - start;
                }
                // The bundled preview has few enough plans to finish within both budgets.
                assertThat(result.truncated()).isEqualTo(timed || preview != bundled);
                Arrays.sort(nanos);
                lines.add(String.join(",", String.valueOf(options), String.valueOf(meetings.size() / options),
                        String.valueOf(Segments.of(null, null, meetings).count()), entry.getKey(),
                        String.valueOf(result.explored()), String.valueOf(result.completed()),
                        String.valueOf(result.truncated()), String.valueOf(runs),
                        String.format(Locale.ROOT, "%.1f", nanos[runs / 2] / 1e6)));
            }
        }
        Files.write(Path.of(path).resolveSibling("scheduler-limits.csv"), lines);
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
                var result = index == 0 ? Scheduler.baseline(c.courses(), c.prefs(), c.limit(), Scheduler.Limits.NONE)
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
