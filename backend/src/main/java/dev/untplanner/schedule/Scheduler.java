package dev.untplanner.schedule;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;

import java.time.LocalDate;
import java.util.*;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Predicate;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;

import static dev.untplanner.schedule.Ranking.*;

public final class Scheduler {
    public record Penalties(int outsideHours, int instructors, int gaps, int days,
                            int transfers, int longDays) {}

    /**
     * Penalties and measures are weekly averages over the date span, rounded for display, and the
     * longest day is the longest in any date segment. {@code weighted} is the exact sum over
     * segments and weekdays of each day's penalty times its weight in {@link Segments}.
     * {@code omitted} lists the optional courses the plan leaves out, in code order. It is null,
     * and left out of responses, when the request has no optional course.
     */
    public record Plan(Map<String,List<String>> classes, int penalty, Penalties breakdown,
                       int days, int gapMinutes, int transfers, int longestDay, int outsideMinutes,
                       @JsonInclude(JsonInclude.Include.NON_NULL) List<String> omitted,
                       @JsonIgnore long weighted) {}

    /**
     * {@code unavailable} maps each optional course without an eligible option, which every plan
     * leaves out, to the text naming what removed its options and how to get them back, in code
     * order. It is null, and left out of responses, when the request has no optional course.
     * {@code busy} is true, and only then in responses, when the shorter time limit of a busy
     * server stopped the search.
     */
    public record Result(List<Plan> plans, List<String> reasons,
                         @JsonInclude(JsonInclude.Include.NON_NULL) SortedMap<String,String> unavailable,
                         long explored, long completed, long pruned, boolean truncated,
                         @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean busy) {}

    /**
     * Members are interchangeable class-number bundles, sorted by their string form. An option
     * that {@code omits} its optional course has no class numbers, meetings or cost.
     */
    record Option(int id, String code, List<String> numbers, List<Meeting> meetings,
                  boolean missedInstructor, long lowerBound, int days, List<List<String>> members,
                  boolean omits) {}

    /**
     * Fewer omitted optional courses come first whatever the penalty, then the exact penalty, then
     * each course's class list in code order, where an omitted course's empty list follows any
     * other because digits sort before ']'.
     */
    private static final Comparator<Plan> ORDER = Comparator.comparingInt(Scheduler::omissions)
            .thenComparingLong(Plan::weighted).thenComparing(p -> lists(p).toString());
    private static final Comparator<Meeting> TIME = Comparator.comparingInt(Meeting::day)
            .thenComparingInt(Meeting::start).thenComparingInt(Meeting::end)
            .thenComparing(Meeting::campus, Comparator.nullsFirst(Comparator.naturalOrder()))
            .thenComparing(Meeting::starts, Comparator.nullsFirst(Comparator.naturalOrder()))
            .thenComparing(Meeting::ends, Comparator.nullsFirst(Comparator.naturalOrder()));
    static final long MAX_NODES = 1_000_000, MAX_PLANS = 200_000;
    /**
     * Work is counted in meetings handled once in one date segment: placed in the timeline, with
     * one more for each meeting already on that day, or scored. Pairs of meetings compared for a
     * conflict and options checked while explaining count one each. Each tried option counts as
     * {@code NODE_WORK} more. The clock is read whenever {@code CLOCK_WORK} has accumulated, so
     * the time between readings stays short however much work one option or plan takes.
     */
    static final long CLOCK_WORK = 1 << 16, NODE_WORK = 64;
    /** Of the options left after merging those at the same times. */
    private static final int MAX_OPTIONS = 480;
    private static final int EXPLAIN_NODES = 10_000;

    /**
     * A search stops after {@code nodes} attempted options or {@code plans} completed plans, or
     * once {@code nanos} have elapsed on {@code clock} since it started. Each completed plan is
     * scored, which costs far more than an attempted option, so plans have their own cap. The
     * time limit also covers finding the options' conflicts before the search and explaining an
     * empty result after it. A result that a {@code busy} time limit stops says so.
     */
    record Limits(long nodes, long plans, long nanos, LongSupplier clock, boolean busy) {
        /** The node and plan budgets without a time limit. */
        static final Limits UNTIMED = new Limits(MAX_NODES, MAX_PLANS, Long.MAX_VALUE);
        static final Limits NONE = new Limits(Long.MAX_VALUE, Long.MAX_VALUE, Long.MAX_VALUE);

        Limits(long nodes, long plans, long nanos, LongSupplier clock) {
            this(nodes, plans, nanos, clock, false);
        }

        Limits(long nodes, long plans, long nanos) {
            this(nodes, plans, nanos, System::nanoTime);
        }

        /** The node and plan budgets and a time limit. */
        static Limits timed(long nanos) {
            return new Limits(MAX_NODES, MAX_PLANS, nanos);
        }

        /** The node and plan budgets and the shorter time limit of a search run while the server is busy. */
        static Limits whileBusy(long nanos) {
            return new Limits(MAX_NODES, MAX_PLANS, nanos, System::nanoTime, true);
        }
    }

