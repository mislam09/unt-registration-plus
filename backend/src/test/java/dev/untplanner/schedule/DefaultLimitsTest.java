package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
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

/** Fixes four solver slots, as on a four-processor host. Every other limit keeps its default. */
@SpringBootTest(classes = ScheduleController.class, webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = "planner.schedule.solver-slots=4")
class DefaultLimitsTest {
    @MockitoBean Offerings offerings;
    @Autowired ScheduleController controller;

    @Test
    void oneAddressMayRunThreeRequestsAndSendABurstOfSixty() throws Exception {
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(3);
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
        var pool = Executors.newFixedThreadPool(3);
        try {
            var running = IntStream.range(0, 3)
                    .mapToObj(i -> pool.submit(() -> controller.schedule("campus",slow,1,defaults(),1))).toList();
            assertThat(started.await(10, SECONDS)).isTrue();
            assertBusy(() -> controller.schedule("campus",one,1,defaults(),1),"Too many schedule requests");
            // The fourth solver slot stays free for another address.
            assertThat(controller.schedule("elsewhere",one,1,defaults(),1).plans()).hasSize(1);
            release.countDown();
            for (Future<Scheduler.Result> result : running) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        int admitted = 3;
        while (admitted < 200 && admits("campus",one)) admitted++;
        assertThat(admitted).isGreaterThanOrEqualTo(60).isLessThan(200);
    }

    @Test
    void searchesStopAfterASecondAndChargeATokenPerFiftyMilliseconds() {
        var preview = SearchLimitsTest.crafted(20, 12, true);
        long started = System.nanoTime();
        var result = controller.schedule("crafted",() -> new Offerings.Term(preview.courses(),null,null),10,
                preview.preferences(),preview.limit());
        var elapsed = Duration.ofNanos(System.nanoTime() - started);
        assertThat(result.truncated()).isTrue();
        assertThat(elapsed).isGreaterThan(Duration.ofSeconds(1)).isLessThan(Duration.ofMillis(1500));
        // The search cost 20 tokens beyond its own, refilling every 250 ms, so 40 of the burst
        // of 60 remain.
        Supplier<Offerings.Term> one = () -> new Offerings.Term(List.of(course("A",section("1",at(600)))),null,null);
        int admitted = 0;
        while (admitted < 100 && admits("crafted",one)) admitted++;
        assertThat(admitted).isBetween(38, 42);
    }

    private boolean admits(String client, Supplier<Offerings.Term> load) {
        try {
            controller.schedule(client,load,1,defaults(),1);
            return true;
        } catch (org.springframework.web.ErrorResponseException busy) {
            return false;
        }
    }
}
