package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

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

@SpringBootTest(classes = ScheduleController.class, webEnvironment = SpringBootTest.WebEnvironment.NONE)
class DefaultLimitsTest {
    @MockitoBean Offerings offerings;
    @Autowired ScheduleController controller;

    @Test
    void oneAddressMayRunFourRequestsAndSendABurstOfSixty() throws Exception {
        var release = new CountDownLatch(1);
        var started = new CountDownLatch(4);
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
        var pool = Executors.newFixedThreadPool(4);
        try {
            var running = IntStream.range(0, 4)
                    .mapToObj(i -> pool.submit(() -> controller.schedule("campus",slow,1,defaults(),1))).toList();
            assertThat(started.await(10, SECONDS)).isTrue();
            assertBusy(() -> controller.schedule("campus",one,1,defaults(),1),"this address");
            release.countDown();
            for (Future<Scheduler.Result> result : running) assertThat(result.get(10, SECONDS).plans()).hasSize(1);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        int admitted = 4;
        while (admitted < 200 && admits(one)) admitted++;
        assertThat(admitted).isGreaterThanOrEqualTo(60).isLessThan(200);
    }

    private boolean admits(Supplier<Offerings.Term> load) {
        try {
            controller.schedule("campus",load,1,defaults(),1);
            return true;
        } catch (org.springframework.web.ErrorResponseException busy) {
            return false;
        }
    }
}
