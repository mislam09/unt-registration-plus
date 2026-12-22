package dev.untplanner;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.HandlerMapping;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@ExtendWith(OutputCaptureExtension.class)
class RequestCountsTest {
    private final long[] now = {Long.MAX_VALUE - 5};
    private final RequestCounts counts = new RequestCounts(() -> now[0]);

    private void request(String path, String pattern, int status, long millis) throws Exception {
        var request = new MockHttpServletRequest("GET", path);
        var response = new MockHttpServletResponse();
        counts.doFilter(request, response, (req, res) -> {
            if (pattern != null) req.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, pattern);
            response.setStatus(status);
            now[0] += millis * 1_000_000;
        });
    }

    /**
     * Everything printed, one entry a line, without what the console puts before a message of this
     * logger. That layout is Spring's only if an earlier test in this run has started Spring.
     */
    private static Stream<String> messages(CapturedOutput output) {
        return output.getOut().lines().map(line -> line.replaceFirst("^.*\\.RequestCounts +(:|--) ", ""));
    }

    @Test
    void oneLineCountsEachRouteByStatusClassAndSlowAnswers(CapturedOutput output) throws Exception {
        for (int i = 0; i < 12; i++) request("/api/v1/courses/ZZ 1", "/api/v1/courses/{code}", 200, 3);
        request("/api/v1/courses/ZZ 9", "/api/v1/courses/{code}", 404, 3);
        request("/api/v1/schedules/generate", "/api/v1/schedules/generate", 200, 999);
        request("/api/v1/schedules/generate", "/api/v1/schedules/generate", 200, 1000);
        request("/api/v1/schedules/generate", "/api/v1/schedules/generate", 503, 3000);
        request("/api/v1/grades", "/api/v1/grades", 304, 1);
        counts.report();
        assertThat(messages(output)).containsExactly(
                "Requests in the last minute: courses/{code} 2xx=12 4xx=1, grades 3xx=1, "
                        + "schedules/generate 2xx=2 5xx=1 slow=2");
    }

    @Test
    void eachLineStartsAgainAndAQuietMinuteHasNone(CapturedOutput output) throws Exception {
        request("/api/v1/terms", "/api/v1/terms", 200, 1);
        counts.report();
        counts.report();
        request("/api/v1/health", "/api/v1/health", 200, 1);
        counts.report();
        assertThat(messages(output)).containsExactly(
                "Requests in the last minute: terms 2xx=1", "Requests in the last minute: health 2xx=1");
    }

    /** A path that no route matches may hold anything, so it is never named. */
    @Test
    void requestsWithoutARouteShareTwoNames(CapturedOutput output) throws Exception {
        request("/api/v1/private-path", "/**", 404, 1);
        request("/api/v1/terms", null, 405, 1);
        request("/private-page", "/**", 404, 1);
        request("/index.html", "/index.html", 200, 1);
        counts.report();
        assertThat(output).contains("Requests in the last minute: other API paths 4xx=2, pages 2xx=1 4xx=1")
                .doesNotContain("private");
    }

    @Test
    void aFailureThatNothingHandledCountsAsAServerError(CapturedOutput output) {
        FilterChain failing = (req, res) -> {
            req.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/v1/terms");
            throw new ServletException("private detail");
        };
        assertThatThrownBy(() -> counts.doFilter(new MockHttpServletRequest("GET", "/api/v1/terms"),
                new MockHttpServletResponse(), failing)).isInstanceOf(ServletException.class);
        counts.report();
        assertThat(output).contains("terms 5xx=1").doesNotContain("private");
    }

    @Test
    void concurrentRequestsAreAllCounted(CapturedOutput output) throws Exception {
        var counts = new RequestCounts(System::nanoTime);
        var started = new CountDownLatch(8);
        try (var pool = Executors.newFixedThreadPool(8)) {
            var tasks = IntStream.range(0, 8).mapToObj(thread -> pool.submit(() -> {
                started.countDown();
                started.await();
                for (int i = 0; i < 1000; i++) {
                    counts.doFilter(new MockHttpServletRequest("GET", "/"), new MockHttpServletResponse(), (q, s) -> {});
                }
                return null;
            })).toList();
            for (var task : tasks) task.get(30, SECONDS);
        }
        counts.report();
        assertThat(output).contains("pages 2xx=8000");
    }
}