    private final Preferences prefs;
    private final Set<String> optional;
    private final int limit;
    private final Limits limits;
    private final long started;
    private final PriorityQueue<Plan> best = new PriorityQueue<>(ORDER.reversed());
    private List<List<Option>> domains = new ArrayList<>();
    private final List<Set<Rejection>> removed = new ArrayList<>();
    /** Per course, a sentence about its classes outside the term that a pin would use, or an empty string. */
    private final List<String> pinnable = new ArrayList<>();
    private final List<Option> chosen = new ArrayList<>();
    private final List<String> reasons = new ArrayList<>();
    /** Optional courses without an eligible option, in request order. */
    private final Map<String,String> unavailable = new LinkedHashMap<>();
    private List<List<Option>> eligible;
    private Segments segments;
    private BitSet[] conflicts;
    private long[] remainingCost;
    /** Per level, the most weighted minutes that the meetings of one option last. */
    private long[] fullest;
    /** Per level, how many courses from there on have no option but being left out. */
    private int[] remainingOmissions;
    private int omitted;
    private boolean omissible;
    private int[][] packed;
    private int[] byCode;
    private String[] labels, worstLabels;
    private List<List<Option>> byLabel;
    private Plan labelled;
    private Timeline timeline;
    private long explored, completed, pruned, work, clockAt;
    private boolean truncated, timedOut;

    private Scheduler(Preferences prefs, Set<String> optional, int limit, Limits limits) {
        this.prefs = prefs;
        this.optional = optional;
        this.limit = limit;
        this.limits = limits;
        started = limits.clock().getAsLong();
    }

    /**
     * Ranks over the span from the earliest dated meeting to the latest, at least seven days long,
     * or weekly if none is dated, within the node and plan budgets and without a time limit.
     */
    public static Result solve(List<Course> courses, Preferences prefs, int limit) {
        return solve(courses, null, null, prefs, limit);
    }

    /**
     * Ranks over the inclusive span from {@code starts} to {@code ends}, or as above if they are
     * null, within the node and plan budgets and without a time limit.
     */
    public static Result solve(List<Course> courses, LocalDate starts, LocalDate ends, Preferences prefs,
                               int limit) {
        return solve(courses, starts, ends, prefs, limit, Limits.UNTIMED);
    }

    static Result solve(List<Course> courses, Preferences prefs, int limit, Limits limits) {
        return solve(courses, null, null, prefs, limit, limits);
    }

    static Result solve(List<Course> courses, LocalDate starts, LocalDate ends, Preferences prefs, int limit,
                        Limits limits) {
        return solve(courses, Set.of(), starts, ends, prefs, limit, limits);
    }

    /** As above, where plans may leave out the courses whose codes are {@code optional}. */
    static Result solve(List<Course> courses, Set<String> optional, LocalDate starts, LocalDate ends,
                        Preferences prefs, int limit, Limits limits) {
        return run(courses, optional, starts, ends, prefs, limit, true, limits);
    }

    static Result baseline(List<Course> courses, Preferences prefs, int limit, Limits limits) {
        return baseline(courses, null, null, prefs, limit, limits);
    }

    static Result baseline(List<Course> courses, LocalDate starts, LocalDate ends, Preferences prefs, int limit,
                           Limits limits) {
        return baseline(courses, Set.of(), starts, ends, prefs, limit, limits);
    }

    static Result baseline(List<Course> courses, Set<String> optional, LocalDate starts, LocalDate ends,
                           Preferences prefs, int limit, Limits limits) {
        return run(courses, optional, starts, ends, prefs, limit, false, limits);
    }

    private static Result run(List<Course> courses, Set<String> optional, LocalDate starts, LocalDate ends,
                              Preferences prefs, int limit, boolean optimized, Limits limits) {
        var search = new Scheduler(prefs, Set.copyOf(optional), limit, limits);
        search.prepare(courses, starts, ends);
        if (search.reasons.isEmpty()) {
            if (optimized) {
                search.domains = merge(search.domains);
                search.checkSize();
                search.index();
                if (!search.truncated) search.visit(0, new BitSet(), 0);
            } else {
                search.enumerate(0);
            }
        }
        if (search.best.isEmpty() && search.reasons.isEmpty() && !search.truncated) {
            search.explain();
        }
        var unavailable = search.omissible ? Collections.unmodifiableSortedMap(new TreeMap<>(search.unavailable))
                : null;
        return new Result(search.best.stream().sorted(ORDER).toList(), List.copyOf(search.reasons), unavailable,
                search.explored, search.completed, search.pruned, search.truncated, limits.busy() && search.timedOut);
    }

