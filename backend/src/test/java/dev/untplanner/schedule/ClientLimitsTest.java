package dev.untplanner.schedule;

import dev.untplanner.ClientLimits;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.web.ErrorResponseException;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.function.Supplier;

import static dev.untplanner.schedule.SchedulerTest.*;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ClientLimitsTest {
    private static final long SECOND = 1_000_000_000L;

    @Test
    void refillsTheBurstAtTheConfiguredRate() {
        long[] now = {-5 * SECOND};
        var limits = new ClientLimits(3, SECOND, 5, 10, () -> now[0]);
        for (int i = 0; i < 3; i++) {
            assertThat(limits.acquire("a")).isZero();
            limits.release("a");
        }
        assertThat(limits.acquire("a")).isEqualTo(1);
        assertThat(limits.acquire("b")).isZero();
        now[0] += SECOND - 1;
        assertThat(limits.acquire("a")).isEqualTo(1);
        now[0] += 1;
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isEqualTo(1);
        now[0] += 10 * SECOND;
        for (int i = 0; i < 3; i++) assertThat(limits.acquire("c")).isZero();
        assertThat(limits.acquire("c")).isEqualTo(1);
    }

    @Test
    void chargesExtraTokensToTheClient() {
        long[] now = {0};
        var limits = new ClientLimits(3, SECOND, 5, 10, () -> now[0]);
        assertThat(limits.acquire("a")).isZero();
        limits.release("a");
        limits.charge("a", 0);
        assertThat(limits.acquire("a")).isZero();
        limits.release("a");
        limits.charge("a", 1);
        assertThat(limits.acquire("a")).isEqualTo(1);
        now[0] += SECOND;
        assertThat(limits.acquire("a")).isZero();
        limits.charge("a", 20);
        assertThat(limits.acquire("a")).isEqualTo(21);
        assertThat(limits.acquire("b")).isZero();
        // A bucket forgotten or refilled since admission starts the charge from now.
        now[0] += 100 * SECOND;
        limits.charge("a", 4);
        assertThat(limits.acquire("a")).isEqualTo(2);
        limits.charge("new", 2);
        assertThat(limits.acquire("new")).isZero();
        assertThat(limits.acquire("new")).isEqualTo(1);
    }

    @Test
    void capsRequestsInFlightPerClient() {
        var limits = new ClientLimits(10, 1, 2, 10, () -> 0);
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isEqualTo(1);
        assertThat(limits.acquire("b")).isZero();
        limits.release("a");
        assertThat(limits.acquire("a")).isZero();
    }

    @Test
    void waitsForTheClientsRequestsInFlight() throws Exception {
        var limits = new ClientLimits(2, 3600 * SECOND, 1, 10, () -> 0);
        assertThat(limits.acquire("a")).isZero();
        var waiter = new FutureTask<>(() -> limits.acquire("a", 10 * SECOND));
        var thread = new Thread(waiter);
        thread.start();
        while (thread.getState() != Thread.State.TIMED_WAITING && !waiter.isDone()) Thread.onSpinWait();
        assertThat(waiter.isDone()).isFalse();
        // As many requests per client may wait as may run, and further ones are refused at once.
        long refused = System.nanoTime();
        assertThat(limits.acquire("a", 10 * SECOND)).isEqualTo(1);
        assertThat(Duration.ofNanos(System.nanoTime() - refused)).isLessThan(Duration.ofSeconds(1));
        assertThat(limits.acquire("b")).isZero();
        limits.release("a");
        assertThat(waiter.get(10, SECONDS)).isZero();
        // A wait that ends first refuses the request without taking a token.
        long waiting = System.nanoTime();
        assertThat(limits.acquire("a", 100_000_000)).isEqualTo(1);
        assertThat(Duration.ofNanos(System.nanoTime() - waiting)).isGreaterThanOrEqualTo(Duration.ofMillis(100));
        limits.release("a");
        assertThat(limits.acquire("a")).isEqualTo(3600);
        assertThat(limits.acquire("c", 10 * SECOND)).isZero();
    }

    @Test
    void waitsThatEndWithoutAdmissionGiveBackTheirPlaces() throws Exception {
        var limits = new ClientLimits(100, 1, 1, 10, () -> 0);
        assertThat(limits.acquire("a")).isZero();
        for (int i = 0; i < 3; i++) assertThat(limits.acquire("a", 10_000_000)).isEqualTo(1);
        var interrupted = new FutureTask<>(() -> limits.acquire("a", 10 * SECOND));
        var thread = new Thread(interrupted);
        thread.start();
        while (thread.getState() != Thread.State.TIMED_WAITING && !interrupted.isDone()) Thread.onSpinWait();
        thread.interrupt();
        assertThat(interrupted.get(10, SECONDS)).isEqualTo(1);
        // The client's one waiting place is free again, so a later request waits for the one in flight.
        var later = new FutureTask<>(() -> limits.acquire("a", 10 * SECOND));
        thread = new Thread(later);
        thread.start();
        while (thread.getState() != Thread.State.TIMED_WAITING && !later.isDone()) Thread.onSpinWait();
        assertThat(later.isDone()).isFalse();
        limits.release("a");
        assertThat(later.get(10, SECONDS)).isZero();
    }

    @Test
    void peeksWithoutTakingATokenOrAWaitingPlace() throws Exception {
        long[] now = {0};
        var limits = new ClientLimits(2, SECOND, 1, 10, () -> now[0]);
        assertThat(limits.peek("a")).isZero();
        assertThat(limits.acquire("a")).isZero();
        // A request over the limit in flight would wait, so it is not refused yet.
        assertThat(limits.peek("a")).isZero();
        var waiter = new FutureTask<>(() -> limits.acquire("a", 10 * SECOND));
        var thread = new Thread(waiter);
        thread.start();
        while (thread.getState() != Thread.State.TIMED_WAITING && !waiter.isDone()) Thread.onSpinWait();
        assertThat(limits.peek("a")).isEqualTo(1);
        assertThat(limits.peek("b")).isZero();
        limits.release("a");
        assertThat(waiter.get(10, SECONDS)).isZero();
        limits.release("a");
        assertThat(limits.peek("a")).isEqualTo(1);
        limits.charge("a", 3);
        assertThat(limits.peek("a")).isEqualTo(4).isEqualTo(limits.acquire("a"));
        now[0] += 4 * SECOND;
        assertThat(limits.peek("a")).isZero();
        assertThat(limits.peek("a")).isZero();
        assertThat(limits.acquire("a")).isZero();
    }

    @Test
    void chargesSaturateInsteadOfOverflowing() {
        long hour = 3600 * SECOND;
        var limits = new ClientLimits(60, hour, 3, 10, () -> 0);
        assertThat(limits.acquire("a")).isZero();
        limits.release("a");
        // An hour-long search charged at one token per millisecond would owe over a billion years.
        limits.charge("a", 3_600_000);
        long seventyYears = 70 * 365 * 86_400L;
        assertThat(limits.acquire("a")).isGreaterThan(seventyYears).isEqualTo(limits.peek("a"));
        limits.charge("a", Long.MAX_VALUE);
        assertThat(limits.acquire("a")).isGreaterThan(seventyYears);
    }

    @Test
    void remembersOnlyRecentClients() {
        var limits = new ClientLimits(1, 60 * SECOND, 1, 2, () -> 0);
        assertThat(limits.acquire("a")).isZero();
        limits.release("a");
        assertThat(limits.acquire("a")).isEqualTo(60);
        assertThat(limits.acquire("b")).isZero();
        assertThat(limits.acquire("c")).isZero();
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("c")).isEqualTo(1);
    }

    @Test
    void forgettingABucketKeepsItsRequestsInFlight() {
        var limits = new ClientLimits(10, 1, 2, 1, () -> 0);
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("b")).isZero();
        assertThat(limits.acquire("a")).isEqualTo(1);
        limits.release("a");
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isEqualTo(1);
        limits.release("a");
        limits.release("a");
        limits.release("a");
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isZero();
        assertThat(limits.acquire("a")).isEqualTo(1);
    }

    @Test
    void takesTokensWithoutCountingRequestsInFlight() {
        long[] now = {0};
        var limits = new ClientLimits(3, SECOND, 10, () -> now[0]);
        for (int i = 0; i < 3; i++) assertThat(limits.take("a")).isZero();
        // A refused request takes no token, so the next one is due a second after the burst.
        assertThat(limits.take("a")).isEqualTo(1);
        assertThat(limits.take("a")).isEqualTo(1);
        assertThat(limits.take("b")).isZero();
        now[0] += SECOND - 1;
        assertThat(limits.take("a")).isEqualTo(1);
        now[0] += 1;
        assertThat(limits.take("a")).isZero();
        assertThat(limits.take("a")).isEqualTo(1);
        now[0] += 3 * SECOND;
        for (int i = 0; i < 3; i++) assertThat(limits.take("a")).isZero();
        assertThat(limits.take("a")).isEqualTo(1);
        // Tokens and admissions draw on one bucket.
        var both = new ClientLimits(2, 60 * SECOND, 1, 10, () -> 0);
        assertThat(both.acquire("a")).isZero();
        assertThat(both.take("a")).isZero();
        both.release("a");
        assertThat(both.acquire("a")).isEqualTo(60);
        assertThat(both.take("a")).isEqualTo(60);
    }

    @Test
    void roundsTheLongestWaitUpWithoutOverflowing() {
        // The clock is arbitrary, so the bucket's due time wraps past the largest long.
        var limits = new ClientLimits(1, Long.MAX_VALUE, 10, () -> 123);
        assertThat(limits.take("a")).isZero();
        assertThat(limits.take("a")).isEqualTo(9_223_372_037L);
        assertThat(limits.take("a")).isEqualTo(9_223_372_037L);
        assertThat(limits.take("b")).isZero();
    }

    @Test
    void takingForgetsAllButTheMostRecentClients() {
        var limits = new ClientLimits(1, 60 * SECOND, 2, () -> 0);
        assertThat(limits.take("a")).isZero();
        assertThat(limits.take("a")).isEqualTo(60);
        assertThat(limits.take("b")).isZero();
        assertThat(limits.take("c")).isZero();
        assertThat(limits.take("a")).isZero();
        assertThat(limits.take("c")).isEqualTo(60);
    }

    @Test
    void refusalsCarryTheirWaitInRetryAfter() {
        assertBusy(() -> {
            throw ClientLimits.busy("Too many requests from this address.", 7);
        }, "Too many requests from this address.", 7);
    }

    @Test
    void groupsIpv6ClientsByNetwork() {
        assertThat(ClientLimits.key("2001:db8:a:b:1:2:3:4")).isEqualTo("20010db8000a000b/64")
                .isEqualTo(ClientLimits.key("2001:DB8:A:B::FFFF"));
        assertThat(ClientLimits.key("2001:db8:a:c::1")).isEqualTo("20010db8000a000c/64");
        assertThat(ClientLimits.key("0:0:0:0:0:0:0:1")).isEqualTo("0000000000000000/64");
        assertThat(ClientLimits.key("::ffff:198.51.100.7")).isEqualTo("198.51.100.7");
        assertThat(ClientLimits.key("198.51.100.7")).isEqualTo("198.51.100.7");
        // A 6to4 network belongs to the IPv4 address it embeds, and so does each of its /64s.
        for (var sixToFour : List.of("2002:c633:6407::1", "2002:C633:6407:5:6:7:8:9")) {
            assertThat(ClientLimits.key(sixToFour)).isEqualTo("198.51.100.7");
        }
        assertThat(SolverSlots.pool(ClientLimits.key("2002:c633:6408::1"))).isEqualTo("198.51.100/24");
        assertThat(ClientLimits.key("2003:c633:6407::1")).isEqualTo("2003c63364070000/64");
        for (String other : List.of("fe80::1%en0", "2001:db8::g", "1:2:3", "", "a")) {
            assertThat(ClientLimits.key(other)).isEqualTo(other);
        }
    }

    @Test
    void oneClientCannotHoldEverySolverSlot() throws Exception {
        var controller = new ScheduleController(null, 30, Duration.ofMillis(250), 2, 4096, 4, Duration.ofMillis(200),
                Duration.ofSeconds(1), Duration.ofMillis(50), 64);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(4);
        Supplier<Offerings.Term> slow = () -> {
            started.countDown();
            try {
                release.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        };
        var pool = Executors.newFixedThreadPool(4);
        try {
            var running = List.of("2001:db8:0:1::a","2001:db8:0:1::b","b","c").stream()
                    .map(client -> pool.submit(() -> controller.schedule(client,slow,1,defaults(),1))).toList();
            assertThat(started.await(10, SECONDS)).isTrue();
            assertBusy(() -> controller.schedule("2001:db8:0:1:ffff::c",slow,1,defaults(),1),"Too many schedule requests");
            assertBusy(() -> controller.schedule("d",slow,1,defaults(),1),"Scheduling is busy");
            release.countDown();
            for (Future<Scheduler.Result> result : running) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
            assertThat(controller.schedule("d",slow,1,defaults(),1).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void chargedAddressesLeaveOneSlotFree() throws Exception {
        var controller = new ScheduleController(null, 100, Duration.ofHours(1), 1, 4096, 2, Duration.ofMillis(200),
                Duration.ofMillis(100), Duration.ofMillis(10), 64);
        var crafted = SearchLimitsTest.crafted(20, 12, true);
        Supplier<Offerings.Term> costly = () -> new Offerings.Term(crafted.courses(),null,null);
        Supplier<Offerings.Term> one = () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        for (var client : List.of("a", "b")) {
            assertThat(controller.schedule(client,costly,10,crafted.preferences(),crafted.limit()).truncated()).isTrue();
        }
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(1);
        Supplier<Offerings.Term> slow = () -> {
            started.countDown();
            try {
                release.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return one.get();
        };
        var pool = Executors.newSingleThreadExecutor();
        try {
            var running = pool.submit(() -> controller.schedule("a",slow,1,defaults(),1));
            assertThat(started.await(10, SECONDS)).isTrue();
            // "b" was charged for its search, and "a" holds the slot that charged addresses share.
            assertBusy(() -> controller.schedule("b",one,1,defaults(),1),"Scheduling is busy");
            assertThat(controller.schedule("c",one,1,defaults(),1).plans()).hasSize(1);
            release.countDown();
            assertThat(running.get(10, SECONDS).plans()).hasSize(1);
            assertThat(controller.schedule("b",one,1,defaults(),1).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    static void assertBusy(Runnable call, String detail) {
        assertBusy(call,detail,1);
    }

    static void assertBusy(Runnable call, String detail, long seconds) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ErrorResponseException.class, error -> {
            assertThat(error.getStatusCode().value()).isEqualTo(429);
            assertThat(error.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo(String.valueOf(seconds));
            assertThat(error.getBody().getDetail()).contains(detail);
        });
    }
}
