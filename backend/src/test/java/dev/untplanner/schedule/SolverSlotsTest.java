package dev.untplanner.schedule;

import dev.untplanner.ClientLimits;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import java.util.stream.IntStream;

import static dev.untplanner.schedule.ClientLimitsTest.assertBusy;
import static dev.untplanner.schedule.SchedulerTest.*;
import static dev.untplanner.schedule.SolverSlots.Slot.RESERVED;
import static dev.untplanner.schedule.SolverSlots.Slot.SHARED;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

@SpringBootTest(classes = ScheduleController.class, webEnvironment = SpringBootTest.WebEnvironment.NONE)
class SolverSlotsTest {
    private static final long MS = 1_000_000L, SECOND = 1000 * MS;
    private static final Supplier<Offerings.Term> ONE =
            () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
    @MockitoBean Offerings offerings;
    @Autowired ScheduleController controller;

    @Test
    void slotsFollowTheProcessorCountAndRequestsWaitBrieflyForOne() throws Exception {
        int slots = Math.max(2, Runtime.getRuntime().availableProcessors());
        int perClient = Math.min(3, slots - 1);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(slots);
        Supplier<Offerings.Term> one = () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        Supplier<Offerings.Term> slow = () -> {
            started.countDown();
            try {
                release.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return one.get();
        };
        var pool = Executors.newFixedThreadPool(slots);
        try {
            var running = IntStream.range(0, slots).mapToObj(i -> i < perClient ? "campus" : "other " + i)
                    .map(client -> pool.submit(() -> controller.schedule(client,slow,1,defaults(),1))).toList();
            assertThat(started.await(10, SECONDS)).isTrue();
            // Requests wait up to 200 ms for their address's earlier requests and for a slot.
            long waiting = System.nanoTime();
            assertBusy(() -> controller.schedule("campus",one,1,defaults(),1),"this address");
            assertThat(Duration.ofNanos(System.nanoTime() - waiting))
                    .isGreaterThanOrEqualTo(Duration.ofMillis(200)).isLessThan(Duration.ofSeconds(1));
            waiting = System.nanoTime();
            assertBusy(() -> controller.schedule("elsewhere",one,1,defaults(),1),"Scheduling is busy");
            assertThat(Duration.ofNanos(System.nanoTime() - waiting))
                    .isGreaterThanOrEqualTo(Duration.ofMillis(200)).isLessThan(Duration.ofSeconds(1));
            release.countDown();
            for (Future<Scheduler.Result> result : running) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void startupRequiresFewerRequestsPerAddressThanSlots() {
        var runner = new ApplicationContextRunner().withBean(Offerings.class, () -> mock(Offerings.class))
                .withInitializer(context -> context.getBeanFactory()
                        .setConversionService(ApplicationConversionService.getSharedInstance()))
                .withUserConfiguration(ScheduleController.class);
        runner.withPropertyValues("planner.schedule.solver-slots=2").run(context -> assertThat(context).hasNotFailed());
        runner.withPropertyValues("planner.schedule.solver-slots=2", "planner.schedule.client-concurrency=2")
                .run(context -> assertThat(context).getFailure().rootCause().hasMessage(
                        "planner.schedule.client-concurrency (2) must be at least 1 and below "
                                + "planner.schedule.solver-slots (2)"));
        runner.withPropertyValues("planner.schedule.solver-slots=1").run(context -> assertThat(context)
                .getFailure().rootCause().hasMessage("planner.schedule.solver-slots (1) must be at least 2"));
        runner.withPropertyValues("planner.schedule.client-burst=1", "planner.schedule.tracked-clients=1",
                "planner.schedule.client-interval=0s").run(context -> assertThat(context).hasNotFailed());
        runner.withPropertyValues("planner.schedule.client-interval=3650d").run(context -> assertThat(context)
                .getFailure().rootCause().hasMessage("planner.schedule.client-burst times "
                        + "planner.schedule.client-interval is too long"));
        runner.withPropertyValues("planner.schedule.client-burst=1", "planner.schedule.client-interval=106751d")
                .run(context -> assertThat(context).hasNotFailed());
        for (var invalid : List.of("planner.schedule.solver-slots=1", "planner.schedule.client-concurrency=0",
                "planner.schedule.time-limit=0s", "planner.schedule.token-solver-time=0s",
                "planner.schedule.slot-wait=-1ms", "planner.schedule.time-limit=300000d",
                "planner.schedule.slot-wait=300000d", "planner.schedule.token-solver-time=300000d",
                "planner.schedule.client-interval=300000d", "planner.schedule.client-burst=0",
                "planner.schedule.tracked-clients=0", "planner.schedule.client-interval=-1ms",
                "planner.schedule.client-interval=3650d")) {
            runner.withPropertyValues(invalid).run(context -> assertThat(context).as(invalid).getFailure().rootCause()
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining(invalid.substring(0, invalid.indexOf('='))));
        }
    }

    @Test
    void searchTimeAddsUpToWholeUnitsThatChargeANetworkForAMinute() {
        long[] now = {0};
        var slots = new SolverSlots(2, 50 * MS, 2, () -> now[0]);
        assertThat(slots.charged("a")).isFalse();
        assertThat(slots.charge("a", 0)).isZero();
        assertThat(slots.charge("a", 30 * MS)).isZero();
        assertThat(slots.charged("a")).isFalse();
        // Two short searches pass a whole unit, which costs a token and charges the client.
        assertThat(slots.charge("a", 30 * MS)).isEqualTo(1);
        assertThat(slots.charged("a")).isTrue();
        assertThat(slots.charge("a", 140 * MS)).isEqualTo(3);
        assertThat(slots.charged("b")).isFalse();
        now[0] += 30 * SECOND;
        assertThat(slots.charge("a", 49 * MS)).isZero();
        now[0] += 30 * SECOND;
        assertThat(slots.charged("a")).isFalse();
        assertThat(slots.charge("a", 50 * MS)).isEqualTo(1);
        now[0] += 60 * SECOND - 1;
        assertThat(slots.charged("a")).isTrue();
        now[0] += 1;
        assertThat(slots.charged("a")).isFalse();
        // Only the most recently used sums and charges are remembered.
        for (var client : List.of("a", "b", "c")) assertThat(slots.charge(client, 50 * MS)).isEqualTo(1);
        assertThat(slots.charged("a")).isFalse();
        assertThat(slots.charged("c")).isTrue();
    }

    @Test
    void ipv6SearchTimeAlsoAddsUpPerSlash56AndSlash48() {
        assertThat(SolverSlots.networks(ClientLimits.key("2001:db8:a:b::1")))
                .containsExactly("20010db8000a000b/64", "20010db8000a00/56", "20010db8000a/48");
        assertThat(SolverSlots.networks("198.51.100.7")).containsExactly("198.51.100.7");
        var slots = new SolverSlots(2, 50 * MS, 100, () -> 0);
        assertThat(slots.charge(ClientLimits.key("2001:db8:0:100::1"), 30 * MS)).isZero();
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:1aa::1"))).isFalse();
        // Neither /64 passed a unit, but their /56 and /48 did.
        assertThat(slots.charge(ClientLimits.key("2001:db8:0:1ff::1"), 30 * MS)).isZero();
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:100::1"))).isTrue();
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:1aa::1"))).isTrue();
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:200::1"))).isTrue();
        assertThat(slots.charged(ClientLimits.key("2001:db8:1:100::1"))).isFalse();
        assertThat(slots.charged("198.51.100.7")).isFalse();
        // Two /56 networks of one /48.
        slots.charge(ClientLimits.key("2001:db8:5:100::1"), 30 * MS);
        slots.charge(ClientLimits.key("2001:db8:5:200::1"), 30 * MS);
        assertThat(slots.charged(ClientLimits.key("2001:db8:5:300::1"))).isTrue();
    }

    @Test
    void chargedClientsLeaveTheLastSlotAndWaitingPlaceToOthers() throws Exception {
        var slots = new SolverSlots(2, 50 * MS, 100, () -> 0);
        slots.charge("heavy", 50 * MS);
        slots.charge("heavier", 50 * MS);
        long now = System.nanoTime();
        assertThat(slots.acquire("heavy", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("heavier", now)).isNull();
        assertThat(slots.acquire("a", now)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(2);
        try {
            // As many requests wait as there are slots, all but one of them from charged clients.
            var heavier = waiting(pool, () -> slots.acquire("heavier", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("heavy")).isFalse();
            assertRefusedAtOnce(() -> slots.acquire("heavy", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("b")).isTrue();
            var b = waiting(pool, () -> slots.acquire("b", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("c")).isFalse();
            assertRefusedAtOnce(() -> slots.acquire("c", System.nanoTime() + 10 * SECOND));
            // Only the uncharged request can take the reserved slot.
            slots.release(RESERVED);
            assertThat(b.get(10, SECONDS)).isEqualTo(RESERVED);
            assertThat(heavier.isDone()).isFalse();
            slots.release(SHARED);
            assertThat(heavier.get(10, SECONDS)).isEqualTo(SHARED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void waitsThatEndWithoutASlotGiveBackTheirPlaces() throws Exception {
        var slots = new SolverSlots(2, 50 * MS, 100, () -> 0);
        long now = System.nanoTime();
        assertThat(slots.acquire("a", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("b", now)).isEqualTo(RESERVED);
        for (int i = 0; i < 3; i++) assertThat(slots.acquire("c", System.nanoTime() + 10 * MS)).isNull();
        var interrupted = new FutureTask<>(() -> slots.acquire("c", System.nanoTime() + 10 * SECOND));
        var thread = new Thread(interrupted);
        thread.start();
        while (thread.getState() != Thread.State.TIMED_WAITING && !interrupted.isDone()) Thread.onSpinWait();
        thread.interrupt();
        assertThat(interrupted.get(10, SECONDS)).isNull();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = waiting(pool, () -> slots.acquire("d", System.nanoTime() + 10 * SECOND));
            var second = waiting(pool, () -> slots.acquire("e", System.nanoTime() + 10 * SECOND));
            slots.release(SHARED);
            slots.release(RESERVED);
            assertThat(List.of(first.get(10, SECONDS), second.get(10, SECONDS)))
                    .containsExactlyInAnyOrder(SHARED, RESERVED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aSearchInTheReservedSlotStopsAfterOneChargeUnit() throws Exception {
        var controller = new ScheduleController(null, 100, Duration.ofMillis(250), 1, 4096, 2, Duration.ofMillis(200),
                Duration.ofSeconds(1), Duration.ofMillis(50));
        var crafted = SearchLimitsTest.crafted(20, 12, true);
        Supplier<Offerings.Term> costly = () -> new Offerings.Term(crafted.courses(),null,null);
        var release = new CountDownLatch(1);
        var holding = new CountDownLatch(1);
        var pool = Executors.newSingleThreadExecutor();
        try {
            var held = pool.submit(() -> controller.schedule("x",() -> {
                holding.countDown();
                return hold(release).get();
            },1,defaults(),1));
            assertThat(holding.await(10, SECONDS)).isTrue();
            long started = System.nanoTime();
            var result = controller.schedule("y",costly,10,crafted.preferences(),crafted.limit());
            assertThat(result.truncated()).isTrue();
            assertThat(result.busy()).isTrue();
            assertThat(Duration.ofNanos(System.nanoTime() - started))
                    .isGreaterThan(Duration.ofMillis(50)).isLessThan(Duration.ofMillis(500));
            // That search charged "y", which may now only take the shared slot, still held.
            assertBusy(() -> controller.schedule("y",ONE,1,defaults(),1),"Scheduling is busy");
            var finished = controller.schedule("z",ONE,1,defaults(),1);
            assertThat(finished.plans()).hasSize(1);
            assertThat(finished.busy()).isFalse();
            release.countDown();
            assertThat(held.get(10, SECONDS).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        // The same search in a shared slot runs to the full time limit and is not marked busy.
        var full = controller.schedule("w",costly,10,crafted.preferences(),crafted.limit());
        assertThat(full.truncated()).isTrue();
        assertThat(full.busy()).isFalse();
    }

    @Test
    void anIpv6SubscriberChargedOnOneSlash64CannotTakeTheLastSlotFromAnother() throws Exception {
        var controller = new ScheduleController(null, 100, Duration.ofMillis(250), 1, 4096, 2, Duration.ofMillis(50),
                Duration.ofMillis(100), Duration.ofMillis(10));
        var crafted = SearchLimitsTest.crafted(20, 12, true);
        Supplier<Offerings.Term> costly = () -> new Offerings.Term(crafted.courses(),null,null);
        assertThat(controller.schedule("2001:db8:0:100::1",costly,10,crafted.preferences(),crafted.limit())
                .truncated()).isTrue();
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(1);
        var pool = Executors.newSingleThreadExecutor();
        try {
            var held = pool.submit(() -> controller.schedule("198.51.100.1",() -> {
                started.countDown();
                return hold(release).get();
            },1,defaults(),1));
            assertThat(started.await(10, SECONDS)).isTrue();
            // Other /64 networks in the same /56 and /48 count as charged too.
            for (var network : List.of("2001:db8:0:1ff::1", "2001:db8:0:200::1")) {
                assertBusy(() -> controller.schedule(network,ONE,1,defaults(),1),"Scheduling is busy");
            }
            assertThat(controller.schedule("2001:db8:1:100::1",ONE,1,defaults(),1).plans()).hasSize(1);
            assertThat(controller.schedule("198.51.100.2",ONE,1,defaults(),1).plans()).hasSize(1);
            release.countDown();
            assertThat(held.get(10, SECONDS).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void theSlotWaitCountsFromTheRequestNotFromItsAdmission() throws Exception {
        var controller = new ScheduleController(null, 100, Duration.ofMillis(250), 1, 4096, 2, Duration.ofMillis(200),
                Duration.ofSeconds(1), Duration.ofMillis(50));
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(2);
        var pool = Executors.newFixedThreadPool(4);
        try {
            for (var client : List.of("x", "y")) {
                pool.submit(() -> controller.schedule(client,() -> {
                    started.countDown();
                    return hold(release).get();
                },1,defaults(),1));
            }
            assertThat(started.await(10, SECONDS)).isTrue();
            // The first request is admitted and waits for a slot. The second, 50 ms later, waits for
            // the first, which gives up after 200 ms, and then only 50 ms remain for a slot.
            var first = waiting(pool, () -> refusal(() -> controller.schedule("a",ONE,1,defaults(),1)));
            Thread.sleep(50);
            long sent = System.nanoTime();
            var second = pool.submit(() -> refusal(() -> controller.schedule("a",ONE,1,defaults(),1)));
            assertThat(second.get(10, SECONDS)).contains("Scheduling is busy");
            assertThat(Duration.ofNanos(System.nanoTime() - sent)).isLessThan(Duration.ofMillis(275));
            assertThat(first.get(10, SECONDS)).contains("Scheduling is busy");
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void screensRequestsThatWouldBeRefusedAtOnce() throws Exception {
        var controller = new ScheduleController(null, 2, Duration.ofHours(1), 1, 4096, 2, Duration.ofSeconds(10),
                Duration.ofSeconds(1), Duration.ofMillis(50));
        controller.screen("a");
        controller.schedule("a",ONE,1,defaults(),1);
        controller.schedule("a",ONE,1,defaults(),1);
        ClientLimitsTest.assertBusy(() -> controller.screen("a"),"this address",3600);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(2);
        var pool = Executors.newFixedThreadPool(4);
        try {
            for (var client : List.of("x", "y")) {
                pool.submit(() -> controller.schedule(client,() -> {
                    started.countDown();
                    return hold(release).get();
                },1,defaults(),1));
            }
            assertThat(started.await(10, SECONDS)).isTrue();
            controller.screen("b");
            var waiting = List.of(waiting(pool, () -> controller.schedule("b",ONE,1,defaults(),1)),
                    waiting(pool, () -> controller.schedule("c",ONE,1,defaults(),1)));
            assertBusy(() -> controller.screen("d"),"Scheduling is busy");
            release.countDown();
            for (var result : waiting) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
            controller.screen("d");
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    /** Holds a slot until released. */
    private static Supplier<Offerings.Term> hold(CountDownLatch release) {
        return () -> {
            try {
                release.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return ONE.get();
        };
    }

    /** Submits a call and returns once it is waiting. */
    private static <T> Future<T> waiting(ExecutorService pool, Callable<T> call) throws Exception {
        var thread = new AtomicReference<Thread>();
        var future = pool.submit(() -> {
            thread.set(Thread.currentThread());
            return call.call();
        });
        while ((thread.get() == null || thread.get().getState() != Thread.State.TIMED_WAITING) && !future.isDone()) {
            Thread.onSpinWait();
        }
        assertThat(future.isDone()).isFalse();
        return future;
    }

    private static void assertRefusedAtOnce(Callable<SolverSlots.Slot> call) throws Exception {
        long started = System.nanoTime();
        assertThat(call.call()).isNull();
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(1));
    }

    private static String refusal(Runnable call) {
        try {
            call.run();
            return "admitted";
        } catch (org.springframework.web.ErrorResponseException error) {
            return error.getBody().getDetail();
        }
    }
}
