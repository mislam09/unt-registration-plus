package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Supplier;
import java.util.stream.IntStream;

import static dev.untplanner.schedule.ClientLimitsTest.assertBusy;
import static dev.untplanner.schedule.SchedulerTest.*;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

@SpringBootTest(classes = ScheduleController.class, webEnvironment = SpringBootTest.WebEnvironment.NONE)
class SolverSlotsTest {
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
}
