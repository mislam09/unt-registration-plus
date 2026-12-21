package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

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
            return up[0] ? null : "refused";
        }, () -> now[0]);
        for (int i = 0; i < 100; i++) assertThat(health.health().getStatusCode().value()).isEqualTo(200);
        assertThat(probes).hasValue(1);
        up[0] = false;
        now[0] += SECOND - 1;
        assertThat(health.health().getStatusCode().value()).isEqualTo(200);
        now[0] += 1;
        assertThat(health.health().getStatusCode().value()).isEqualTo(503);
        assertThat(health.health().getBody()).isEqualTo(new HealthController.Health("unavailable", "database"));
        assertThat(probes).hasValue(2);
        up[0] = true;
        now[0] += SECOND;
        assertThat(health.health().getBody()).isEqualTo(new HealthController.Health("up", null));
        assertThat(probes).hasValue(3);
    }

    /** Docker alone checks every ten seconds, so an outage that logged each check would fill the log. */
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void logsWhenTheDatabaseFailsAndWhenItAnswersAgain(CapturedOutput output) {
        long[] now = {0};
        String[] problem = {null};
        var health = new HealthController(() -> problem[0], () -> now[0]);
        health.health();
        assertThat(output.getOut()).isEmpty();
        problem[0] = "PSQLException: refused";
        for (int i = 0; i < 3; i++) {
            now[0] += SECOND;
            health.health();
        }
        assertThat(output.getOut().lines()).singleElement().asString().contains("WARN")
                .endsWith("The database check failed: PSQLException: refused");
        problem[0] = null;
        for (int i = 0; i < 3; i++) {
            now[0] += SECOND;
            health.health();
        }
        assertThat(output.getOut().lines()).hasSize(2).last().asString().contains("INFO")
                .endsWith("The database answers again");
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
                return answer.await(10, SECONDS) ? null : "late";
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return "interrupted";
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
