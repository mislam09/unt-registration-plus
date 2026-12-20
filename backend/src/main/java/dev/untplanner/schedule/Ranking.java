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

    /**
     * Scores the week of each date segment and weights it by the segment's length in days. The
     * plan keeps the weighted total for ordering and reports each measure as its average over the
     * span, rounded half up, except the longest day, which is the longest in any segment.
     */
    static Plan score(List<Option> chosen, Preferences prefs, Segments segments) {
        var classes = new TreeMap<String,List<String>>();
        var meetings = new ArrayList<Meeting>();
        int misses = 0;
        for (Option option : chosen) {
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
            long length = segments.length(k);
            int first = 0;
            Meeting last = null;
            String campus = null;
            for (int i = 0; i < active.length; i++) {
                if ((active[i] >> k & 1) == 0) continue;
                Meeting m = meetings.get(i);
                outside += length * outside(m, prefs);
                if (last == null || last.day() != m.day()) {
                    days += length;
                    first = m.start();
                    campus = null;
                } else {
                    gaps += length * (m.start() - last.end());
                    excess -= length * Math.max(0, last.end() - first - LONG_DAY);
                }
                if (m.campus() != null) {
                    if (campus != null && !campus.equals(m.campus())) transfers += length;
                    campus = m.campus();
                }
                longest = Math.max(longest, m.end() - first);
                excess += length * Math.max(0, m.end() - first - LONG_DAY);
                last = m;
            }
        }
        long span = segments.total();
        long[] weighted = {OUTSIDE * outside, INSTRUCTOR * misses * span, prefs.minimizeGaps() ? gaps : 0,
                prefs.fewerDays() ? DAY * days : 0, prefs.fewerTransfers() ? TRANSFER * transfers : 0,
                prefs.shorterDays() ? excess : 0};
        long total = Arrays.stream(weighted).sum();
        var penalties = new Penalties(average(weighted[0], span), average(weighted[1], span),
                average(weighted[2], span), average(weighted[3], span), average(weighted[4], span),
                average(weighted[5], span));
        return new Plan(classes, average(total, span), penalties, average(days, span), average(gaps, span),
                average(transfers, span), longest, average(outside, span), total);
    }

    /** Divides a total weighted by segment lengths by the span's length, rounding halves up. */
    static int average(long weighted, long span) {
        return Math.toIntExact((2 * weighted + span) / (2 * span));
    }
}
