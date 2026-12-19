package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;

import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

public final class Scheduler {
    public record Penalties(int outsideHours, int instructors, int gaps, int days,
                            int transfers, int longDays) {
        int total() {
            return outsideHours + instructors + gaps + days + transfers + longDays;
        }
    }

    public record Plan(Map<String,List<String>> classes, int penalty, Penalties breakdown,
                       int days, int gapMinutes, int transfers, int longestDay, int outsideMinutes) {}

    public record Result(List<Plan> plans, List<String> reasons, long explored,
                         long completed, long pruned, boolean truncated) {}

    record Option(int id, String code, List<String> numbers, List<Meeting> meetings,
                  boolean missedInstructor, int lowerBound, int days) {}

    private static final Comparator<Plan> ORDER = Comparator.comparingInt(Plan::penalty)
            .thenComparing(p -> p.classes().toString());
    private static final int MAX_NODES = 250_000;
    private static final int MAX_OPTIONS = 480;

    private final Preferences prefs;
    private final int limit;
    private final PriorityQueue<Plan> best = new PriorityQueue<>(ORDER.reversed());
    private final List<List<Option>> domains = new ArrayList<>();
    private final List<Option> chosen = new ArrayList<>();
    private final List<String> reasons = new ArrayList<>();
    private BitSet[] conflicts;
    private int[] remainingCost;
    private long explored, completed, pruned;
    private boolean truncated;

    private Scheduler(Preferences prefs, int limit) {
        this.prefs = prefs;
        this.limit = limit;
    }

    public static Result solve(List<Course> courses, Preferences prefs, int limit) {
        return run(courses, prefs, limit, true);
    }

    static Result baseline(List<Course> courses, Preferences prefs, int limit) {
        return run(courses, prefs, limit, false);
    }

    private static Result run(List<Course> courses, Preferences prefs, int limit, boolean optimized) {
        var search = new Scheduler(prefs, limit);
        int count = search.prepare(courses);
        if (search.reasons.isEmpty()) {
            if (optimized) {
                search.index(count);
                search.visit(0, new BitSet(count), 0, 0);
            } else {
                search.enumerate(0);
            }
        }
        if (search.best.isEmpty() && search.reasons.isEmpty() && !search.truncated) {
            search.explain();
        }
        return new Result(search.best.stream().sorted(ORDER).toList(), List.copyOf(search.reasons),
                search.explored, search.completed, search.pruned, search.truncated);
    }

    private int prepare(List<Course> courses) {
        int count = 0;
        Set<String> available = new HashSet<>();
        for (Course c : courses) {
            Map<String,Section> sections = c.sections().stream()
                    .collect(Collectors.toMap(Section::classNumber, Function.identity()));
            available.addAll(sections.keySet());
            Set<String> pins = new HashSet<>(prefs.pinned());
            pins.retainAll(sections.keySet());
            boolean hasFavorite = c.sections().stream().anyMatch(this::preferred);
            var options = new ArrayList<Option>();
            var removed = new LinkedHashSet<String>();
            for (List<String> numbers : c.options()) {
                List<Section> bundle = numbers.stream().map(sections::get).toList();
                var meetings = bundle.stream().flatMap(s -> s.meetings().stream()).toList();
                String rejection = rejection(numbers, pins, bundle, meetings);
                if (rejection != null) {
                    removed.add(rejection);
                    continue;
                }
                boolean miss = hasFavorite && bundle.stream().noneMatch(this::preferred);
                int bound = miss ? 90 : 0;
                int days = 0;
                for (var m : meetings) {
                    bound += 2 * Ranking.outside(m, prefs);
                    days |= 1 << m.day();
                }
                if (count >= MAX_OPTIONS) {
                    throw new IllegalArgumentException("Too many options. Pin sections to narrow the search.");
                }
                options.add(new Option(count++, c.code(), numbers, meetings, miss, bound, days));
            }
            if (options.isEmpty()) {
                reasons.add(c.code() + " has no eligible option. Check " +
                        (removed.isEmpty() ? "linked sections" : String.join(", ", removed)) + ".");
            }
            domains.add(options);
        }
        if (!available.containsAll(prefs.pinned()) || !available.containsAll(prefs.excluded())) {
            throw new IllegalArgumentException("A saved section is unavailable. Review your section choices.");
        }
        return count;
    }

    private boolean preferred(Section section) {
        return section.instructors().stream().anyMatch(i -> prefs.preferredInstructors().contains(i.id()));
    }