    private void prepare(List<Course> courses, LocalDate starts, LocalDate ends) {
        var listed = courses.stream().flatMap(c -> c.sections().stream()).flatMap(s -> s.meetings().stream()).toList();
        // Meetings without dates run through the span, which one held before or after it does not touch.
        boolean beyond = starts != null && listed.stream().anyMatch(m -> m.starts() != null
                && (m.starts().isBefore(starts) || m.ends().isAfter(ends)));
        UnaryOperator<Meeting> dated = m -> !beyond || m.starts() != null ? m
                : new Meeting(m.day(), m.start(), m.end(), m.campus(), m.room(), starts, ends);
        segments = Segments.of(starts, ends, listed.stream().map(dated).toList());
        Predicate<Section> outside = s -> starts != null && s.starts() != null
                && (s.ends().isBefore(starts) || s.starts().isAfter(ends));
        int count = 0;
        Set<String> available = new HashSet<>();
        for (Course c : courses) {
            Map<String,Section> sections = c.sections().stream()
                    .collect(Collectors.toMap(Section::classNumber, Function.identity()));
            available.addAll(sections.keySet());
            Set<String> pins = new HashSet<>(prefs.pinned());
            pins.retainAll(sections.keySet());
            var bundles = new ArrayList<List<Section>>();
            var times = new ArrayList<List<Meeting>>();
            var rejected = EnumSet.noneOf(Rejection.class);
            // A session before the term is taken in addition to the term, so its classes are used only
            // when one is pinned or the course has no others.
            boolean within = pins.isEmpty() && c.options().stream()
                    .anyMatch(numbers -> numbers.stream().map(sections::get).noneMatch(outside));
            var unused = new LinkedHashSet<Section>();
            for (List<String> numbers : c.options()) {
                List<Section> bundle = numbers.stream().map(sections::get).toList();
                var meetings = bundle.stream().flatMap(s -> s.meetings().stream()).map(dated).toList();
                Rejection rejection = rejection(numbers, pins, bundle, meetings);
                if (within && bundle.stream().anyMatch(outside)) {
                    if (rejection == null) bundle.stream().filter(outside).forEach(unused::add);
                } else if (rejection == null) {
                    bundles.add(bundle);
                    times.add(meetings);
                } else {
                    rejected.add(rejection);
                }
            }
            // Only eligible options decide whether a preferred instructor is attainable.
            boolean hasFavorite = bundles.stream().flatMap(List::stream).anyMatch(this::preferred);
            var options = new ArrayList<Option>();
            for (int b = 0; b < bundles.size(); b++) {
                var bundle = bundles.get(b);
                var numbers = bundle.stream().map(Section::classNumber).toList();
                var meetings = times.get(b);
                boolean miss = hasFavorite && bundle.stream().noneMatch(this::preferred);
                long bound = miss ? INSTRUCTOR * segments.scale() : 0;
                int days = 0;
                for (var m : meetings) {
                    bound += OUTSIDE * Ranking.outside(m, prefs) * segments.activeWeight(m);
                    days |= 1 << m.day();
                }
                options.add(new Option(count++, c.code(), numbers, meetings, miss, bound, days, List.of(numbers),
                        false));
            }
            String pin = pinnable(c.code(), unused, starts);
            if (options.isEmpty()) {
                String reason = c.code() + " cannot be scheduled because " + (rejected.isEmpty()
                        ? "its linked sections are not all listed." : "of " + Rejection.explain(rejected));
                if (!pin.isEmpty()) reason += " " + pin;
                if (optional.contains(c.code())) {
                    unavailable.put(c.code(), reason);
                } else {
                    reasons.add(reason);
                }
            }
            domains.add(options);
            removed.add(rejected);
            pinnable.add(pin);
        }
        // Leaving out an optional course is one more option.
        for (int i = 0; i < courses.size(); i++) {
            String code = courses.get(i).code();
            if (!optional.contains(code)) continue;
            domains.get(i).add(new Option(count++, code, List.of(), List.of(), false, 0, 0, List.of(List.of()), true));
            omissible = true;
        }
        // A plan schedules at least one course, so none exists when every course is optional and ineligible.
        if (unavailable.size() == courses.size()) reasons.addAll(unavailable.values());
        eligible = List.copyOf(domains);
        var missing = new TreeSet<>(prefs.pinned());
        missing.removeAll(available);
        if (!missing.isEmpty()) {
            boolean one = missing.size() == 1;
            throw new IllegalArgumentException((one ? "Pinned section " : "Pinned sections ") + String.join(", ", missing)
                    + (one ? " is" : " are") + " not listed for these courses. Unpin to continue.");
        }
    }

    private String pinnable(String code, Set<Section> classes, LocalDate starts) {
        if (classes.isEmpty()) return "";
        long before = classes.stream().filter(s -> s.ends().isBefore(starts)).count();
        String when = before == 0 ? "after" : before == classes.size() ? "before" : "before and after";
        boolean one = classes.size() == 1, open = prefs.openOnly();
        return code + " has " + (one ? open ? "an open section " : "a section " : open ? "open sections " : "sections ")
                + when + " the term. Pin " + (one ? "it" : "one") + " to use it.";
    }

    private boolean preferred(Section section) {
        return section.instructors().stream().anyMatch(i -> prefs.preferredInstructors().contains(i.id()));
    }

