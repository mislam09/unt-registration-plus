package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.ErrorResponseException;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

import static dev.untplanner.schedule.ClientLimitsTest.assertBusy;
import static dev.untplanner.schedule.SchedulerTest.*;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(classes = ScheduleController.class, webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"planner.schedule.client-burst=2", "planner.schedule.client-interval=1h",
                "planner.schedule.client-concurrency=1", "planner.schedule.tracked-clients=1",
                "planner.schedule.solver-slots=2", "planner.schedule.slot-wait=10s",
                "planner.schedule.time-limit=300ms", "planner.schedule.token-solver-time=10ms"})
class ConfiguredLimitsTest {
    @MockitoBean Offerings offerings;
    @Autowired ScheduleController controller;

    @Test
    void propertiesReplaceTheDefaultLimits() throws Exception {
        Supplier<Offerings.Term> one = () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        var firstDone = new AtomicBoolean();
        var second = new FutureTask<>(() -> controller.schedule("a",() -> {
            assertThat(firstDone).isTrue();
            return one.get();
        },1,defaults(),1));
        Supplier<Offerings.Term> first = () -> {
            // One request per address runs at a time. The next one waits for this one, and while
            // it waits, another is refused at once.
            var thread = new Thread(second);
            thread.start();
            while (thread.getState() != Thread.State.TIMED_WAITING && !second.isDone()) Thread.onSpinWait();
            assertThat(second.isDone()).isFalse();
            long refused = System.nanoTime();
            assertBusy(() -> controller.schedule("a",one,1,defaults(),1),"Too many schedule requests");
            assertThat(Duration.ofNanos(System.nanoTime() - refused)).isLessThan(Duration.ofSeconds(1));
            firstDone.set(true);
            return one.get();
        };
        assertThat(controller.schedule("a",first,1,defaults(),1).plans()).hasSize(1);
        assertThat(second.get(10, SECONDS).plans()).hasSize(1);
        // The two admitted requests used the burst, and the refused one took no token.
        assertBusy(() -> controller.schedule("a",one,1,defaults(),1),"Too many schedule requests",3600);
        assertThat(controller.schedule("b",one,1,defaults(),1).plans()).hasSize(1);
        assertThat(controller.schedule("a",one,1,defaults(),1).plans()).hasSize(1);
    }

    @Test
    void aWaitingRequestTakesTheNextFreeSlot() throws Exception {
        var first = new CountDownLatch(1);
        var second = new CountDownLatch(1);
        var started = new CountDownLatch(2);
        var pool = Executors.newFixedThreadPool(3);
        try {
            var held = List.of(pool.submit(() -> controller.schedule("x",hold(first,started),1,defaults(),1)),
                    pool.submit(() -> controller.schedule("y",hold(second,started),1,defaults(),1)));
            assertThat(started.await(10, SECONDS)).isTrue();
            pool.submit(() -> {
                Thread.sleep(100);
                first.countDown();
                return null;
            });
            Supplier<Offerings.Term> one = () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
            assertThat(controller.schedule("z",one,1,defaults(),1).plans()).hasSize(1);
            assertThat(held.getFirst().get(10, SECONDS).plans()).hasSize(1);
            assertThat(held.getLast().isDone()).isFalse();
            second.countDown();
            assertThat(held.getLast().get(10, SECONDS).plans()).hasSize(1);
        } finally {
            first.countDown();
            second.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void searchesStopAtTheTimeLimitAndCostTokensForTheirSolverTime() {
        var preview = SearchLimitsTest.crafted(20, 12, true);
        long started = System.nanoTime();
        var result = controller.schedule("w",() -> new Offerings.Term(preview.courses(),null,null),10,
                preview.preferences(),preview.limit());
        var elapsed = Duration.ofNanos(System.nanoTime() - started);
        assertThat(result.truncated()).isTrue();
        assertThat(result.explored()).isLessThan(Scheduler.MAX_NODES);
        assertThat(result.completed()).isLessThan(Scheduler.MAX_PLANS);
        assertThat(elapsed).isGreaterThan(Duration.ofMillis(300)).isLessThan(Duration.ofMillis(1300));
        // At least 30 tokens of 10 ms beyond the one that admitted it, each refilling in an hour.
        Supplier<Offerings.Term> one = () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        assertThatThrownBy(() -> controller.schedule("w",one,1,defaults(),1))
                .isInstanceOfSatisfying(ErrorResponseException.class, error -> assertThat(
                        Long.parseLong(error.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)))
                        .isGreaterThanOrEqualTo(29 * 3600));
    }

    private static Supplier<Offerings.Term> hold(CountDownLatch release, CountDownLatch started) {
        return () -> {
            started.countDown();
            try {
                release.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        };
    }
}
