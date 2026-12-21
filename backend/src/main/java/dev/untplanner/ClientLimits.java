package dev.untplanner;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

/**
 * Per-client admission: a token bucket kept as its next due time, plus a cap on requests in
 * flight for requests admitted through {@link #acquire}. Only the most recently seen buckets
 * are remembered, so memory stays bounded. Counts in flight and waiting are never evicted and
 * are bounded by the server's request threads. Waits run on the system clock; the supplied
 * clock times the buckets.
 */
public final class ClientLimits {
    /** The most a client can owe, about 73 years, so that due times never overflow. */
    private static final long MAX_OWED = Long.MAX_VALUE / 4;
    private final int burst, concurrent;
    private final long interval;
    private final LongSupplier clock;
    private final Map<String,Long> due;
    private final Map<String,Integer> active = new HashMap<>(), waiting = new HashMap<>();

    public ClientLimits(int burst, long intervalNanos, int concurrent, int tracked, LongSupplier clock) {
        this.burst = burst;
        this.interval = intervalNanos;
        this.concurrent = concurrent;
        this.clock = clock;
        due = recent(tracked);
    }

    /** Limits only the rate, for requests admitted through {@link #take}. */
    public ClientLimits(int burst, long intervalNanos, int tracked, LongSupplier clock) {
        this(burst, intervalNanos, Integer.MAX_VALUE, tracked, clock);
    }

    private static Map<String,Long> recent(int tracked) {
        return new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String,Long> eldest) {
                return size() > tracked;
            }
        };
    }

    /**
     * Groups IPv6 clients by /64, the smallest network usually assigned to one subscriber, and
     * names a 6to4 client, in 2002::/16, by the IPv4 address its network is derived from. Other
     * values are returned unchanged. Only hex digits, colons and dots are parsed, so this never
     * resolves a host name.
     */
    public static String key(String address) {
        if (address.indexOf(':') < 0) return address;
        if (!address.chars().allMatch(c -> c == ':' || c == '.' || HexFormat.isHexDigit(c))) return address;
        try {
            var ip = InetAddress.getByName(address);
            if (!(ip instanceof Inet6Address)) return ip.getHostAddress();
            byte[] bytes = ip.getAddress();
            if (bytes[0] == 0x20 && bytes[1] == 0x02) {
                return InetAddress.getByAddress(Arrays.copyOfRange(bytes, 2, 6)).getHostAddress();
            }
            return HexFormat.of().formatHex(bytes, 0, 8) + "/64";
        } catch (UnknownHostException e) {
            return address;
        }
    }

    /** Admits a request and returns 0, or returns the whole seconds to wait before retrying. */
    public long acquire(String client) {
        return acquire(client, 0);
    }

    /**
     * As above, but a request over its client's limit in flight first waits up to
     * {@code waitNanos} for one of them to finish. At most that limit of requests per client wait
     * at once, and further ones are refused at once.
     */
    public synchronized long acquire(String client, long waitNanos) {
        long deadline = System.nanoTime() + waitNanos;
        boolean queued = false;
        try {
            while (active.getOrDefault(client, 0) >= concurrent) {
                if (!queued) {
                    if (waiting.getOrDefault(client, 0) >= concurrent) return 1;
                    waiting.merge(client, 1, Integer::sum);
                    queued = true;
                }
                long left = deadline - System.nanoTime();
                if (left <= 0) return 1;
                TimeUnit.NANOSECONDS.timedWait(this, left);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return 1;
        } finally {
            if (queued) waiting.computeIfPresent(client, (key, n) -> n > 1 ? n - 1 : null);
        }
        long wait = take(client);
        if (wait == 0) active.merge(client, 1, Integer::sum);
        return wait;
    }

    /**
     * Takes one token from the client's bucket without counting a request in flight, and returns
     * 0, or returns the whole seconds until a token is free and takes none.
     */
    public synchronized long take(String client) {
        long now = clock.getAsLong();
        Long last = due.get(client);
        long next = last != null && last - now > 0 ? last : now;
        long wait = next - now - (burst - 1) * interval;
        if (wait > 0) return Math.ceilDiv(wait, 1_000_000_000L);
        due.put(client, next + interval);
        return 0;
    }

    /**
     * Returns what {@link #acquire(String, long)} would return at once without taking a token, or
     * 0 if the request would wait for one of the client's requests in flight.
     */
    public synchronized long peek(String client) {
        if (active.getOrDefault(client, 0) >= concurrent && waiting.getOrDefault(client, 0) >= concurrent) return 1;
        return Math.max(0, Math.ceilDiv(owed(client, clock.getAsLong()) - (burst - 1) * interval, 1_000_000_000L));
    }

    /** Nanoseconds until the client's bucket is full again. */
    private long owed(String client, long now) {
        Long last = due.get(client);
        return last != null && last - now > 0 ? last - now : 0;
    }

    /**
     * Takes further tokens from the client's bucket, which may leave it owing more than its burst,
     * up to {@link #MAX_OWED}.
     */
    public synchronized void charge(String client, long tokens) {
        if (tokens <= 0) return;
        long now = clock.getAsLong(), owed = owed(client, now);
        boolean saturated = tokens > (MAX_OWED - owed) / Math.max(1, interval);
        due.put(client, now + (saturated ? Math.max(owed, MAX_OWED) : owed + tokens * interval));
    }

    public synchronized void release(String client) {
        active.computeIfPresent(client, (key, n) -> n > 1 ? n - 1 : null);
        notifyAll();
    }

    /** A 429 problem response that asks the client to wait the given seconds. */
    public static ErrorResponseException busy(String detail, long seconds) {
        var error = new ErrorResponseException(HttpStatus.TOO_MANY_REQUESTS);
        error.setDetail(detail);
        error.getHeaders().set(HttpHeaders.RETRY_AFTER, String.valueOf(seconds));
        return error;
    }
}
