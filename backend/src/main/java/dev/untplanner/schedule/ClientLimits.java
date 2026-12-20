package dev.untplanner.schedule;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.LongSupplier;

/**
 * Per-client admission: a token bucket kept as its next due time, plus a cap on requests in
 * flight. Only the most recently seen clients are remembered, so memory stays bounded.
 */
final class ClientLimits {
    private static final class State {
        long due;
        int active;
    }

    private final int burst, concurrent;
    private final long interval;
    private final LongSupplier clock;
    private final Map<String,State> clients;

    ClientLimits(int burst, long intervalNanos, int concurrent, int tracked, LongSupplier clock) {
        this.burst = burst;
        this.interval = intervalNanos;
        this.concurrent = concurrent;
        this.clock = clock;
        clients = new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String,State> eldest) {
                return size() > tracked;
            }
        };
    }

    /** Admits a request and returns 0, or returns the whole seconds to wait before retrying. */
    synchronized long acquire(String client) {
        long now = clock.getAsLong();
        State state = clients.computeIfAbsent(client, key -> {
            var fresh = new State();
            fresh.due = now;
            return fresh;
        });
        if (state.active >= concurrent) return 1;
        long due = state.due - now > 0 ? state.due : now;
        long wait = due - now - (burst - 1) * interval;
        if (wait > 0) return (wait + 999_999_999) / 1_000_000_000;
        state.due = due + interval;
        state.active++;
        return 0;
    }

    synchronized void release(String client) {
        State state = clients.get(client);
        if (state != null && state.active > 0) state.active--;
    }
}