    private Rejection rejection(List<String> numbers, Set<String> pins, List<Section> bundle,
                                List<Meeting> meetings) {
        if (!numbers.containsAll(pins)) return Rejection.PINNED;
        if (!Collections.disjoint(numbers, prefs.excluded())) return Rejection.EXCLUDED;
        if (bundle.stream().anyMatch(s -> s.timing().equals("unknown"))) return Rejection.UNCONFIRMED;
        if (prefs.openOnly() && bundle.stream().anyMatch(s -> !s.status().equals("Open"))) {
            return Rejection.CLOSED;
        }
        for (int i = 0; i < meetings.size(); i++) {
            Meeting m = meetings.get(i);
            for (var block : prefs.blocked()) {
                if (m.day() == block.day() && m.start() < block.end() && block.start() < m.end()) {
                    return Rejection.BLOCKED;
                }
            }
            for (int j = 0; j < i; j++) {
                if (conflict(m, meetings.get(j), prefs.travelMinutes())) {
                    return conflict(m, meetings.get(j), 0) ? Rejection.OVERLAP : Rejection.TRAVEL;
                }
            }
        }
        return null;
    }

    /** Meetings conflict when their times overlap, with any travel buffer, on a date both are held. */
    static boolean conflict(Meeting a, Meeting b, int travel) {
        if (a.day() != b.day()) return false;
        int buffer = a.campus() != null && b.campus() != null && !a.campus().equals(b.campus()) ? travel : 0;
        return a.start() < b.end() + buffer && b.start() < a.end() + buffer && Segments.shareDate(a, b);
    }

    private static boolean overlap(Option a, Option b, int travel) {
        if ((a.days & b.days) == 0) return false;
        for (Meeting x : a.meetings) {
            for (Meeting y : b.meetings) {
                if (conflict(x, y, travel)) return true;
            }
        }
        return false;
    }

    /**
     * Collapses each course's options with the same meeting times, dates and instructor match
     * into one branch, numbering the results from 0 in order.
     */
    private static List<List<Option>> merge(List<List<Option>> courses) {
        int count = 0;
        var all = new ArrayList<List<Option>>(courses.size());
        for (var options : courses) {
            var groups = new LinkedHashMap<List<Object>,List<Option>>();
            for (Option o : options) {
                var times = new ArrayList<Meeting>(o.meetings.size());
                for (Meeting m : o.meetings) {
                    times.add(new Meeting(m.day(), m.start(), m.end(), m.campus(), null, m.starts(), m.ends()));
                }
                times.sort(TIME);
                groups.computeIfAbsent(List.of(o.omits, o.missedInstructor, times), k -> new ArrayList<>(1)).add(o);
            }
            var merged = new ArrayList<Option>(groups.size());
            for (var group : groups.values()) {
                var members = group.size() == 1 ? group.getFirst().members : group.stream().map(Option::numbers)
                        .sorted(Comparator.comparing(List::toString)).toList();
                Option o = group.getFirst();
                merged.add(new Option(count++, o.code, members.getFirst(), o.meetings, o.missedInstructor,
                        o.lowerBound, o.days, members, o.omits));
            }
            all.add(merged);
        }
        return all;
    }

    /** Refuses more branches than the search is meant for. Leaving out an optional course is not counted. */
    private void checkSize() {
        if (domains.stream().flatMap(List::stream).filter(o -> !o.omits).count() > MAX_OPTIONS) {
            throw new IllegalArgumentException("These courses have too many combinations to compare. "
                    + "Pin a section of one course to narrow them down.");
        }
    }

    /** Sorts the merged options and finds their conflicts, unless the time limit passes first. */
    private void index() {
        int count = domains.stream().mapToInt(List::size).sum();
        domains.sort(Comparator.<List<Option>>comparingInt(List::size).thenComparing(d -> d.getFirst().code));
        conflicts = new BitSet[count];
        packed = new int[count][];
        labels = new String[count];
        remainingCost = new long[domains.size() + 1];
        fullest = new long[domains.size()];
        remainingOmissions = new int[domains.size() + 1];
        var campusIds = new HashMap<String,Integer>();
        int capacity = 0;
        for (var options : domains) options.forEach(o -> labels[o.id] = o.numbers.toString());
        var levels = new HashMap<String,Integer>();
        for (int i = 0; i < domains.size(); i++) levels.put(domains.get(i).getFirst().code, i);
        byCode = levels.keySet().stream().sorted().mapToInt(levels::get).toArray();
        worstLabels = new String[domains.size()];
        for (int i = domains.size() - 1; i >= 0; i--) {
            var options = domains.get(i);
            options.sort(Comparator.<Option,Boolean>comparing(o -> o.omits).thenComparingLong(o -> o.lowerBound)
                    .thenComparing(o -> labels[o.id]));
            remainingCost[i] = remainingCost[i + 1] + options.getFirst().lowerBound;
            remainingOmissions[i] = remainingOmissions[i + 1] + (options.getFirst().omits ? 1 : 0);
            capacity += options.stream().mapToInt(o -> o.meetings.size()).max().orElse(0);
            for (Option option : options) {
                BitSet blocked = new BitSet(count);
                for (int j = i + 1; j < domains.size(); j++) {
                    for (Option other : domains.get(j)) {
                        if (clash(option, other, prefs.travelMinutes())) blocked.set(other.id);
                        if (timeUp()) return;
                    }
                }
                conflicts[option.id] = blocked;
                packed[option.id] = pack(option.meetings, campusIds, segments);
                fullest[i] = Math.max(fullest[i], option.meetings.stream()
                        .mapToLong(m -> (m.end() - m.start()) * segments.activeWeight(m)).sum());
            }
        }
        timeline = new Timeline(capacity, domains.size(), segments);
    }

