package dev.untplanner.schedule;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.LongSupplier;

/**
 * Per-client admission: a token bucket kept as its next due time, plus a cap on requests in
 * flight. Only the most recently seen buckets are remembered, so memory stays bounded. Counts in
 * flight are never evicted and are bounded by the server's request threads.
 */
final class ClientLimits {
    private final int burst, concurrent;
    private final long interval;
    private final LongSupplier clock;
    private final Map<String,Long> due;
    private final Map<String,Integer> active = new HashMap<>();

    ClientLimits(int burst, long intervalNanos, int concurrent, int tracked, LongSupplier clock) {
        this.burst = burst;
        this.interval = intervalNanos;
        this.concurrent = concurrent;
        this.clock = clock;
        due = new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String,Long> eldest) {
                return size() > tracked;
            }
        };
    }

    /**
     * Groups IPv6 clients by /64, the smallest network usually assigned to one subscriber. Other
     * values are returned unchanged. Only hex digits, colons and dots are parsed, so this never
     * resolves a host name.
     */
    static String key(String address) {
        if (address.indexOf(':') < 0) return address;
        if (!address.chars().allMatch(c -> c == ':' || c == '.' || HexFormat.isHexDigit(c))) return address;
        try {
            var ip = InetAddress.getByName(address);
            return ip instanceof Inet6Address
                    ? HexFormat.of().formatHex(ip.getAddress(), 0, 8) + "/64" : ip.getHostAddress();
        } catch (UnknownHostException e) {
            return address;
        }
    }

    /** Admits a request and returns 0, or returns the whole seconds to wait before retrying. */
    synchronized long acquire(String client) {
        if (active.getOrDefault(client, 0) >= concurrent) return 1;
        long now = clock.getAsLong();
        Long last = due.get(client);
        long next = last != null && last - now > 0 ? last : now;
        long wait = next - now - (burst - 1) * interval;
        if (wait > 0) return (wait + 999_999_999) / 1_000_000_000;
        due.put(client, next + interval);
        active.merge(client, 1, Integer::sum);
        return 0;
    }

    /** Takes further tokens from the client's bucket, which may leave it owing more than its burst. */
    synchronized void charge(String client, long tokens) {
        if (tokens <= 0) return;
        long now = clock.getAsLong();
        due.compute(client, (key, last) -> (last != null && last - now > 0 ? last : now) + tokens * interval);
    }

    synchronized void release(String client) {
        active.computeIfPresent(client, (key, n) -> n > 1 ? n - 1 : null);
    }
}