    private String rejection(List<String> numbers, Set<String> pins, List<Section> bundle,
                             List<Meeting> meetings) {
        if (!numbers.containsAll(pins)) return "pinned sections";
        if (!Collections.disjoint(numbers, prefs.excluded())) return "excluded sections";
        if (bundle.stream().anyMatch(s -> s.timing().equals("unknown"))) return "unconfirmed times";
        if (prefs.openOnly() && bundle.stream().anyMatch(s -> !s.status().equals("Open"))) {
            return "open seats";
        }
        for (int i = 0; i < meetings.size(); i++) {
            Meeting m = meetings.get(i);
            for (var block : prefs.blocked()) {
                if (m.day() == block.day() && m.start() < block.end() && block.start() < m.end()) {
                    return "unavailable times";
                }
            }
            for (int j = 0; j < i; j++) {
                if (conflict(m, meetings.get(j), prefs.travelMinutes())) return "linked meeting times or travel";
            }
        }
        return null;
    }

    static boolean conflict(Meeting a, Meeting b, int travel) {
        if (a.day() != b.day()) return false;
        int buffer = a.campus() != null && b.campus() != null && !a.campus().equals(b.campus()) ? travel : 0;
        return a.start() < b.end() + buffer && b.start() < a.end() + buffer;
    }

    private boolean overlap(Option a, Option b) {
        if ((a.days & b.days) == 0) return false;
        for (Meeting x : a.meetings) {
            for (Meeting y : b.meetings) {
                if (conflict(x, y, prefs.travelMinutes())) return true;
            }
        }
        return false;
    }

    private void index(int count) {
        domains.sort(Comparator.<List<Option>>comparingInt(List::size).thenComparing(d -> d.getFirst().code));
        conflicts = new BitSet[count];
        remainingCost = new int[domains.size() + 1];
        for (int i = domains.size() - 1; i >= 0; i--) {
            var options = domains.get(i);
            options.sort(Comparator.comparingInt(Option::lowerBound));
            remainingCost[i] = remainingCost[i + 1] + options.getFirst().lowerBound;
            for (Option option : options) {
                BitSet blocked = new BitSet(count);
                for (int j = i + 1; j < domains.size(); j++) {
                    for (Option other : domains.get(j)) {
                        if (overlap(option, other)) blocked.set(other.id);
                    }
                }
                conflicts[option.id] = blocked;
            }
        }
    }

    private void visit(int level, BitSet blocked, int bound, int days) {
        if (level == domains.size()) {
            offer();
            return;
        }
        for (Option option : domains.get(level)) {
            if (exhausted()) return;
            int nextDays = days | option.days;
            int nextBound = bound + option.lowerBound;
            // Gaps can shrink when another course fills them. Only monotone costs bound a branch.
            int minimum = nextBound + remainingCost[level + 1]
                    + (prefs.fewerDays() ? 75 * Integer.bitCount(nextDays) : 0);
            if (blocked.get(option.id) || (best.size() == limit && minimum > best.peek().penalty)) {
                pruned++;
                continue;
            }
            var next = (BitSet) blocked.clone();
            next.or(conflicts[option.id]);
            if (!viable(level + 1, next)) {
                pruned++;
                continue;
            }
            chosen.add(option);
            visit(level + 1, next, nextBound, nextDays);
            chosen.removeLast();
        }
    }

    private boolean viable(int level, BitSet blocked) {
        for (int i = level; i < domains.size(); i++) {
            boolean hasChoice = false;
            for (Option o : domains.get(i)) {
                if (!blocked.get(o.id)) {
                    hasChoice = true;
                    break;
                }
            }
            if (!hasChoice) return false;
        }
        return true;
    }

    private boolean exhausted() {
        if (explored == MAX_NODES) {
            truncated = true;
            return true;
        }
        explored++;
        return false;
    }

    private void enumerate(int level) {
        if (level == domains.size()) {
            for (int i = 0; i < chosen.size(); i++) {
                for (int j = 0; j < i; j++) {
                    if (overlap(chosen.get(i), chosen.get(j))) return;
                }
            }
            offer();
            return;
        }
        for (Option option : domains.get(level)) {
            if (exhausted()) return;
            chosen.add(option);
            enumerate(level + 1);
            chosen.removeLast();
        }
    }

    private void offer() {
        completed++;
        Plan plan = Ranking.score(chosen, prefs);
        if (best.size() < limit || ORDER.compare(plan, best.peek()) < 0) {
            best.add(plan);
            if (best.size() > limit) best.poll();
        }
    }

    private void explain() {
        for (int i = 0; i < domains.size(); i++) {
            for (int j = 0; j < i; j++) {
                var a = domains.get(i);
                var b = domains.get(j);
                if (a.stream().allMatch(x -> b.stream().allMatch(y -> overlap(x, y)))) {
                    reasons.add(a.getFirst().code + " and " + b.getFirst().code
                            + " have no compatible times with the current travel buffer. Try another section.");
                    return;
                }
            }
        }
        reasons.add("No combination fits all selected courses. Unpin a section or adjust unavailable times.");
    }
}
