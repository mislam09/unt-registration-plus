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
        var classes = new TreeMap<String,List<String>>();
        var meetings = new ArrayList<Meeting>();
        int misses = 0;
        for (Option option : chosen) {
            classes.put(option.code(), option.numbers());
            meetings.addAll(option.meetings());
            if (option.missedInstructor()) misses++;
        }
        meetings.sort(Comparator.comparingInt(Meeting::day).thenComparingInt(Meeting::start));
        int days = 0, gaps = 0, transfers = 0, longest = 0, outside = 0, excess = 0;
        int first = 0;
        Meeting last = null;
        String campus = null;
        for (Meeting m : meetings) {
            outside += outside(m, prefs);
            if (last == null || last.day() != m.day()) {
                days++;
                first = m.start();
                campus = null;
            } else {
                gaps += m.start() - last.end();
                excess -= Math.max(0, last.end() - first - LONG_DAY);
            }
            if (m.campus() != null) {
                if (campus != null && !campus.equals(m.campus())) transfers++;
                campus = m.campus();
            }
            longest = Math.max(longest, m.end() - first);
            excess += Math.max(0, m.end() - first - LONG_DAY);
            last = m;
        }
        var penalties = new Penalties(outside * OUTSIDE, misses * INSTRUCTOR,
                prefs.minimizeGaps() ? gaps : 0, prefs.fewerDays() ? days * DAY : 0,
                prefs.fewerTransfers() ? transfers * TRANSFER : 0, prefs.shorterDays() ? excess : 0);
        return new Plan(classes, penalties.total(), penalties, days, gaps, transfers, longest, outside);
    }
}
