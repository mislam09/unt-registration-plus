package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.time.LocalDate;
import java.util.*;

record Preview(@NotNull @Size(min = 1, max = 10) List<@NotNull @Valid Group> groups,
               @NotNull @Valid Preferences preferences, @Min(1) @Max(20) int limit) {
    /** A class held on fifteen weekends has a time for each of its thirty days. */
    static final int MAX_TIMES = 30;
    /** Day offsets count from a Monday the browser chooses, so offset 0 falls on a Monday. */
    static final LocalDate MONDAY = LocalDate.of(2001, 1, 1);

    record Time(@Min(1) @Max(7) int day, @Min(0) @Max(1439) int start, @Min(1) @Max(1440) int end,
                @Min(0) @Max(100) int zone, @Min(0) @Max(400) Integer from, @Min(0) @Max(400) Integer to) {
        Meeting meeting() {
            if (start >= end) throw new IllegalArgumentException("Invalid meeting time");
            // Offset k falls on weekday k % 7 + 1. The offsets must include a date on the entry's day.
            if (from == null != (to == null)
                    || from != null && (from > to || Math.floorMod(day - 1 - from, 7) > to - from)) {
                throw new IllegalArgumentException("Invalid meeting dates");
            }
            return new Meeting(day, start, end, zone == 0 ? null : String.valueOf(zone), null,
                    from == null ? null : MONDAY.plusDays(from), to == null ? null : MONDAY.plusDays(to));
        }
    }

    record Slot(@Min(1) @Max(1500) int id, boolean open, boolean preferred,
                @NotNull @Pattern(regexp = "scheduled|unknown|async", message = "must be scheduled, unknown or async")
                String timing,
                @NotNull @Size(max = MAX_TIMES) List<@NotNull @Valid Time> times) {
        Section section() {
            if (timing.equals("scheduled") == times.isEmpty()) {
                throw new IllegalArgumentException("Invalid meeting pattern");
            }
            return new Section(String.valueOf(id), "", "", "", open ? "Open" : "Unknown",
                    null, null, timing, preferred ? List.of(new Instructor("preferred", "")) : List.of(),
                    times.stream().map(Time::meeting).toList());
        }
    }

    /** A group whose {@code optional} is true may be left out of a plan. Null, as when omitted, is false. */
    record Group(@NotNull @Size(min = 1, max = 150) List<@NotNull @Valid Slot> slots,
                 @NotNull @Size(min = 1, max = 120)
                 List<@NotNull @Size(min = 1, max = 6) List<@NotNull Integer>> options,
                 Boolean optional) {}

    /** The labels of optional groups, as {@link #courses()} names them. */
    Set<String> optional() {
        var labels = new HashSet<String>();
        for (int i = 0; i < groups.size(); i++) {
            if (Boolean.TRUE.equals(groups.get(i).optional())) labels.add("C" + i);
        }
        return labels;
    }

    List<Course> courses() {
        var courses = new ArrayList<Course>();
        var all = new HashSet<Integer>();
        int totalMeetings = 0;
        for (var group : groups) {
            var ids = new HashSet<Integer>();
            for (var slot : group.slots()) {
                if (!all.add(slot.id())) throw new IllegalArgumentException("Duplicate slot");
                ids.add(slot.id());
            }
            var bundles = new LinkedHashSet<List<String>>();
            for (var option : group.options()) {
                if (!ids.containsAll(option) || new HashSet<>(option).size() != option.size()) {
                    throw new IllegalArgumentException("Invalid linked option");
                }
                bundles.add(option.stream().sorted().map(String::valueOf).toList());
                for (var slot : group.slots()) {
                    if (option.contains(slot.id())) totalMeetings += slot.times().size();
                }
                if (totalMeetings > 2400) throw new IllegalArgumentException("Too many meeting blocks");
            }
            courses.add(new Course("C" + courses.size(), "", null, "", "", "",
                    group.slots().stream().map(Slot::section).toList(), List.copyOf(bundles), List.of()));
        }
        return courses;
    }
}
