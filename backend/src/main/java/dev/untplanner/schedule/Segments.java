package dev.untplanner.schedule;

import dev.untplanner.catalog.Course.Meeting;

import java.time.LocalDate;
import java.util.*;

/**
 * A request's date span, split on every date when a listed meeting starts and on the day after
 * one ends, so each meeting runs through a whole segment or misses it. A meeting is active in a
 * segment when its dates contain the segment and its weekday occurs there. Undated meetings run
 * through the whole span. Segments in which the same meetings are active score alike for every
 * plan, so they are merged and their dates pooled. Without a span there is one segment in which
 * every weekday occurs once, which keeps weekly scores.
 *
 * <p>A segment's score on a weekday is weighted by how many of the span's dates on that weekday
 * fall in the segment, scaled so that each weekday's weights add up to {@link #scale()}. A meeting
 * held on every date of its weekday therefore counts exactly once a week, however other meetings
 * cut the span.
 */
final class Segments {
    static final int MAX = 32;
    static final Segments WEEK = new Segments(new long[][]{{0, 1, 1, 1, 1, 1, 1, 1}}, 1,
            Map.of(new Range(null, null), new int[]{1, 1, 1, 1, 1, 1, 1, 1}));

    private record Range(LocalDate starts, LocalDate ends) {
        boolean contains(long from, long to) {
            return starts == null || starts.toEpochDay() <= from && to <= ends.toEpochDay();
        }
    }

    /** Per segment, the weight of each weekday from Monday at 1 to Sunday at 7. */
    private final long[][] weights;
    private final long scale;
    /** Per listed date range, bit k of entry d is set when its meetings on day d are active in segment k. */
    private final Map<Range,int[]> masks;
    private final int[] undated;

    private Segments(long[][] weights, long scale, Map<Range,int[]> masks) {
        this.weights = weights;
        this.scale = scale;
        this.masks = masks;
        undated = masks.get(new Range(null, null));
    }

    /**
     * Splits the inclusive span from {@code starts} to {@code ends}. Null dates take the span from
     * the earliest dated meeting to the latest, lengthened to seven days if shorter, and without
     * dated meetings there is one weekly segment. Every meeting later scored must be among
     * {@code meetings}.
     */
    static Segments of(LocalDate starts, LocalDate ends, Collection<Meeting> meetings) {
        if (starts == null) {
            for (Meeting m : meetings) {
                if (m.starts() == null) continue;
                if (starts == null || m.starts().isBefore(starts)) starts = m.starts();
                if (ends == null || m.ends().isAfter(ends)) ends = m.ends();
            }
            if (starts == null) return WEEK;
            // Undated meetings run all term, which holds every weekday, so a derived span must too.
            if (ends.isBefore(starts.plusDays(6))) ends = starts.plusDays(6);
        }
        long first = starts.toEpochDay(), last = ends.toEpochDay();
        if (first > last) throw new IllegalArgumentException("Invalid term dates");
        var listed = new LinkedHashMap<Range,Integer>();
        var cuts = new TreeSet<>(List.of(first, last + 1));
        for (Meeting m : meetings) {
            listed.merge(new Range(m.starts(), m.ends()), 1 << m.day(), (a, b) -> a | b);
            if (m.starts() == null) continue;
            long from = Math.max(first, m.starts().toEpochDay()), to = Math.min(last, m.ends().toEpochDay());
            if (from <= to) {
                cuts.add(from);
                cuts.add(to + 1);
            }
        }
        var ranges = List.copyOf(listed.keySet());
        var merged = new LinkedHashMap<BitSet,Integer>();
        var counts = new ArrayList<long[]>();
        long from = cuts.pollFirst();
        for (long next : cuts) {
            long to = next - 1;
            int present = weekdays(from, to);
            var active = new BitSet();
            for (int r = 0; r < ranges.size(); r++) {
                if (!ranges.get(r).contains(from, to)) continue;
                int days = present & listed.get(ranges.get(r));
                for (int d = 1; d <= 7; d++) {
                    if ((days >> d & 1) != 0) active.set(8 * r + d);
                }
            }
            int k = merged.computeIfAbsent(active, key -> {
                counts.add(new long[8]);
                return counts.size() - 1;
            });
            for (long day = from; day <= to && day < from + 7; day++) {
                counts.get(k)[weekday(day)] += (to - day) / 7 + 1;
            }
            from = next;
        }
        if (counts.size() > MAX) {
            throw new IllegalArgumentException("These classes have too many different dates to compare. "
                    + "Remove a course to continue.");
        }
        long[] dates = new long[8];
        for (long[] count : counts) {
            for (int d = 1; d <= 7; d++) dates[d] += count[d];
        }
        long scale = 1;
        for (int d = 1; d <= 7; d++) {
            if (dates[d] > 0) scale = scale / gcd(scale, dates[d]) * dates[d];
        }
        long[][] weights = new long[counts.size()][8];
        for (int k = 0; k < weights.length; k++) {
            for (int d = 1; d <= 7; d++) {
                if (dates[d] > 0) weights[k][d] = counts.get(k)[d] * (scale / dates[d]);
            }
        }
        var masks = new HashMap<Range,int[]>();
        for (Range range : ranges) masks.put(range, new int[8]);
        merged.forEach((active, k) -> active.stream()
                .forEach(bit -> masks.get(ranges.get(bit / 8))[bit % 8] |= 1 << k));
        return new Segments(weights, scale, masks);
    }

    private static long gcd(long a, long b) {
        return b == 0 ? a : gcd(b, a % b);
    }

    /** Monday is 1 and Sunday 7, as in meetings. */
    static int weekday(long epochDay) {
        return Math.floorMod(epochDay + 3, 7) + 1;
    }

    /** Bit d is set when a date from {@code from} to {@code to}, inclusive, falls on weekday d. */
    static int weekdays(long from, long to) {
        int days = 0;
        for (long day = from; day <= to && day < from + 7; day++) days |= 1 << weekday(day);
        return days;
    }

    /** Whether the meetings' date ranges share a date on their weekday. Null dates are unbounded. */
    static boolean shareDate(Meeting a, Meeting b) {
        if (a.starts() == null && b.starts() == null) return true;
        long from = Long.MIN_VALUE, to = Long.MAX_VALUE;
        for (Meeting m : List.of(a, b)) {
            if (m.starts() == null) continue;
            from = Math.max(from, m.starts().toEpochDay());
            to = Math.min(to, m.ends().toEpochDay());
        }
        return from <= to && (weekdays(from, to) >> a.day() & 1) != 0;
    }

    int count() {
        return weights.length;
    }

    /** The weight of the segment's dates on weekday {@code day}. */
    long weight(int segment, int day) {
        return weights[segment][day];
    }

    /**
     * The total weight of each weekday that occurs in the span: the least common multiple of the
     * numbers of its dates on each weekday, so every weight is a whole number.
     */
    long scale() {
        return scale;
    }

    /** Bit k is set when the meeting is active in segment k. */
    int active(Meeting m) {
        int[] days = m.starts() == null ? undated : masks.get(new Range(m.starts(), m.ends()));
        if (days == null) throw new IllegalArgumentException("Meeting dates were not listed");
        return days[m.day()];
    }

    /** The total weight of the meeting's weekday in the segments in which it is active. */
    long activeWeight(Meeting m) {
        long weight = 0;
        for (int mask = active(m); mask != 0; mask &= mask - 1) {
            weight += weights[Integer.numberOfTrailingZeros(mask)][m.day()];
        }
        return weight;
    }
}
