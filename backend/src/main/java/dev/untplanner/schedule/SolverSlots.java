package dev.untplanner.schedule;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;

/**
 * Solver slots shared by all clients, and the search time charged to them. All slots but one are
 * shared. The last is reserved for clients whose networks were not charged within the last minute,
 * and a search that only finds it free runs for at most one charge unit, so it soon frees again
 * whoever holds it. Requests waiting for a slot take one in the order they arrived, except that the
 * reserved slot goes first to clients whose networks are not flagged. At most one less than the
 * slots of them may have come from charged networks, and at most {@code pooled} from uncharged
 * clients in one {@link #pool}, counting each as it was when it began to wait, so that a client
 * charged or cleared while it waits cannot make room for more. Further ones are refused at once.
 *
 * <p>Search time is summed per client, and each whole unit the sum passes costs the client a
 * token. A search of a whole unit charges its client for {@link #CHARGED_NANOS}. Each search
 * also adds its time to a load kept for the client, which drains continuously by
 * {@link #ALLOWANCE} units every {@link #DRAIN_NANOS} and charges the client whenever it
 * reaches that many units. With the default limits, that drain is about as much search time
 * as a client's tokens allow for searches below a unit, so such searches charge it only in a
 * burst. An IPv6 /48 counts as charged while {@link #NEIGHBOURS} of its /64 clients have been
 * charged within that time, so a subscriber that moves between /64s gains only that many
 * uncharged searches a minute, while fewer /64s, or any number that are not charged, cannot
 * charge the others. While {@link #FLAGGING} of them have been, the /48 is flagged, and its
 * uncharged clients take the reserved slot only when no uncharged client outside a flagged /48
 * waits for it, so that such a subscriber's searches there give way to everyone else's. Only the
 * most recently used sums, loads and charges are remembered. Waits run on the system clock; the
 * supplied clock times charges.
 */
final class SolverSlots {
    enum Slot { SHARED, RESERVED }

    /** Whether a client may take the reserved slot, and before whom. */
    enum Standing { CLEAR, FLAGGED, CHARGED }

    static final long CHARGED_NANOS = 60_000_000_000L, DRAIN_NANOS = 2_000_000_000L;
    /** Units of load a client may carry, and drains every {@link #DRAIN_NANOS}. */
    static final int ALLOWANCE = 4;
    /**
     * How many charged /64 clients flag their /48, and how many charge it. A /56 is not counted
     * apart, because some providers give one subscriber a /56 and others give a /60 or a /64 to
     * each of many.
     */
    static final int FLAGGING = 4, NEIGHBOURS = 16;
    private static final Pattern IPV4 = Pattern.compile("\\d{1,3}(\\.\\d{1,3}){3}");
    private final int shared, pooled;
    private final long unit;
    private final LongSupplier clock;
    /** Per client, search time below a whole unit and the time of its last charge. */
    private final Map<String,Long> unspent, charged;
    /** Per client, its load and when that was last updated. */
    private final Map<String,long[]> load;
    /** Per IPv6 /48, its most recently charged /64 clients and when, oldest first. */
    private final Map<String,LinkedHashMap<String,Long>> neighbours;
    /** Requests waiting for a slot, in the order they arrived. */
    private final List<Waiter> queue = new ArrayList<>();
    /** Uncharged requests waiting for a slot, per pool. */
    private final Map<String,Integer> pools = new HashMap<>();
    private int sharedBusy, chargedWaiting;
    private boolean reservedBusy;

    /**
     * A request waiting for a slot, its client's standing when it last checked, and whether it
     * counts among the charged requests waiting, as it was when it began to wait.
     */
    private static final class Waiter {
        final String pool;
        Standing standing;
        boolean countedCharged;

        Waiter(String pool) {
            this.pool = pool;
        }
    }

    SolverSlots(int slots, int pooled, long unitNanos, int tracked, LongSupplier clock) {
        shared = slots - 1;
        this.pooled = pooled;
        unit = unitNanos;
        this.clock = clock;
        unspent = recent(tracked);
        charged = recent(tracked);
        load = recent(tracked);
        neighbours = recent(tracked);
    }