    static int[] pack(List<Meeting> meetings, Map<String,Integer> campusIds) {
        return pack(meetings, campusIds, Segments.WEEK);
    }

    /**
     * Packs meetings as day, start, end, campus id, or -1 for an unknown campus, and the mask of
     * date segments in which the meeting is active.
     */
    static int[] pack(List<Meeting> meetings, Map<String,Integer> campusIds, Segments segments) {
        int[] slots = new int[5 * meetings.size()];
        for (int k = 0; k < meetings.size(); k++) {
            Meeting m = meetings.get(k);
            slots[5 * k] = m.day();
            slots[5 * k + 1] = m.start();
            slots[5 * k + 2] = m.end();
            slots[5 * k + 3] = m.campus() == null ? -1 : campusIds.computeIfAbsent(m.campus(), key -> campusIds.size());
            slots[5 * k + 4] = segments.active(m);
        }
        return slots;
    }

    private void visit(int level, BitSet blocked, long bound) {
        if (level == domains.size()) {
            if (!scheduledNone() && !finished()) offerMembers();
            return;
        }
        boolean tracked = prefs.minimizeGaps() || prefs.fewerDays() || prefs.fewerTransfers() || prefs.shorterDays();
        for (Option option : domains.get(level)) {
            if (exhausted()) return;
            if (blocked.get(option.id)) {
                pruned++;
                continue;
            }
            long nextBound = bound + option.lowerBound;
            if (tracked) work += timeline.place(packed[option.id]);
            // Days, campus changes and daily span excess cannot fall as meetings are added: see
            // Timeline.place(). Gaps can, so branch() counts only what later courses cannot fill.
            long fixed = nextBound + (prefs.fewerDays() ? DAY * timeline.days : 0)
                    + (prefs.fewerTransfers() ? TRANSFER * timeline.transfers : 0)
                    + (prefs.shorterDays() ? timeline.excess : 0);
            chosen.add(option);
            if (option.omits) omitted++;
            var next = branch(level, blocked, option, fixed);
            if (next == null) {
                pruned++;
            } else {
                visit(level + 1, next, nextBound);
            }
            if (option.omits) omitted--;
            chosen.removeLast();
            if (tracked) timeline.remove(packed[option.id]);
        }
    }

    /**
     * Returns the options still blocked below the chosen one, or null if a later course has no
     * compatible option or no completion can enter the current top plans. Options are sorted with
     * omissions last and then by lower bound, so the first unblocked option of each later course is
     * its cheapest, and is an omission only when the course must be left out. A completion either
     * omits more courses than the bound counts, and then sorts after it, or takes every course's
     * cheapest option the bound counts or a dearer one, so the bound never exceeds a completion.
     */
    private BitSet branch(int level, BitSet blocked, Option option, long fixed) {
        Plan worst = best.size() == limit ? best.peek() : null;
        if (worst != null && compare(omitted + remainingOmissions[level + 1], fixed + remainingCost[level + 1],
                worst) > 0) {
            return null;
        }
        var next = blocked;
        if (level + 1 < domains.size()) {
            next = (BitSet) blocked.clone();
            next.or(conflicts[option.id]);
        }
        long minimum = fixed;
        int least = omitted;
        for (int i = level + 1; i < domains.size(); i++) {
            Option first = null;
            for (Option o : domains.get(i)) {
                if (!next.get(o.id)) {
                    first = o;
                    break;
                }
            }
            if (first == null) return null;
            minimum += first.lowerBound;
            if (first.omits) least++;
        }
        if (worst == null) return next;
        if (prefs.minimizeGaps() && compare(least, minimum + timeline.gaps, worst) >= 0) {
            minimum = Math.max(minimum, fixed + timeline.gaps + unfilled(level, next));
        }
        int order = compare(least, minimum, worst);
        if (order < 0) return next;
        return order == 0 && precedes(level, next, worst) ? next : null;
    }

    /**
     * The least that the courses after {@code level} can add to the penalty when each takes back the
     * minutes of its meetings that lie in the gaps so far. The result is negative when they can fill
     * more than their own penalties add. An option is compared by its own bound less those minutes,
     * and a course whose only option is being left out adds nothing.
     */
    private long unfilled(int level, BitSet next) {
        long total = 0;
        for (int i = level + 1; i < domains.size(); i++) {
            long least = Long.MAX_VALUE;
            for (Option o : domains.get(i)) {
                // No later option is cheaper, and none fills more than the fullest.
                if (o.omits ? least != Long.MAX_VALUE : o.lowerBound - fullest[i] >= least) break;
                if (next.get(o.id)) continue;
                work += (long) o.meetings.size() * segments.count();
                least = Math.min(least, o.lowerBound - timeline.filled(packed[o.id]));
            }
            total += least;
        }
        return total;
    }

