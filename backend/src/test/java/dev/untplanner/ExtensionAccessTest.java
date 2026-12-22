package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Locale;

import static dev.untplanner.CatalogLimitsTest.PREVIEW;
import static org.assertj.core.api.Assertions.assertThat;

/** Requests from the extension, which holds no host permission, and from other origins. Two of each kind an hour. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"server.address=127.0.0.1",
        "planner.catalog.client-burst=2", "planner.catalog.client-interval=1h", "planner.schedule.client-burst=2",
        "planner.schedule.client-interval=1h"})
class ExtensionAccessTest {
    private static final String EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
    @LocalServerPort int port;

    private HttpRequest.Builder request(String path, String client) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(5))
                .header("X-Forwarded-For", client);
    }

    private HttpRequest.Builder preview(String client, String body) {
        return request("/api/v1/schedules/preview", client).header("Content-Type", "application/json")
                .POST(BodyPublishers.ofString(body));
    }

    private HttpRequest.Builder preflight(String path, String client, String origin, String method) {
        return request(path, client).header("Origin", origin).header("Access-Control-Request-Method", method)
                .header("Access-Control-Request-Headers", "content-type").method("OPTIONS", BodyPublishers.noBody());
    }

    private static HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    private static void assertReadableByTheExtension(HttpResponse<String> response) {
        var headers = response.headers();
        assertThat(headers.allValues("Access-Control-Allow-Origin")).containsExactly(EXTENSION);
        assertThat(headers.allValues("Access-Control-Expose-Headers")).containsExactly("Retry-After");
        assertThat(headers.map()).doesNotContainKey("access-control-allow-credentials");
        assertThat(headers.allValues("Vary")).containsOnlyOnce("Origin");
    }

    private static void assertNoGrant(HttpResponse<String> response) {
        assertThat(response.headers().map().keySet())
                .noneMatch(name -> name.toLowerCase(Locale.ROOT).startsWith("access-control-"));
    }

    @Test
    void theExtensionReadsAnswersAndRefusals() throws Exception {
        for (int i = 0; i < 2; i++) {
            var terms = send(request("/api/v1/terms", "198.51.100.1").header("Origin", EXTENSION));
            assertThat(terms.statusCode()).isEqualTo(200);
            assertReadableByTheExtension(terms);
            var schedule = send(preview("198.51.100.1", PREVIEW).header("Origin", EXTENSION));
            assertThat(schedule.statusCode()).isEqualTo(200);
            assertReadableByTheExtension(schedule);
        }
        for (var refused : List.of(request("/api/v1/terms", "198.51.100.1"), preview("198.51.100.1", PREVIEW))) {
            var response = send(refused.header("Origin", EXTENSION));
            assertThat(response.statusCode()).isEqualTo(429);
            assertThat(response.headers().firstValue("Retry-After")).contains("3600");
            assertReadableByTheExtension(response);
        }
    }

    @ParameterizedTest
    @CsvSource({"/api/v1/health, 200", "/api/v1/missing, 404", "/api/v1/grades, 400", "/api/v1/schedules/preview, 405",
            "/%61pi/v1/health, 200", "/api;x=1/v1/health, 200"})
    void theExtensionReadsErrors(String path, int status) throws Exception {
        var response = send(request(path, "198.51.100." + status % 250).header("Origin", EXTENSION));
        assertThat(response.statusCode()).isEqualTo(status);
        assertReadableByTheExtension(response);
    }

    @ParameterizedTest
    @CsvSource({"/api/v1/grades, code, 203.0.113.1", "/api/v1/grades/summary, code, 203.0.113.2",
            "/api/v1/instructors, name, 203.0.113.3"})
    void theExtensionReadsGradesAndWhyARequestForThemFailed(String path, String parameter, String client)
            throws Exception {
        for (var query : List.of("?" + parameter + "=Example", "")) {
            var response = send(request(path + query, client).header("Origin", EXTENSION));
            assertThat(response.statusCode()).isEqualTo(query.isEmpty() ? 400 : 200);
            assertReadableByTheExtension(response);
        }
    }

    @Test
    void theExtensionReadsWhyItsRequestBodyWasRefused() throws Exception {
        var response = send(preview("198.51.100.3", "{").header("Origin", EXTENSION));
        assertThat(response.statusCode()).isEqualTo(400);
        assertReadableByTheExtension(response);
    }

    @Test
    void preflightsAllowTheMethodsAndHeaderTheExtensionSends() throws Exception {
        for (var method : List.of("GET", "POST")) {
            var response = send(preflight("/api/v1/schedules/preview", "198.51.100.4", EXTENSION, method));
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.body()).isEmpty();
            assertReadableByTheExtension(response);
            assertThat(response.headers().allValues("Access-Control-Allow-Methods")).containsExactly("GET,POST");
            assertThat(response.headers().allValues("Access-Control-Allow-Headers")).containsExactly("content-type");
            assertThat(response.headers().allValues("Access-Control-Max-Age")).containsExactly("7200");
        }
        assertNoGrant(send(preflight("/api/v1/schedules/preview", "198.51.100.4", EXTENSION, "DELETE")));
        assertNoGrant(send(request("/api/v1/terms", "198.51.100.4").header("Origin", EXTENSION)
                .header("Access-Control-Request-Method", "GET").header("Access-Control-Request-Headers", "authorization")
                .method("OPTIONS", BodyPublishers.noBody())));
    }

    @Test
    void preflightsUseNoneOfAnAddressesRequests() throws Exception {
        for (var origin : List.of(EXTENSION, "https://example.org")) {
            for (int i = 0; i < 5; i++) {
                assertThat(send(preflight("/api/v1/terms", "198.51.100.5", origin, "GET")).statusCode()).isEqualTo(200);
                assertThat(send(preflight("/api/v1/schedules/preview", "198.51.100.5", origin, "POST")).statusCode())
                        .isEqualTo(200);
            }
        }
        for (int i = 0; i < 2; i++) {
            assertThat(send(request("/api/v1/terms", "198.51.100.5")).statusCode()).isEqualTo(200);
            assertThat(send(preview("198.51.100.5", PREVIEW)).statusCode()).isEqualTo(200);
        }
        assertThat(send(request("/api/v1/terms", "198.51.100.5")).statusCode()).isEqualTo(429);
        assertThat(send(preview("198.51.100.5", PREVIEW)).statusCode()).isEqualTo(429);
        // An address over its limit still gets a preflight's answer, so its browser can read the refusal that follows.
        assertReadableByTheExtension(send(preflight("/api/v1/terms", "198.51.100.5", EXTENSION, "GET")));
    }

    /**
     * Browsers send an Origin with the website's own POST requests. Behind a proxy that ends HTTPS or
     * rewrites the host, the planner sees another scheme and host than that Origin names, so the
     * request looks like one from another site. It must still be answered.
     */
    @ParameterizedTest
    @ValueSource(strings = {"", "X-Forwarded-Proto: https", "X-Forwarded-Host: planner.example.org",
            "X-Forwarded-Proto: https, X-Forwarded-Host: planner.example.org"})
    void theWebsitesOwnSchedulesPassAProxyThatChangesSchemeAndHost(String forwarded) throws Exception {
        var request = preview("198.51.100." + (20 + forwarded.length()), PREVIEW)
                .header("Origin", "https://planner.example.org");
        for (var header : forwarded.split(", ")) {
            if (!header.isEmpty()) request.header(header.split(": ")[0], header.split(": ")[1]);
        }
        var response = send(request);
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).startsWith("{\"plans\":[{");
        assertNoGrant(response);
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://example.org", "http://127.0.0.1", "null", "moz-extension://a", "not an origin",
            "https://chrome-extension.example.org", "https://example.org/?chrome-extension://a"})
    void otherOriginsGetAnAnswerButNoGrant(String origin) throws Exception {
        String client = "2001:db8:" + Integer.toHexString(origin.hashCode() & 0xffff) + "::1";
        for (var request : List.of(request("/api/v1/terms", client).header("Origin", origin),
                preview(client, PREVIEW).header("Origin", origin), preflight("/api/v1/terms", client, origin, "GET"))) {
            var response = send(request);
            assertThat(response.statusCode()).isEqualTo(200);
            assertNoGrant(response);
        }
    }

    /** Without this a cache could give the extension an answer stored for the website, which it could not read. */
    @Test
    void everyApiAnswerVariesByOrigin() throws Exception {
        for (var request : List.of(request("/api/v1/health", "198.51.100.7"),
                request("/api/v1/health", "198.51.100.7").header("Origin", "https://example.org"),
                request("/api/v1/missing", "198.51.100.7"))) {
            assertThat(send(request).headers().allValues("Vary")).containsOnlyOnce("Origin");
        }
    }

    @Test
    void pagesOutsideTheApiGrantNothing() throws Exception {
        for (var path : List.of("/", "/missing", "/apiary")) {
            assertNoGrant(send(request(path, "198.51.100.8").header("Origin", EXTENSION)));
            assertNoGrant(send(preflight(path, "198.51.100.8", EXTENSION, "GET")));
        }
    }
}