    private static <V> Map<String,V> recent(int tracked) {
        return new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String,V> eldest) {
                return size() > tracked;
            }
        };
    }

    /** The /48 of an IPv6 /64 client as {@link ClientLimits#key} names it, or null. */
    static String network(String client) {
        return client.length() == 19 && client.endsWith("/64") ? client.substring(0, 12) + "/48" : null;
    }

    /**
     * The IPv4 /24 or IPv6 /48 whose uncharged requests share waiting places, or the client
     * itself if it is neither.
     */
    static String pool(String client) {
        if (IPV4.matcher(client).matches()) return client.substring(0, client.lastIndexOf('.')) + "/24";
        String network = network(client);
        return network != null ? network : client;
    }

    /**
     * Takes a slot, waiting until {@code deadline} on {@link System#nanoTime()} if none is free,
     * or returns null. Waiting requests take slots in the order they arrived, the reserved slot
     * going to the first uncharged one whose network is not flagged, or else to the first
     * uncharged one. The client's standing is checked again whenever it could take a slot. A
     * request whose network was charged or cleared while it waited keeps its place, and its count
     * among the charged requests or its pool's.
     */
    synchronized Slot acquire(String client, long deadline) {
        var request = new Waiter(pool(client));
        boolean queued = false;
        try {
            while (true) {
                var standing = standing(client);
                // A slot this request could have taken may now go to one behind it.
                if (queued && standing != request.standing) wake();
                request.standing = standing;
                Slot slot = take(request, queued);
                if (slot != null) return slot;
                if (!queued) {
                    boolean limited = standing == Standing.CHARGED;
                    if (!mayWait(limited, request.pool)) return null;
                    request.countedCharged = limited;
                    queue.add(request);
                    count(request, 1);
                    queued = true;
                }
                long left = deadline - System.nanoTime();
                if (left <= 0) return null;
                TimeUnit.NANOSECONDS.timedWait(this, left);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } finally {
            if (queued) leave(request);
        }
    }

    /** Whether a request from the client would now take a slot or wait for one. */
    synchronized boolean admits(String client) {
        boolean limited = charged(client);
        return sharedBusy < shared || !limited && !reservedBusy || mayWait(limited, pool(client));
    }

    /**
     * Takes a free slot unless a waiting request goes first: for a shared slot, an earlier one,
     * and for the reserved slot, an earlier one in the same standing or any in a better one.
     */
    private Slot take(Waiter request, boolean queued) {
        if (sharedBusy < shared && (queue.isEmpty() || queued && queue.getFirst() == request)) {
            sharedBusy++;
            return Slot.SHARED;
        }
        if (request.standing == Standing.CHARGED || reservedBusy) return null;
        boolean earlier = true;
        for (Waiter other : queue) {
            if (other == request) {
                earlier = false;
            } else {
                int order = other.standing.compareTo(request.standing);
                if (order < 0 || order == 0 && earlier) return null;
            }
        }
        reservedBusy = true;
        return Slot.RESERVED;
    }

    private boolean mayWait(boolean limited, String pool) {
        return limited ? chargedWaiting < shared : pools.getOrDefault(pool, 0) < pooled;
    }

    /**
     * Adds a waiting request to the count of charged requests or of its pool, as it was when it
     * began to wait, or takes it away.
     */
    private void count(Waiter request, int change) {
        if (request.countedCharged) {
            chargedWaiting += change;
        } else {
            pools.merge(request.pool, change, Integer::sum);
            pools.remove(request.pool, 0);
        }
    }

    /** Removes a waiting request, and wakes the others in case one of them may now take a free slot. */
    private void leave(Waiter request) {
        queue.remove(request);
        count(request, -1);
        wake();
    }

    private void wake() {
        if (sharedBusy < shared || !reservedBusy) notifyAll();
    }

    synchronized void release(Slot slot) {
        if (slot == Slot.SHARED) {
            sharedBusy--;
        } else {
            reservedBusy = false;
        }
        notifyAll();
    }

    /**
     * Adds a search's time to the client's sum and load, charges the client if the search took a
     * whole unit or the load reached its allowance, and returns how many whole units the sum
     * passed, the tokens to charge it.
     */
    synchronized long charge(String client, long nanos) {
        long now = clock.getAsLong(), spent = Math.max(0, nanos), prior = unspent.getOrDefault(client, 0L);
        long sum = spent > Long.MAX_VALUE - prior ? Long.MAX_VALUE : prior + spent;
        unspent.put(client, sum % unit);
        long threshold = unit > Long.MAX_VALUE / ALLOWANCE ? Long.MAX_VALUE : ALLOWANCE * unit;
        long[] last = load.get(client);
        long level = 0;
        if (last != null) {
            double drained = (double) Math.max(0, now - last[1]) / DRAIN_NANOS * threshold;
            level = (long) Math.max(0, last[0] - drained);
        }
        level = level > Long.MAX_VALUE - spent ? Long.MAX_VALUE : level + spent;
        load.put(client, new long[] {level, now});
        if (spent >= unit || level >= threshold) mark(client, now);
        return sum / unit;
    }

    /** Charges the client, and counts it among the recently charged /64s of its /48. */
    private void mark(String client, long now) {
        charged.put(client, now);
        String network = network(client);
        if (network == null) return;
        var recent = neighbours.computeIfAbsent(network, key -> new LinkedHashMap<>());
        recent.remove(client);
        recent.put(client, now);
        if (recent.size() > NEIGHBOURS) recent.pollFirstEntry();
    }

    /**
     * Whether the client was charged within the last {@link #CHARGED_NANOS}, or enough /64s of
     * its /48 were.
     */
    synchronized boolean charged(String client) {
        return standing(client) == Standing.CHARGED;
    }

    /**
     * Charged if the client or {@link #NEIGHBOURS} /64s of its /48 were charged within the last
     * {@link #CHARGED_NANOS}, flagged if {@link #FLAGGING} of them were, and clear otherwise.
     */
    synchronized Standing standing(String client) {
        long now = clock.getAsLong();
        Long last = charged.get(client);
        if (last != null && now - last < CHARGED_NANOS) return Standing.CHARGED;
        String network = network(client);
        var recent = network == null ? null : neighbours.get(network);
        int count = 0;
        if (recent != null) for (long at : recent.values()) if (now - at < CHARGED_NANOS) count++;
        return count >= NEIGHBOURS ? Standing.CHARGED : count >= FLAGGING ? Standing.FLAGGED : Standing.CLEAR;
    }
}