    /** Compares a count of omitted courses and a weighted penalty with a plan's, as plans are ordered. */
    private static int compare(int omissions, long weighted, Plan plan) {
        int order = Integer.compare(omissions, omissions(plan));
        return order != 0 ? order : Long.compare(weighted, plan.weighted());
    }

    private static int omissions(Plan plan) {
        return plan.omitted() == null ? 0 : plan.omitted().size();
    }

    /** Every requested course's class list in code order, with an empty list for an omitted course. */
    private static Map<String,List<String>> lists(Plan plan) {
        if (omissions(plan) == 0) return plan.classes();
        var all = new TreeMap<>(plan.classes());
        for (String code : plan.omitted()) all.put(code, List.of());
        return all;
    }

    /** Whether every course of a completed choice is omitted, which is no schedule. */
    private boolean scheduledNone() {
        return omitted > 0 && omitted == chosen.size();
    }

    /**
     * Whether a completion could sort before a plan that omits as many courses and is equally
     * penalized. Plans order by class lists in course-code order. Each list is at least the
     * smallest label of the chosen option or of the unblocked options, so that tuple bounds every
     * completion. A completion equal to the worst plan would be that plan, which an earlier branch
     * already offered.
     */
    private boolean precedes(int level, BitSet next, Plan worst) {
        if (byLabel == null) {
            byLabel = domains.stream().map(d -> d.stream().sorted(Comparator.comparing(o -> labels[o.id])).toList())
                    .toList();
        }
        if (worst != labelled) {
            labelled = worst;
            int k = 0;
            for (var numbers : lists(worst).values()) worstLabels[k++] = numbers.toString();
        }
        for (int k = 0; k < byCode.length; k++) {
            int i = byCode[k];
            String label = null;
            if (i <= level) {
                label = labels[chosen.get(i).id];
            } else {
                for (Option o : byLabel.get(i)) {
                    if (!next.get(o.id)) {
                        label = labels[o.id];
                        break;
                    }
                }
            }
            int order = label.compareTo(worstLabels[k]);
            if (order != 0) return order < 0;
        }
        return false;
    }

    /** Counts an attempted option, or returns true once the search has to stop. */
    private boolean exhausted() {
        if (truncated) return true;
        if (explored == limits.nodes() || late()) {
            truncated = true;
            return true;
        }
        explored++;
        work += NODE_WORK;
        return false;
    }

    /**
     * Counts the work of scoring the chosen options, or returns true, ending the search, if
     * another completed plan would exceed the plan cap or the time limit has passed.
     */
    private boolean finished() {
        for (Option option : chosen) work += (long) option.meetings.size() * segments.count();
        if (completed >= limits.plans() || late()) truncated = true;
        return truncated;
    }

    /** Whether the time limit has passed, reading the clock only once enough work has accumulated. */
    private boolean late() {
        if (work < clockAt) return false;
        clockAt = work + CLOCK_WORK;
        timedOut = limits.clock().getAsLong() - started > limits.nanos();
        return timedOut;
    }

    /** Marks the result truncated once the time limit has passed, and returns whether it is. */
    private boolean timeUp() {
        if (late()) truncated = true;
        return truncated;
    }

    /**
     * Whether options of different courses conflict, counting each pair of meetings on a shared
     * weekday that the comparison may visit, plus one, as work.
     */
    private boolean clash(Option a, Option b, int travel) {
        work += 1 + ((a.days & b.days) == 0 ? 0 : (long) a.meetings.size() * b.meetings.size());
        return overlap(a, b, travel);
    }

    private void enumerate(int level) {
        if (level == domains.size()) {
            if (scheduledNone() || finished()) return;
            for (int i = 0; i < chosen.size(); i++) {
                for (int j = 0; j < i; j++) {
                    if (overlap(chosen.get(i), chosen.get(j), prefs.travelMinutes())) return;
                }
            }
            offer(Ranking.score(chosen, prefs, segments, omissible));
            return;
        }
        for (Option option : domains.get(level)) {
            if (exhausted()) return;
            chosen.add(option);
            if (option.omits) omitted++;
            enumerate(level + 1);
            if (option.omits) omitted--;
            chosen.removeLast();
        }
    }

    private boolean offer(Plan plan) {
        completed++;
        if (best.size() < limit || ORDER.compare(plan, best.peek()) < 0) {
            best.add(plan);
            if (best.size() > limit) best.poll();
            return true;
        }
        return false;
    }

