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
 * shared. The last is reserved for clients whose networks were not charged within the last
 * minute, and a search that only finds it free runs for at most one charge unit, so it soon
 * frees again whoever holds it. Requests waiting for a slot take one in the order they arrived.
 * At most one less than the slots of them may come from charged networks, and at most
 * {@code pooled} from uncharged clients in one {@link #pool}. Further ones are refused at once.
 *
 * <p>Search time is summed per client, and each whole unit the sum passes costs the client a
 * token. Separately, each search adds its time to a load kept for the client and, for an IPv6
 * /64, for its /56 and /48, so a subscriber cannot escape a charge by moving to another /64. A
 * load drains continuously by its network's {@link #ALLOWANCE} in units every
 * {@link #DRAIN_NANOS}, and whenever it reaches that many units its network counts as charged
 * for {@link #CHARGED_NANOS}. A single search of a whole unit therefore charges its client,
 * while searches that keep below the drain never do. Only the most recently used sums, loads
 * and charges are remembered. Waits run on the system clock; the supplied clock times charges.
 */
final class SolverSlots {
    enum Slot { SHARED, RESERVED }

    static final long CHARGED_NANOS = 60_000_000_000L, DRAIN_NANOS = 2_000_000_000L;
    /** Units of load a client, its /56 and its /48 may carry, and drain every {@link #DRAIN_NANOS}. */
    static final List<Integer> ALLOWANCE = List.of(1, 2, 4);
    private static final Pattern IPV4 = Pattern.compile("\\d{1,3}(\\.\\d{1,3}){3}");
    private final int shared, pooled;
    private final long unit;
    private final LongSupplier clock;
    /** Search time below a whole unit per client, and the time of the last charge per network. */
    private final Map<String,Long> unspent, charged;
    /** Per network, its load and when that was last updated. */
    private final Map<String,long[]> load;
    /** Requests waiting for a slot, in the order they arrived. */
    private final List<Waiter> queue = new ArrayList<>();
    /** Uncharged requests waiting for a slot, per pool. */
    private final Map<String,Integer> pools = new HashMap<>();
    private int sharedBusy, chargedWaiting;
    private boolean reservedBusy;

    /** A request waiting for a slot, and whether its client was charged when it last checked. */
    private static final class Waiter {
        final String pool;
        boolean limited;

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
    }

    private static <V> Map<String,V> recent(int tracked) {
        return new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String,V> eldest) {
                return size() > tracked;
            }
        };
    }

    /** The client and, for an IPv6 /64 as {@link ClientLimits#key} names it, its /56 and /48. */
    static List<String> networks(String client) {
        if (client.length() != 19 || !client.endsWith("/64")) return List.of(client);
        return List.of(client, client.substring(0, 14) + "/56", client.substring(0, 12) + "/48");
    }

    /**
     * The IPv4 /24 or IPv6 /48 whose uncharged requests share waiting places, or the client
     * itself if it is neither.
     */
    static String pool(String client) {
        if (IPV4.matcher(client).matches()) return client.substring(0, client.lastIndexOf('.')) + "/24";
        return networks(client).getLast();
    }

    /**
     * Takes a slot, waiting until {@code deadline} on {@link System#nanoTime()} if none is free,
     * or returns null. Waiting requests take slots in the order they arrived, the reserved slot
     * going to the first uncharged one. Whether the client is charged is checked again whenever
     * it could take a slot. A request whose network was charged or cleared while it waited keeps
     * its place.
     */
    synchronized Slot acquire(String client, long deadline) {
        var request = new Waiter(pool(client));
        boolean queued = false;
        try {
            while (true) {
                boolean limited = charged(client);
                if (queued && limited != request.limited) {
                    count(request, -1);
                    request.limited = limited;
                    count(request, 1);
                    // A slot this request could have taken may now go to one behind it.
                    wake();
                }
                request.limited = limited;
                Slot slot = take(request, queued);
                if (slot != null) return slot;
                if (!queued) {
                    if (!mayWait(limited, request.pool)) return null;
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

    /** Takes a free slot unless an earlier waiting request may take it. */
    private Slot take(Waiter request, boolean queued) {
        if (sharedBusy < shared && (queue.isEmpty() || queued && queue.getFirst() == request)) {
            sharedBusy++;
            return Slot.SHARED;
        }
        if (request.limited || reservedBusy) return null;
        for (Waiter earlier : queue) {
            if (earlier == request) break;
            if (!earlier.limited) return null;
        }
        reservedBusy = true;
        return Slot.RESERVED;
    }

    private boolean mayWait(boolean limited, String pool) {
        return limited ? chargedWaiting < shared : pools.getOrDefault(pool, 0) < pooled;
    }

    /** Adds a waiting request to the count of charged requests or of its pool, or takes it away. */
    private void count(Waiter request, int change) {
        if (request.limited) {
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
     * Adds a search's time to the client's sum and to the loads of the client and its networks,
     * and returns how many whole units the client's sum passed, the tokens to charge it.
     */
    synchronized long charge(String client, long nanos) {
        long now = clock.getAsLong(), spent = Math.max(0, nanos), prior = unspent.getOrDefault(client, 0L);
        long sum = spent > Long.MAX_VALUE - prior ? Long.MAX_VALUE : prior + spent;
        unspent.put(client, sum % unit);
        var networks = networks(client);
        for (int i = 0; i < networks.size(); i++) {
            String network = networks.get(i);
            long allowance = ALLOWANCE.get(i);
            long threshold = unit > Long.MAX_VALUE / allowance ? Long.MAX_VALUE : allowance * unit;
            long[] last = load.get(network);
            long level = 0;
            if (last != null) {
                double drained = (double) Math.max(0, now - last[1]) / DRAIN_NANOS * threshold;
                level = (long) Math.max(0, last[0] - drained);
            }
            level = level > Long.MAX_VALUE - spent ? Long.MAX_VALUE : level + spent;
            load.put(network, new long[] {level, now});
            if (level >= threshold) charged.put(network, now);
        }
        return sum / unit;
    }

    /** Whether the client or one of its networks was charged within the last {@link #CHARGED_NANOS}. */
    synchronized boolean charged(String client) {
        long now = clock.getAsLong();
        for (String network : networks(client)) {
            Long last = charged.get(network);
            if (last != null && now - last < CHARGED_NANOS) return true;
        }
        return false;
    }
}
