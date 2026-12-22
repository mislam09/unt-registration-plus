package dev.untplanner;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.NestedTestConfiguration;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** The website's browsers may keep the term list and grade history for a while, and nothing else of the API. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"server.address=127.0.0.1",
        "planner.catalog.client-burst=1", "planner.catalog.client-interval=1h"})
class CachingTest {
    @LocalServerPort int port;

    private static HttpRequest.Builder request(int port, String path, String client) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(8))
                .header("X-Forwarded-For", client);
    }

    private static HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    private static void assertNotKept(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().firstValue("ETag")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"/api/v1/terms, 300, 198.51.100", "/api/v1/grades?code=ZZ%201, 3600, 203.0.113",
            "/api/v1/grades/summary?code=ZZ%201, 3600, 198.18.0", "/api/v1/instructors?name=Example, 3600, 192.0.2"})
    void termsAndGradesAreKeptBrieflyAndThenRevalidated(String path, int seconds, String network) throws Exception {
        var first = send(request(port, path, network + ".1"));
        assertThat(first.statusCode()).isEqualTo(200);
        assertThat(first.headers().allValues("Cache-Control")).containsExactly("max-age=" + seconds + ", public");
        // A weak validator stays valid when a proxy compresses the answer.
        var validator = first.headers().firstValue("ETag").orElseThrow();
        assertThat(validator).startsWith("W/\"");
        var second = send(request(port, path, network + ".2").header("If-None-Match", validator));
        assertThat(second.statusCode()).isEqualTo(304);
        assertThat(second.body()).isEmpty();
        for (var header : new String[] {"Cache-Control", "ETag", "Vary"}) {
            assertThat(second.headers().allValues(header)).as(header).isEqualTo(first.headers().allValues(header))
                    .isNotEmpty();
        }
        var other = send(request(port, path, network + ".3").header("If-None-Match", "W/\"other\""));
        assertThat(other.statusCode()).isEqualTo(200);
        assertThat(other.body()).isEqualTo(first.body());
        // This address has used its only request.
        var refused = send(request(port, path, network + ".1").header("If-None-Match", validator));
        assertThat(refused.statusCode()).isEqualTo(429);
        assertNotKept(refused);
    }

    /** The data notice lists what stays in a student's browser. What they looked up is not on it. */
    @ParameterizedTest
    @CsvSource({"/api/v1/terms, 198.51.100", "/api/v1/grades?code=ZZ%201, 203.0.113",
            "/api/v1/grades/summary?code=ZZ%201, 198.18.0", "/api/v1/instructors?name=Example, 192.0.2"})
    void theExtensionKeepsNothing(String path, String network) throws Exception {
        var website = send(request(port, path, network + ".4"));
        var extension = send(request(port, path, network + ".5")
                .header("Origin", "chrome-extension://abcdefghijklmnopabcdefghijklmnop")
                .header("If-None-Match", website.headers().firstValue("ETag").orElseThrow()));
        assertThat(extension.statusCode()).isEqualTo(200);
        assertThat(extension.body()).isEqualTo(website.body());
        assertNotKept(extension);
    }

    @ParameterizedTest
    @CsvSource({"/api/v1/health, 200", "/api/v1/meta, 200", "/api/v1/courses?term=T, 200",
            "/api/v1/courses/batch?term=T&codes=ZZ, 200", "/api/v1/courses/ZZ?term=T, 404", "/api/v1/grades, 400",
            "/api/v1/grades?code=%01, 400", "/api/v1/grades/summary, 400", "/api/v1/grades/summary?code=%01, 400",
            "/api/v1/instructors, 400", "/api/v1/instructors?name=%01, 400"})
    void otherAnswersAndErrorsAreNotKept(String path, int status) throws Exception {
        var response = send(request(port, path, "2001:db8:" + Integer.toHexString(path.hashCode() & 0xffff) + "::1"));
        assertThat(response.statusCode()).isEqualTo(status);
        assertNotKept(response);
    }

    @Test
    void schedulesAreNotKept() throws Exception {
        for (var body : List.of(CatalogLimitsTest.PREVIEW, "{")) {
            var response = send(request(port, "/api/v1/schedules/preview", "198.51.100.9")
                    .header("Content-Type", "application/json").POST(BodyPublishers.ofString(body)));
            assertThat(response.statusCode()).isEqualTo(body.equals("{") ? 400 : 200);
            assertNotKept(response);
        }
    }

    @Nested
    @NestedTestConfiguration(NestedTestConfiguration.EnclosingConfiguration.OVERRIDE)
    @SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
            "server.address=127.0.0.1", "spring.datasource.url=jdbc:postgresql://127.0.0.1:1/planner",
            "spring.flyway.enabled=false"})
    class DuringAnOutage {
        @LocalServerPort int outage;

        @ParameterizedTest
        @ValueSource(strings = {"/api/v1/terms", "/api/v1/grades?code=ZZ%201", "/api/v1/grades/summary?code=ZZ%201",
                "/api/v1/instructors?name=Example", "/api/v1/health"})
        void theOutageIsNotKept(String path) throws Exception {
            var response = send(request(outage, path, "198.51.100.1"));
            assertThat(response.statusCode()).isEqualTo(503);
            assertNotKept(response);
        }
    }
}
