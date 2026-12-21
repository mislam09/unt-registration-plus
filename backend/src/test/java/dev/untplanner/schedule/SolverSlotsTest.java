package dev.untplanner.schedule;

import dev.untplanner.ClientLimits;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Duration;
import java.util.ArrayList;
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
import static dev.untplanner.schedule.SolverSlots.Standing.CHARGED;
import static dev.untplanner.schedule.SolverSlots.Standing.CLEAR;
import static dev.untplanner.schedule.SolverSlots.Standing.FLAGGED;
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
            assertBusy(() -> controller.schedule("campus",one,1,defaults(),1),"Too many schedule requests");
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
    void searchTimeCostsTokensPerWholeUnitAndASearchOfAUnitChargesForAMinute() {
        long[] now = {0};
        var slots = new SolverSlots(2, 2, 50 * MS, 2, () -> now[0]);
        assertThat(slots.charged("a")).isFalse();
        assertThat(slots.charge("a", 0)).isZero();
        assertThat(slots.charge("a", 30 * MS)).isZero();
        assertThat(slots.charged("a")).isFalse();
        // Two short searches at once pass a whole unit, which costs a token but does not charge.
        assertThat(slots.charge("a", 30 * MS)).isEqualTo(1);
        assertThat(slots.charged("a")).isFalse();
        assertThat(slots.charge("a", 140 * MS)).isEqualTo(3);
        assertThat(slots.charged("a")).isTrue();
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
        // Only the most recently used sums, loads and charges are remembered.
        for (var client : List.of("a", "b", "c")) assertThat(slots.charge(client, 50 * MS)).isEqualTo(1);
        assertThat(slots.charged("a")).isFalse();
        assertThat(slots.charged("c")).isTrue();
    }

    @Test
    void loadsDrainSoThatSteadyOrdinarySearchesAreNeverCharged() {
        long[] now = {0};
        var slots = new SolverSlots(2, 2, 50 * MS, 4096, () -> now[0]);
        String campus = "198.51.100.7", student = "198.51.100.8", steady = "198.51.100.9";
        // Twenty students on /64 networks of one /48, ten in each of two /56 networks, and a
        // neighbour on a third.
        var students = IntStream.range(0, 20)
                .mapToObj(i -> ClientLimits.key("2001:db8:ca:" + (i < 10 ? "1" : "2") + "0" + i + "::1")).toList();
        String neighbour = ClientLimits.key("2001:db8:ca:300::1");
        var everyone = new ArrayList<>(students);
        everyone.addAll(List.of(campus, student, steady));
        // For ten minutes, the campus address sends a 12 ms search every 250 ms and, every two
        // seconds, three 19 ms searches at once. Another address sends a 19 ms search three times
        // a second, and one more a 49 ms search every 500 ms, about what its tokens allow. Each
        // student on the /48 sends a 12 ms search every second, while the neighbour runs a
        // search to the one-second limit every five seconds.
        for (int tick = 0; tick < 10 * 60 * 4; tick++) {
            slots.charge(campus, 12 * MS);
            if (tick % 8 == 0) for (int i = 0; i < 3; i++) slots.charge(campus, 19 * MS);
            if (tick % 4 != 0) slots.charge(student, 19 * MS);
            if (tick % 2 == 0) slots.charge(steady, 49 * MS);
            for (int i = 0; i < students.size(); i++) if (tick % 4 == i % 4) slots.charge(students.get(i), 12 * MS);
            if (tick % 20 == 0) slots.charge(neighbour, SECOND);
            now[0] += 250 * MS;
            for (var client : everyone) assertThat(slots.charged(client)).as(client).isFalse();
            assertThat(slots.charged(neighbour)).isTrue();
        }
        // Five searches just below a unit, one after another, add up faster than the load
        // drains.
        String heavy = "203.0.113.5";
        for (int i = 0; i < 4; i++) {
            slots.charge(heavy, 49 * MS);
            now[0] += 49 * MS;
        }
        assertThat(slots.charged(heavy)).isFalse();
        slots.charge(heavy, 49 * MS);
        assertThat(slots.charged(heavy)).isTrue();
        // A whole unit at once charges a client however long ago its last search ran.
        now[0] += 3600 * SECOND;
        assertThat(slots.charged(heavy)).isFalse();
        slots.charge(heavy, 50 * MS);
        assertThat(slots.charged(heavy)).isTrue();
    }

    @Test
    void anIpv6Slash48IsChargedOnceSixteenOfItsSlash64sAre() {
        assertThat(SolverSlots.network(ClientLimits.key("2001:db8:a:b::1"))).isEqualTo("20010db8000a/48");
        assertThat(SolverSlots.network("198.51.100.7")).isNull();
        assertThat(SolverSlots.pool(ClientLimits.key("2001:db8:a:b::1"))).isEqualTo("20010db8000a/48");
        assertThat(SolverSlots.pool("198.51.100.7")).isEqualTo("198.51.100/24");
        assertThat(SolverSlots.pool("a")).isEqualTo("a");
        long[] now = {0};
        var slots = new SolverSlots(2, 2, 50 * MS, 100, () -> now[0]);
        // Searches below a unit from any number of /64 networks charge none of them, nor their
        // /48.
        for (int i = 0; i < 100; i++) slots.charge(ClientLimits.key("2001:db8:0:1" + i + "::1"), 40 * MS);
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:100::1"))).isFalse();
        // One /64, however often it is charged, does not charge its neighbours.
        for (int i = 0; i < 10; i++) slots.charge(ClientLimits.key("2001:db8:0:100::1"), SECOND);
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:100::1"))).isTrue();
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:1aa::1"))).isFalse();
        // Nor do fifteen, eight of them in one /56 and the rest in another, though four flag it.
        now[0] += 30 * SECOND;
        for (int i = 1; i < 15; i++) {
            slots.charge(ClientLimits.key("2001:db8:0:" + (i < 8 ? "10" : "20") + Integer.toHexString(i) + "::1"),
                    50 * MS);
            assertThat(slots.standing(ClientLimits.key("2001:db8:0:1bb::1"))).isEqualTo(i < 3 ? CLEAR : FLAGGED);
        }
        for (var other : List.of("2001:db8:0:1bb::1", "2001:db8:0:2bb::1", "2001:db8:0:300::1")) {
            assertThat(slots.charged(ClientLimits.key(other))).as(other).isFalse();
        }
        assertThat(slots.standing(ClientLimits.key("2001:db8:1:100::1"))).isEqualTo(CLEAR);
        // The sixteenth, in any /56 of it, charges their /48.
        slots.charge(ClientLimits.key("2001:db8:0:300::1"), 50 * MS);
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:1bb::1"))).isTrue();
        assertThat(slots.standing(ClientLimits.key("2001:db8:0:1bb::1"))).isEqualTo(CHARGED);
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:ff00::1"))).isTrue();
        assertThat(slots.charged(ClientLimits.key("2001:db8:1:100::1"))).isFalse();
        assertThat(slots.charged("198.51.100.7")).isFalse();
        // A minute after the first of them was charged, only fifteen count.
        now[0] += 30 * SECOND;
        assertThat(slots.standing(ClientLimits.key("2001:db8:0:1bb::1"))).isEqualTo(FLAGGED);
        // Charging the first /64 again counts it once more.
        slots.charge(ClientLimits.key("2001:db8:0:100::1"), 50 * MS);
        assertThat(slots.charged(ClientLimits.key("2001:db8:0:1bb::1"))).isTrue();
    }

    @Test
    void clientsOfAFlaggedSlash48TakeTheLastSlotAfterOthers() throws Exception {
        long[] now = {0};
        var slots = new SolverSlots(2, 8, 50 * MS, 100, () -> now[0]);
        // Four charged /64 networks flag their /48, whose other /64 networks are not charged.
        String flagged = ClientLimits.key("2001:db8:9:ff::1"), neighbour = ClientLimits.key("2001:db8:9:fe::1");
        for (int i = 1; i <= 4; i++) slots.charge(ClientLimits.key("2001:db8:9:" + i + "::1"), 50 * MS);
        assertThat(slots.standing(flagged)).isEqualTo(FLAGGED);
        long started = System.nanoTime();
        assertThat(slots.acquire("x", started)).isEqualTo(SHARED);
        // With nobody else waiting, a flagged client takes the last slot.
        assertThat(slots.acquire(flagged, started)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(3);
        try {
            var first = waiting(pool, () -> slots.acquire(flagged, System.nanoTime() + 10 * SECOND));
            var second = waiting(pool, () -> slots.acquire(neighbour, System.nanoTime() + 10 * SECOND));
            var other = waiting(pool, () -> slots.acquire("198.51.100.1", System.nanoTime() + 10 * SECOND));
            // The last slot goes to the client whose network is not flagged, though it came last,
            // and then to the flagged ones in the order they came.
            slots.release(RESERVED);
            assertThat(other.get(10, SECONDS)).isEqualTo(RESERVED);
            assertThat(first.isDone()).isFalse();
            slots.release(RESERVED);
            assertThat(first.get(10, SECONDS)).isEqualTo(RESERVED);
            assertThat(second.isDone()).isFalse();
            // A shared slot still goes to the request that has waited longest.
            slots.release(SHARED);
            assertThat(second.get(10, SECONDS)).isEqualTo(SHARED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void chargedClientsLeaveTheLastSlotAndWaitingPlaceToOthers() throws Exception {
        var slots = new SolverSlots(2, 1, 50 * MS, 100, () -> 0);
        slots.charge("heavy", 50 * MS);
        slots.charge("heavier", 50 * MS);
        long now = System.nanoTime();
        assertThat(slots.acquire("heavy", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("heavier", now)).isNull();
        assertThat(slots.acquire("a", now)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(2);
        try {
            // One less than the slots of the waiting requests may come from charged clients, and
            // here one from an address pool.
            var heavier = waiting(pool, () -> slots.acquire("heavier", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("heavy")).isFalse();
            assertRefusedAtOnce(() -> slots.acquire("heavy", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("203.0.113.1")).isTrue();
            var b = waiting(pool, () -> slots.acquire("203.0.113.1", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("203.0.113.2")).isFalse();
            assertRefusedAtOnce(() -> slots.acquire("203.0.113.2", System.nanoTime() + 10 * SECOND));
            // Only the uncharged request can take the reserved slot, though it came second.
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
    void aRequestWhoseNetworkIsChargedWhileItWaitsLeavesTheLastSlotToOthers() throws Exception {
        long[] clock = {0};
        // Two uncharged requests from one /48 and one charged request may wait.
        var slots = new SolverSlots(2, 2, 50 * MS, 100, () -> clock[0]);
        long now = System.nanoTime();
        assertThat(slots.acquire("x", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("y", now)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(4);
        try {
            var first = waiting(pool, () -> slots.acquire(ClientLimits.key("2001:db8:7:1::1"), System.nanoTime() + 10 * SECOND));
            var second = waiting(pool, () -> slots.acquire(ClientLimits.key("2001:db8:7:2::1"), System.nanoTime() + 10 * SECOND));
            var behind = waiting(pool, () -> slots.acquire("z", System.nanoTime() + 10 * SECOND));
            // Searches from sixteen more /64 networks of their /48 charge it before the last slot
            // frees.
            for (int i = 0; i < 16; i++) {
                slots.charge(ClientLimits.key("2001:db8:7:" + Integer.toHexString(0x100 + i) + "::1"), SECOND);
            }
            slots.release(RESERVED);
            // The request that waited behind them takes it, and they keep their places for the
            // shared slot and their waiting places in their /48, so the charged place is still free.
            assertThat(behind.get(5, SECONDS)).isEqualTo(RESERVED);
            slots.charge("heavy", 50 * MS);
            assertThat(slots.admits("heavy")).isTrue();
            var heavy = waiting(pool, () -> slots.acquire("heavy", System.nanoTime() + 10 * SECOND));
            // A minute later their /48 is no longer charged, and its waiting places are still taken.
            clock[0] += 60 * SECOND;
            String elsewhere = ClientLimits.key("2001:db8:7:3::1");
            assertThat(slots.charged(elsewhere)).isFalse();
            assertThat(slots.admits(elsewhere)).isFalse();
            slots.release(SHARED);
            assertThat(first.get(10, SECONDS)).isEqualTo(SHARED);
            assertThat(second.isDone()).isFalse();
            slots.release(SHARED);
            assertThat(second.get(10, SECONDS)).isEqualTo(SHARED);
            slots.release(SHARED);
            assertThat(heavy.get(10, SECONDS)).isEqualTo(SHARED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aRequestChargedOrClearedWhileItWaitsKeepsTheWaitingPlaceItTook() throws Exception {
        long[] now = {0};
        // One charged request, and one uncharged request per address pool, may wait.
        var slots = new SolverSlots(2, 1, 50 * MS, 100, () -> now[0]);
        long started = System.nanoTime();
        assertThat(slots.acquire("x", started)).isEqualTo(SHARED);
        assertThat(slots.acquire("y", started)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(3);
        try {
            var first = waiting(pool, () -> slots.acquire("203.0.113.1", System.nanoTime() + 10 * SECOND));
            var behind = waiting(pool, () -> slots.acquire("z", System.nanoTime() + 10 * SECOND));
            // The first request's address is charged while it waits, so it leaves the reserved
            // slot to the request behind it, but it still holds the waiting place of its /24.
            slots.charge("203.0.113.1", 50 * MS);
            slots.release(RESERVED);
            assertThat(behind.get(10, SECONDS)).isEqualTo(RESERVED);
            assertThat(slots.admits("203.0.113.2")).isFalse();
            assertRefusedAtOnce(() -> slots.acquire("203.0.113.2", System.nanoTime() + 10 * SECOND));
            // It took no charged place, which a charged request may still take.
            slots.charge("198.51.100.9", 50 * MS);
            assertThat(slots.admits("198.51.100.9")).isTrue();
            var second = waiting(pool, () -> slots.acquire("198.51.100.9", System.nanoTime() + 10 * SECOND));
            // A minute later neither is charged. The first takes the shared slot, and the second,
            // still waiting, keeps the charged place, but not one of its /24.
            now[0] += 60 * SECOND;
            slots.release(SHARED);
            assertThat(first.get(10, SECONDS)).isEqualTo(SHARED);
            slots.charge("192.0.2.1", 50 * MS);
            assertThat(slots.admits("192.0.2.1")).isFalse();
            assertRefusedAtOnce(() -> slots.acquire("192.0.2.1", System.nanoTime() + 10 * SECOND));
            assertThat(slots.admits("198.51.100.10")).isTrue();
            slots.release(SHARED);
            assertThat(second.get(10, SECONDS)).isEqualTo(SHARED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aRequestChargedWhileItWaitsKeepsItsPlaceForASharedSlot() throws Exception {
        var slots = new SolverSlots(2, 2, 50 * MS, 100, () -> 0);
        long now = System.nanoTime();
        assertThat(slots.acquire("x", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("y", now)).isEqualTo(RESERVED);
        slots.charge("203.0.113.9", 50 * MS);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = waiting(pool, () -> slots.acquire("198.51.100.1", System.nanoTime() + 10 * SECOND));
            var later = waiting(pool, () -> slots.acquire("203.0.113.9", System.nanoTime() + 10 * SECOND));
            // The first request's address is charged, as its own earlier request charges it just
            // before giving back the shared slot. The first request still takes that slot.
            slots.charge("198.51.100.1", 50 * MS);
            slots.release(SHARED);
            assertThat(first.get(10, SECONDS)).isEqualTo(SHARED);
            Thread.sleep(50);
            assertThat(later.isDone()).isFalse();
            slots.release(SHARED);
            assertThat(later.get(10, SECONDS)).isEqualTo(SHARED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void oneAddressPoolCannotTakeEveryRequestThread() throws Exception {
        var slots = new SolverSlots(2, 8, 50 * MS, 100, () -> 0);
        long now = System.nanoTime();
        assertThat(slots.acquire("x", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("y", now)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(48);
        try {
            // Uncharged requests from one IPv4 /24 or IPv6 /48 may hold only so many waiting places.
            for (int i = 0; i < 8; i++) {
                int host = i;
                waiting(pool, () -> slots.acquire("203.0.113." + host, System.nanoTime() + 10 * SECOND));
                waiting(pool, () -> slots.acquire(ClientLimits.key("2001:db8:9:" + host + "::1"),
                        System.nanoTime() + 10 * SECOND));
            }
            for (var client : List.of("203.0.113.200", ClientLimits.key("2001:db8:9:ff00::1"))) {
                assertThat(slots.admits(client)).as(client).isFalse();
                assertRefusedAtOnce(() -> slots.acquire(client, System.nanoTime() + 10 * SECOND));
            }
            // Requests from other pools still wait, however many are waiting already.
            for (int i = 0; i < 32; i++) {
                String client = "198.51." + (100 + i / 8) + "." + i;
                assertThat(slots.admits(client)).as(client).isTrue();
                waiting(pool, () -> slots.acquire(client, System.nanoTime() + 10 * SECOND));
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void waitingRequestsTakeSlotsInTheOrderTheyArrived() throws Exception {
        var slots = new SolverSlots(2, 8, 50 * MS, 100, () -> 0);
        long now = System.nanoTime();
        assertThat(slots.acquire("x", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("y", now)).isEqualTo(RESERVED);
        var pool = Executors.newFixedThreadPool(8);
        try {
            var waiting = new ArrayList<Future<SolverSlots.Slot>>();
            for (int i = 0; i < 8; i++) {
                String client = "198.51.100." + i;
                waiting.add(waiting(pool, () -> slots.acquire(client, System.nanoTime() + 10 * SECOND)));
            }
            // Each slot freed goes to the request that has waited longest, not to whichever wakes first.
            for (int i = 0; i < 8; i++) {
                slots.release(i % 2 == 0 ? SHARED : RESERVED);
                int served = i + 1;
                while (waiting.stream().filter(Future::isDone).count() < served) Thread.onSpinWait();
                assertThat(waiting.get(i).isDone()).as("request %d", i).isTrue();
                assertThat(waiting.get(i).get()).isEqualTo(i % 2 == 0 ? SHARED : RESERVED);
            }
            // A newcomer does not take a slot freed for a waiting request.
            var last = waiting(pool, () -> slots.acquire("198.51.100.100", System.nanoTime() + 10 * SECOND));
            slots.release(SHARED);
            assertThat(slots.acquire("198.51.100.101", System.nanoTime())).isNull();
            assertThat(last.get(10, SECONDS)).isEqualTo(SHARED);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void anEighthOfTheRequestThreadsMayWaitPerAddressPool() throws Exception {
        var controller = new ScheduleController(null, 100, Duration.ofMillis(250), 1, 4096, 2, Duration.ofSeconds(10),
                Duration.ofSeconds(1), Duration.ofMillis(50), 16);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(2);
        var pool = Executors.newFixedThreadPool(6);
        try {
            for (var client : List.of("x", "y")) {
                pool.submit(() -> controller.schedule(client,() -> {
                    started.countDown();
                    return hold(release).get();
                },1,defaults(),1));
            }
            assertThat(started.await(10, SECONDS)).isTrue();
            var waiting = new ArrayList<Future<Scheduler.Result>>();
            for (var client : List.of("203.0.113.1", "203.0.113.2")) {
                controller.screen(client);
                waiting.add(waiting(pool, () -> controller.schedule(client,ONE,1,defaults(),1)));
            }
            assertBusy(() -> controller.screen("203.0.113.3"),"Scheduling is busy");
            controller.screen("198.51.100.1");
            waiting.add(waiting(pool, () -> controller.schedule("198.51.100.1",ONE,1,defaults(),1)));
            release.countDown();
            for (var result : waiting) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void waitsThatEndWithoutASlotGiveBackTheirPlaces() throws Exception {
        var slots = new SolverSlots(2, 2, 50 * MS, 100, () -> 0);
        long now = System.nanoTime();
        assertThat(slots.acquire("a", now)).isEqualTo(SHARED);
        assertThat(slots.acquire("b", now)).isEqualTo(RESERVED);
        // Two places for the /24 of these requests, which the ones that give up must give back.
        for (int i = 0; i < 3; i++) assertThat(slots.acquire("203.0.113.3", System.nanoTime() + 10 * MS)).isNull();
        var interrupted = new FutureTask<>(() -> slots.acquire("203.0.113.3", System.nanoTime() + 10 * SECOND));
        var thread = new Thread(interrupted);
        thread.start();
        while (thread.getState() != Thread.State.TIMED_WAITING && !interrupted.isDone()) Thread.onSpinWait();
        thread.interrupt();
        assertThat(interrupted.get(10, SECONDS)).isNull();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = waiting(pool, () -> slots.acquire("203.0.113.4", System.nanoTime() + 10 * SECOND));
            var second = waiting(pool, () -> slots.acquire("203.0.113.5", System.nanoTime() + 10 * SECOND));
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
                Duration.ofSeconds(1), Duration.ofMillis(50), 64);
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
    void anIpv6SubscriberChargedOnSixteenSlash64sCannotTakeTheLastSlotFromAnother() throws Exception {
        var controller = new ScheduleController(null, 100, Duration.ofMillis(250), 1, 4096, 2, Duration.ofMillis(50),
                Duration.ofMillis(100), Duration.ofMillis(10), 64);
        var crafted = SearchLimitsTest.crafted(20, 12, true);
        Supplier<Offerings.Term> costly = () -> new Offerings.Term(crafted.courses(),null,null);
        // Fifteen /64 networks of one /48, eight of them in one /56, each run a search to the limit.
        for (int i = 0; i < 15; i++) {
            String network = "2001:db8:0:" + (i < 8 ? "10" : "20") + Integer.toHexString(i) + "::1";
            assertThat(controller.schedule(network,costly,10,crafted.preferences(),crafted.limit()).truncated())
                    .isTrue();
        }
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(1);
        var pool = Executors.newSingleThreadExecutor();
        try {
            var held = pool.submit(() -> controller.schedule("198.51.100.1",() -> {
                started.countDown();
                return hold(release).get();
            },1,defaults(),1));
            assertThat(started.await(10, SECONDS)).isTrue();
            // Fifteen do not charge the other /64 networks of their /56 or /48, and a sixteenth does.
            for (var other : List.of("2001:db8:0:1ff::1", "2001:db8:0:300::1")) {
                assertThat(controller.schedule(other,ONE,1,defaults(),1).plans()).as(other).hasSize(1);
            }
            assertThat(controller.schedule("2001:db8:0:400::1",costly,10,crafted.preferences(),crafted.limit())
                    .busy()).isTrue();
            for (var other : List.of("2001:db8:0:1ff::1", "2001:db8:0:300::1")) {
                assertBusy(() -> controller.schedule(other,ONE,1,defaults(),1),"Scheduling is busy");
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
                Duration.ofSeconds(1), Duration.ofMillis(50), 64);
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
                Duration.ofSeconds(1), Duration.ofMillis(50), 8);
        controller.screen("a");
        controller.schedule("a",ONE,1,defaults(),1);
        controller.schedule("a",ONE,1,defaults(),1);
        ClientLimitsTest.assertBusy(() -> controller.screen("a"),"Too many schedule requests",3600);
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
            // With eight request threads, one request from this /24 may wait.
            controller.screen("203.0.113.1");
            var waiting = waiting(pool, () -> controller.schedule("203.0.113.1",ONE,1,defaults(),1));
            assertBusy(() -> controller.screen("203.0.113.2"),"Scheduling is busy");
            release.countDown();
            assertThat(waiting.get(10, SECONDS).plans()).hasSize(1);
            controller.screen("203.0.113.2");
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