    /**
     * Offers every member combination of the chosen options. They share one score, and the plan
     * order compares class lists course by course in code order. Class numbers are digits, so no
     * list's string is a prefix of another's. Counting through the members like an odometer
     * therefore yields increasing plans, and the first rejection rules out the rest. Each
     * combination counts as a completed plan, so the plan cap can end the search between them.
     */
    private void offerMembers() {
        Plan plan = Ranking.score(chosen, prefs, segments, omissible);
        int[] at = new int[byCode.length];
        while (offer(plan)) {
            int k = byCode.length - 1;
            while (k >= 0 && ++at[k] == chosen.get(byCode[k]).members.size()) at[k--] = 0;
            if (k < 0) return;
            if (completed >= limits.plans()) {
                truncated = true;
                return;
            }
            var classes = new TreeMap<>(plan.classes());
            for (int j = k; j < byCode.length; j++) {
                Option o = chosen.get(byCode[j]);
                if (!o.omits) classes.put(o.code, o.members.get(at[j]));
            }
            plan = new Plan(classes, plan.penalty(), plan.breakdown(), plan.days(), plan.gapMinutes(),
                    plan.transfers(), plan.longestDay(), plan.outsideMinutes(), plan.omitted(), plan.weighted());
        }
    }

    /**
     * Names a small set of required courses that cannot fit together and what ruled out their
     * other options. Optional courses can always be left out, so they are never named. If the
     * time limit passes first, the result is truncated and has no reasons.
     */
    private void explain() {
        var courses = merge(eligible);
        var clash = clashes(courses, prefs.travelMinutes());
        if (clash == null) return;
        var names = new ArrayList<Integer>();
        for (int i = 0; i < courses.size(); i++) {
            if (!optional.contains(courses.get(i).getFirst().code)) names.add(i);
        }
        for (int i : List.copyOf(names)) {
            if (names.size() <= 2) break;
            var rest = new ArrayList<>(names);
            rest.remove(Integer.valueOf(i));
            Boolean fit = fits(courses, rest, clash);
            if (truncated) return;
            if (Boolean.FALSE.equals(fit)) names = rest;
        }
        boolean buffer = false;
        if (prefs.travelMinutes() > 0) {
            var near = clashes(courses, 0);
            if (near == null) return;
            buffer = Boolean.TRUE.equals(fits(courses, names, near));
            if (truncated) return;
        }
        var codes = names.stream().map(i -> courses.get(i).getFirst().code).toList();
        String list = String.join(", ", codes.subList(0, codes.size() - 1)) + " and " + codes.getLast();
        int travel = prefs.travelMinutes();
        reasons.add(list + (buffer ? " fit together only with less than " + travel + (travel == 1 ? " minute" : " minutes")
                + " to travel between campuses." : " overlap in every combination."));
        for (int i : names) {
            if (!removed.get(i).isEmpty()) {
                reasons.add("Other " + codes.get(names.indexOf(i)) + " options are left out because of "
                        + Rejection.explain(removed.get(i)));
            }
            if (!pinnable.get(i).isEmpty()) reasons.add(pinnable.get(i));
        }
    }

    /**
     * Conflicts between merged options of different courses, indexed by their ids, or null if
     * the time limit passes first.
     */
    private BitSet[] clashes(List<List<Option>> courses, int travel) {
        var clash = new BitSet[courses.stream().mapToInt(List::size).sum()];
        for (var options : courses) options.forEach(o -> clash[o.id] = new BitSet(clash.length));
        for (int i = 0; i < courses.size(); i++) {
            for (int j = i + 1; j < courses.size(); j++) {
                for (Option a : courses.get(i)) {
                    for (Option b : courses.get(j)) {
                        if (clash(a, b, travel)) {
                            clash[a.id].set(b.id);
                            clash[b.id].set(a.id);
                        }
                        if (timeUp()) return null;
                    }
                }
            }
        }
        return clash;
    }

    /**
     * Returns whether the chosen courses fit together, or null if the search exceeds its budget
     * or the time limit passes, which also truncates the result.
     */
    private Boolean fits(List<List<Option>> all, List<Integer> chosen, BitSet[] clash) {
        var order = chosen.stream().map(all::get).sorted(Comparator.comparingInt(List::size)).toList();
        return fits(order, 0, new BitSet(), clash, new int[]{EXPLAIN_NODES});
    }

    /** Counts each tried option and each option checked for a later course as work. */
    private Boolean fits(List<List<Option>> courses, int level, BitSet blocked, BitSet[] clash, int[] nodes) {
        if (level == courses.size()) return true;
        for (Option option : courses.get(level)) {
            if (blocked.get(option.id)) continue;
            if (--nodes[0] < 0) return null;
            work += NODE_WORK;
            if (timeUp()) return null;
            var next = (BitSet) blocked.clone();
            next.or(clash[option.id]);
            boolean open = true;
            for (int i = level + 1; open && i < courses.size(); i++) {
                open = false;
                for (Option o : courses.get(i)) {
                    work++;
                    if (!next.get(o.id)) {
                        open = true;
                        break;
                    }
                }
            }
            if (!open) continue;
            Boolean rest = fits(courses, level + 1, next, clash, nodes);
            if (!Boolean.FALSE.equals(rest)) return rest;
        }
        return false;
    }

