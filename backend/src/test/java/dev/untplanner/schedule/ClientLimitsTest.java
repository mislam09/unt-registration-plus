package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.web.ErrorResponseException;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
    void oneClientCannotHoldEverySolverSlot() throws Exception {
        var controller = new ScheduleController(null);
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(4);
        Supplier<List<Course>> slow = () -> {
            started.countDown();
            try {
                release.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return List.of(course("A",section("1",at(600))));
        };
        var pool = Executors.newFixedThreadPool(4);
        try {
            var running = List.of("a","a","b","c").stream()
                    .map(client -> pool.submit(() -> controller.schedule(client,slow,1,defaults(),1))).toList();
            assertThat(started.await(10, SECONDS)).isTrue();
            assertBusy(() -> controller.schedule("a",slow,1,defaults(),1),"this address");
            assertBusy(() -> controller.schedule("d",slow,1,defaults(),1),"Scheduling is busy");
            release.countDown();
            for (Future<Scheduler.Result> result : running) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
            assertThat(controller.schedule("d",slow,1,defaults(),1).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    private static void assertBusy(Runnable call, String detail) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ErrorResponseException.class, error -> {
            assertThat(error.getStatusCode().value()).isEqualTo(429);
            assertThat(error.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("1");
            assertThat(error.getBody().getDetail()).contains(detail);
        });
    }
}
