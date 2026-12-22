package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.scheduling.config.FixedRateTask;
import org.springframework.scheduling.config.ScheduledTaskHolder;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.time.Duration;

import static dev.untplanner.CatalogLimitsTest.PREVIEW;
import static org.assertj.core.api.Assertions.assertThat;

/** The line that a running server logs about real requests, a refused one among them. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"server.address=127.0.0.1",
        "planner.schedule.client-burst=1", "planner.schedule.client-interval=1h"})
@ExtendWith(OutputCaptureExtension.class)
class RequestLogTest {
    @LocalServerPort int port;
    @Autowired RequestCounts counts;
    @Autowired ScheduledTaskHolder scheduled;

    private void send(HttpClient client, String method, String path, String body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5)).header("X-Forwarded-For", "203.0.113.77")
                .header("Origin", "chrome-extension://abcdefghijklmnopabcdefghijklmnop")
                .header("User-Agent", "private-agent").header("Content-Type", "application/json");
        if (method.equals("OPTIONS")) request.header("Access-Control-Request-Method", "POST");
        client.send(request.method(method, BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.discarding());
    }

    @Test
    void countsRealRequestsWithoutSayingWhoAskedForWhat(CapturedOutput output) throws Exception {
        counts.report();
        // The lines before this one name the working directory, which may hold any of the words below.
        int started = output.length();
        try (var client = HttpClient.newHttpClient()) {
            send(client, "GET", "/api/v1/terms", "");
            send(client, "GET", "/api/v1/courses?term=private-term&q=PRIVATE%201", "");
            send(client, "GET", "/api/v1/courses/PRIVATE%201?term=private-term", "");
            send(client, "GET", "/api/v1/courses/batch?term=private-term&codes=PRIVATE%201", "");
            send(client, "GET", "/api/v1/grades?code=PRIVATE%201", "");
            send(client, "GET", "/api/v1/grades?private-name=1", "");
            send(client, "GET", "/api/v1/grades/summary?code=PRIVATE%201&code=PRIVATE%202", "");
            send(client, "GET", "/api/v1/instructors?name=PRIVATE%201&name=private-name", "");
            send(client, "GET", "/api/v1/private-path", "");
            send(client, "GET", "/private-page", "");
            // The address that Tomcat's error pages use. Asking for it is no fault of the server.
            send(client, "GET", "/error", "");
            send(client, "OPTIONS", "/api/v1/schedules/preview", "");
            send(client, "POST", "/api/v1/schedules/preview", PREVIEW);
            send(client, "POST", "/api/v1/schedules/preview", PREVIEW);
        }
        // A client can have its answer just before the server counts it.
        for (int i = 0; i < 100 && counts.counted() < 14; i++) Thread.sleep(20);
        counts.report();
        assertThat(output.toString().substring(started))
                .containsOnlyOnce("Requests in the last minute: courses 2xx=1, courses/batch 2xx=1, "
                + "courses/{code} 4xx=1, grades 2xx=1 4xx=1, grades/summary 2xx=1, instructors 2xx=1, "
                + "other API paths 4xx=1, pages 4xx=2, preflights 2xx=1, schedules/preview 2xx=1 4xx=1, terms 2xx=1\n")
                .doesNotContainIgnoringCase("private").doesNotContain("203.0.113", "abcdefghijklmnop");
    }

    @Test
    void reportsOnceAMinute() {
        assertThat(scheduled.getScheduledTasks()).singleElement().satisfies(task ->
                assertThat(task.getTask()).isInstanceOfSatisfying(FixedRateTask.class, rate -> {
                    assertThat(rate.getIntervalDuration()).isEqualTo(Duration.ofMinutes(1));
                    assertThat(rate.getInitialDelayDuration()).isEqualTo(Duration.ofMinutes(1));
                }));
    }
}
