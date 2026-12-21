package dev.untplanner.schedule;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

/**
 * Solver slots shared by all clients, and the search time charged to them. All slots but one are
 * shared. The last is reserved for clients whose networks were not charged within the last
 * minute, and a search that only finds it free runs for at most one charge unit, so it soon
 * frees again whoever holds it. As many requests may wait for a slot as there are slots, all
 * but one of them from charged networks, and further ones are refused at once.
 *
 * <p>Search time is summed per client and, for an IPv6 /64, per enclosing /56 and /48, so a
 * subscriber cannot escape a charge by moving to another /64. Whenever a sum passes another
 * whole unit, its network counts as charged for {@link #CHARGED_NANOS}. Only the most recently
 * used sums and charges are remembered. Waits run on the system clock; the supplied clock times
 * charges.
 */
final class SolverSlots {
    enum Slot { SHARED, RESERVED }

    static final long CHARGED_NANOS = 60_000_000_000L;
    private final int shared;
    private final long unit;
    private final LongSupplier clock;
    /** Search time below a whole unit, and the time of the last charge, per client or network. */
    private final Map<String,Long> unspent, charged;
    private int sharedBusy, waiting, chargedWaiting;
    private boolean reservedBusy;

    SolverSlots(int slots, long unitNanos, int tracked, LongSupplier clock) {
        shared = slots - 1;
        unit = unitNanos;
        this.clock = clock;
        unspent = recent(tracked);
        charged = recent(tracked);
    }

    private static Map<String,Long> recent(int tracked) {
        return new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String,Long> eldest) {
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
     * Takes a slot, waiting until {@code deadline} on {@link System#nanoTime()} if none is free,
     * or returns null.
     */
    synchronized Slot acquire(String client, long deadline) {
        boolean limited = charged(client);
        Slot slot = take(limited);
        if (slot != null || !mayWait(limited)) return slot;
        waiting++;
        if (limited) chargedWaiting++;
        try {
            while (slot == null) {
                long left = deadline - System.nanoTime();
                if (left <= 0) return null;
                TimeUnit.NANOSECONDS.timedWait(this, left);
                slot = take(limited);
            }
            return slot;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } finally {
            waiting--;
            if (limited) chargedWaiting--;
        }
    }

    /** Whether a request from the client would now take a slot or wait for one. */
    synchronized boolean admits(String client) {
        boolean limited = charged(client);
        return sharedBusy < shared || !limited && !reservedBusy || mayWait(limited);
    }

    private Slot take(boolean limited) {
        if (sharedBusy < shared) {
            sharedBusy++;
            return Slot.SHARED;
        }
        if (limited || reservedBusy) return null;
        reservedBusy = true;
        return Slot.RESERVED;
    }

    private boolean mayWait(boolean limited) {
        return waiting <= shared && (!limited || chargedWaiting < shared);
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
     * Adds a search's time to the client and its networks, and returns how many whole units the
     * client's sum passed, the tokens to charge it.
     */
    synchronized long charge(String client, long nanos) {
        long now = clock.getAsLong(), tokens = 0;
        for (String network : networks(client)) {
            long sum = unspent.getOrDefault(network, 0L) + Math.max(0, nanos);
            if (sum >= unit) charged.put(network, now);
            unspent.put(network, sum % unit);
            if (network.equals(client)) tokens = sum / unit;
        }
        return tokens;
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
