package dev.untplanner.schedule;

import dev.untplanner.catalog.Course.Meeting;

import java.time.LocalDate;
import java.util.*;

/**
 * A request's date span, split on every date when a listed meeting starts and on the day after
 * one ends, so each meeting runs through a whole segment or misses it. A meeting is active in a
 * segment when its dates contain the segment and its weekday occurs there. Undated meetings run
 * through the whole span. Segments in which the same meetings are active score alike for every
 * plan, so they are merged and their lengths added. Without a span there is one segment of length
 * one in which every weekday occurs, which keeps weekly scores.
 */
final class Segments {
    static final int MAX = 32;
    static final Segments WEEK = new Segments(new long[]{1},
            Map.of(new Range(null, null), new int[]{1, 1, 1, 1, 1, 1, 1, 1}));

    private record Range(LocalDate starts, LocalDate ends) {
        boolean contains(long from, long to) {
            return starts == null || starts.toEpochDay() <= from && to <= ends.toEpochDay();
        }
    }

    private final long[] lengths;
    private final long total;
    /** Per listed date range, bit k of entry d is set when its meetings on day d are active in segment k. */
    private final Map<Range,int[]> masks;
    private final int[] undated;

    private Segments(long[] lengths, Map<Range,int[]> masks) {
        this.lengths = lengths;
        this.masks = masks;
        undated = masks.get(new Range(null, null));
        total = Arrays.stream(lengths).sum();
    }

    /**
     * Splits the inclusive span from {@code starts} to {@code ends}. Null dates take the span from
     * the earliest dated meeting to the latest, and without dated meetings there is one weekly
     * segment. Every meeting later scored must be among {@code meetings}.
     */
    static Segments of(LocalDate starts, LocalDate ends, Collection<Meeting> meetings) {
        if (starts == null) {
            for (Meeting m : meetings) {
                if (m.starts() == null) continue;
                if (starts == null || m.starts().isBefore(starts)) starts = m.starts();
                if (ends == null || m.ends().isAfter(ends)) ends = m.ends();
            }
            if (starts == null) return WEEK;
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
        var lengths = new ArrayList<Long>();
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
                lengths.add(0L);
                return lengths.size() - 1;
            });
            lengths.set(k, lengths.get(k) + next - from);
            from = next;
        }
        if (lengths.size() > MAX) {
            throw new IllegalArgumentException("Too many different meeting date ranges. Remove a course to continue.");
        }
        var masks = new HashMap<Range,int[]>();
        for (Range range : ranges) masks.put(range, new int[8]);
        merged.forEach((active, k) -> active.stream()
                .forEach(bit -> masks.get(ranges.get(bit / 8))[bit % 8] |= 1 << k));
        return new Segments(lengths.stream().mapToLong(Long::longValue).toArray(), masks);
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
        return lengths.length;
    }

    long length(int segment) {
        return lengths[segment];
    }

    /** The span's length in days, which is the sum of the segment lengths. */
    long total() {
        return total;
    }

    /** Bit k is set when the meeting is active in segment k. */
    int active(Meeting m) {
        int[] days = m.starts() == null ? undated : masks.get(new Range(m.starts(), m.ends()));
        if (days == null) throw new IllegalArgumentException("Meeting dates were not listed");
        return days[m.day()];
    }

    /** The total length of the segments in which the meeting is active. */
    long activeLength(Meeting m) {
        long days = 0;
        for (int mask = active(m); mask != 0; mask &= mask - 1) days += lengths[Integer.numberOfTrailingZeros(mask)];
        return days;
    }
}