    /**
     * Per-day meeting timelines of a partial plan in each date segment, with occupied days, campus
     * changes, minutes of daily span beyond eight hours and minutes between meetings, each weighted
     * as Ranking weights them.
     * Removal must undo placement in reverse order.
     */
    static final class Timeline {
        private final long[] weights;
        private final int[] sizes;
        private final int[][] starts, ends, campuses;
        private final long[] undo;
        private int depth;
        long days, transfers, excess, gaps;

        Timeline(int capacity, int levels) {
            this(capacity, levels, Segments.WEEK);
        }

        Timeline(int capacity, int levels, Segments segments) {
            weights = new long[8 * segments.count()];
            for (int line = 0; line < weights.length; line++) weights[line] = segments.weight(line / 8, line % 8);
            sizes = new int[weights.length];
            starts = new int[sizes.length][capacity];
            ends = new int[sizes.length][capacity];
            campuses = new int[sizes.length][capacity];
            undo = new long[4 * levels];
        }

        /**
         * Adds packed meetings that overlap none already placed in a segment where both are
         * active. In each segment, inserting a meeting between campuses a and b adds
         * [a!=x]+[x!=b]-[a!=b] >= 0 changes, and it can only occupy a day or widen its span, so
         * these three totals are lower bounds for every completion of the branch. Returns the
         * insertions plus the meetings already on their days, which bounds the work done.
         */
        long place(int[] slots) {
            undo[depth++] = days;
            undo[depth++] = transfers;
            undo[depth++] = excess;
            undo[depth++] = gaps;
            long work = 0;
            for (int k = 0; k < slots.length; k += 5) {
                int d = slots[k], start = slots[k + 1], campus = slots[k + 3];
                for (int mask = slots[k + 4]; mask != 0; mask &= mask - 1) {
                    int segment = Integer.numberOfTrailingZeros(mask), line = 8 * segment + d;
                    long weight = weights[line];
                    int n = sizes[line];
                    int[] st = starts[line], en = ends[line], ca = campuses[line];
                    work += n + 1;
                    if (n == 0) days += weight;
                    else excess -= weight * Math.max(0, en[n - 1] - st[0] - LONG_DAY);
                    int at = n;
                    while (at > 0 && st[at - 1] > start) at--;
                    int end = slots[k + 2];
                    if (n > 0) gaps += weight * (at == 0 ? st[0] - end : at == n ? start - en[n - 1] : start - end);
                    if (campus >= 0) {
                        int before = -1, after = -1;
                        for (int i = at - 1; i >= 0 && before < 0; i--) before = ca[i];
                        for (int i = at; i < n && after < 0; i++) after = ca[i];
                        if (before >= 0 && before != campus) transfers += weight;
                        if (after >= 0 && after != campus) transfers += weight;
                        if (before >= 0 && after >= 0 && before != after) transfers -= weight;
                    }
                    System.arraycopy(st, at, st, at + 1, n - at);
                    System.arraycopy(en, at, en, at + 1, n - at);
                    System.arraycopy(ca, at, ca, at + 1, n - at);
                    st[at] = start;
                    en[at] = end;
                    ca[at] = campus;
                    sizes[line] = n + 1;
                    excess += weight * Math.max(0, en[n] - st[0] - LONG_DAY);
                }
            }
            return work;
        }

        /**
         * The weighted minutes of packed meetings, which overlap none placed, that lie between the
         * first and the last meeting of their day. The gaps of a completed plan are its days' spans
         * less its meetings. A meeting outside the span lengthens it by no less than it lasts, so
         * only those minutes can make the gaps of a branch smaller.
         */
        long filled(int[] slots) {
            long minutes = 0;
            for (int k = 0; k < slots.length; k += 5) {
                int start = slots[k + 1];
                for (int mask = slots[k + 4]; mask != 0; mask &= mask - 1) {
                    int line = 8 * Integer.numberOfTrailingZeros(mask) + slots[k], n = sizes[line];
                    if (n > 0 && start > starts[line][0] && start < ends[line][n - 1]) {
                        minutes += weights[line] * (slots[k + 2] - start);
                    }
                }
            }
            return minutes;
        }

        /** Removes the meetings placed last and restores the totals from before they were placed. */
        void remove(int[] slots) {
            for (int k = 0; k < slots.length; k += 5) {
                for (int mask = slots[k + 4]; mask != 0; mask &= mask - 1) {
                    int line = 8 * Integer.numberOfTrailingZeros(mask) + slots[k], n = sizes[line] - 1;
                    int at = 0;
                    while (starts[line][at] != slots[k + 1]) at++;
                    System.arraycopy(starts[line], at + 1, starts[line], at, n - at);
                    System.arraycopy(ends[line], at + 1, ends[line], at, n - at);
                    System.arraycopy(campuses[line], at + 1, campuses[line], at, n - at);
                    sizes[line] = n;
                }
            }
            gaps = undo[--depth];
            excess = undo[--depth];
            transfers = undo[--depth];
            days = undo[--depth];
        }
    }
}
