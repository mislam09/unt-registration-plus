package dev.untplanner;

import org.junit.jupiter.api.Test;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;

class HealthControllerTest {
    private static final long SECOND = 1_000_000_000L;

    @Test
    void asksTheDatabaseAtMostOnceASecond() {
        long[] now = {-5 * SECOND};
        boolean[] up = {true};
        var probes = new AtomicInteger();
        var health = new HealthController(() -> {
            probes.incrementAndGet();
            return up[0];
        }, () -> now[0]);
        for (int i = 0; i < 100; i++) assertThat(health.health().getStatusCode().value()).isEqualTo(200);
        assertThat(probes).hasValue(1);
        up[0] = false;
        now[0] += SECOND - 1;
        assertThat(health.health().getStatusCode().value()).isEqualTo(200);
        now[0] += 1;
        assertThat(health.health().getStatusCode().value()).isEqualTo(503);
        assertThat(health.health().getBody()).isEqualTo(new HealthController.Health("unavailable"));
        assertThat(probes).hasValue(2);
        up[0] = true;
        now[0] += SECOND;
        assertThat(health.health().getBody()).isEqualTo(new HealthController.Health("up"));
        assertThat(probes).hasValue(3);
    }

    @Test
    void checksDuringAProbeWaitForItsAnswer() throws Exception {
        var asked = new CountDownLatch(1);
        var answer = new CountDownLatch(1);
        var probes = new AtomicInteger();
        var health = new HealthController(() -> {
            probes.incrementAndGet();
            asked.countDown();
            try {
                return answer.await(10, SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }, System::nanoTime);
        var pool = Executors.newFixedThreadPool(4);
        try {
            var first = pool.submit(health::health);
            assertThat(asked.await(10, SECONDS)).isTrue();
            var waiting = IntStream.range(0, 3).mapToObj(i -> pool.submit(health::health)).toList();
            answer.countDown();
            assertThat(first.get(10, SECONDS).getStatusCode().value()).isEqualTo(200);
            for (var check : waiting) assertThat(check.get(10, SECONDS).getStatusCode().value()).isEqualTo(200);
            assertThat(probes).hasValue(1);
        } finally {
            answer.countDown();
            pool.shutdownNow();
        }
    }
}
