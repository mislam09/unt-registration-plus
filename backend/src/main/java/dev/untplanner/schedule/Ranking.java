package dev.untplanner.schedule;

import dev.untplanner.catalog.Course.Meeting;

import java.util.*;

import static dev.untplanner.schedule.Scheduler.*;

final class Ranking {
    static final int OUTSIDE = 2, INSTRUCTOR = 90, DAY = 75, TRANSFER = 45, LONG_DAY = 480;

    private Ranking() {}

    static int outside(Meeting m, Preferences p) {
        return Math.max(0, Math.min(m.end(), p.earliest()) - m.start())
                + Math.max(0, m.end() - Math.max(m.start(), p.latest()));
    }

    static Plan score(List<Option> chosen, Preferences prefs) {
        return score(chosen, prefs, Segments.WEEK);
    }

    static Plan score(List<Option> chosen, Preferences prefs, Segments segments) {
        return score(chosen, prefs, segments, false);
    }

    /**
     * Scores each weekday of each date segment with the weight of the segment's dates on that
     * weekday. The plan keeps the weighted total for ordering and reports each measure as its
     * weekly average over the scale, rounded half up, except the longest day, which is the longest
     * in any segment. Omitted courses count for nothing and are listed when {@code optional}.
     */
    static Plan score(List<Option> chosen, Preferences prefs, Segments segments, boolean optional) {
        var classes = new TreeMap<String,List<String>>();
        var omitted = new TreeSet<String>();
        var meetings = new ArrayList<Meeting>();
        int misses = 0;
        for (Option option : chosen) {
            if (option.omits()) {
                omitted.add(option.code());
                continue;
            }
            classes.put(option.code(), option.numbers());
            meetings.addAll(option.meetings());
            if (option.missedInstructor()) misses++;
        }
        meetings.sort(Comparator.comparingInt(Meeting::day).thenComparingInt(Meeting::start));
        int[] active = new int[meetings.size()];
        for (int i = 0; i < active.length; i++) active[i] = segments.active(meetings.get(i));
        long days = 0, gaps = 0, transfers = 0, outside = 0, excess = 0;
        int longest = 0;
        for (int k = 0; k < segments.count(); k++) {
            int first = 0;
            Meeting last = null;
            String campus = null;
            for (int i = 0; i < active.length; i++) {
                if ((active[i] >> k & 1) == 0) continue;
                Meeting m = meetings.get(i);
                long weight = segments.weight(k, m.day());
                outside += weight * outside(m, prefs);
                if (last == null || last.day() != m.day()) {
                    days += weight;
                    first = m.start();
                    campus = null;
                } else {
                    gaps += weight * (m.start() - last.end());
                    excess -= weight * Math.max(0, last.end() - first - LONG_DAY);
                }
                if (m.campus() != null) {
                    if (campus != null && !campus.equals(m.campus())) transfers += weight;
                    campus = m.campus();
                }
                longest = Math.max(longest, m.end() - first);
                excess += weight * Math.max(0, m.end() - first - LONG_DAY);
                last = m;
            }
        }
        long scale = segments.scale();
        long[] weighted = {OUTSIDE * outside, INSTRUCTOR * misses * scale, prefs.minimizeGaps() ? gaps : 0,
                prefs.fewerDays() ? DAY * days : 0, prefs.fewerTransfers() ? TRANSFER * transfers : 0,
                prefs.shorterDays() ? excess : 0};
        long total = Arrays.stream(weighted).sum();
        var penalties = new Penalties(average(weighted[0], scale), average(weighted[1], scale),
                average(weighted[2], scale), average(weighted[3], scale), average(weighted[4], scale),
                average(weighted[5], scale));
        return new Plan(classes, average(total, scale), penalties, average(days, scale), average(gaps, scale),
                average(transfers, scale), longest, average(outside, scale),
                optional ? List.copyOf(omitted) : null, total);
    }

    /** Divides a weighted total by the span's scale, rounding halves up. */
    static int average(long weighted, long scale) {
        return Math.toIntExact((2 * weighted + scale) / (2 * scale));
    }
}
