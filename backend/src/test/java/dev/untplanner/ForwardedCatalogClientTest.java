package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import static dev.untplanner.HttpContractTest.BROWSER_HEADERS;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class ForwardedCatalogClientTest {
    @LocalServerPort int port;

    private HttpResponse<String> send(HttpClient client, String path, String forwardedFor) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(5)).header("X-Forwarded-For", forwardedFor);
        if (path.startsWith("/api/v1/schedules/")) {
            request.header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(CatalogLimitsTest.PREVIEW));
        }
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> preflight(HttpClient client, String forwardedFor) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/terms"))
                .timeout(Duration.ofSeconds(5)).header("X-Forwarded-For", forwardedFor)
                .header("Origin", "https://example.org").header("Access-Control-Request-Method", "GET")
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody());
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void limitsEachForwardedClientSeparately() throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            int admitted = 0;
            HttpResponse<String> response;
            while ((response = send(client, "/api/v1/terms", "198.51.100.57")).statusCode() == 200
                    && admitted < 1000) admitted++;
            assertThat(admitted).isGreaterThanOrEqualTo(300).isLessThan(1000);
            assertThat(response.statusCode()).isEqualTo(429);
            assertThat(response.headers().firstValue("Retry-After")).contains("1");
            assertThat(response.headers().firstValue("Content-Type")).hasValueSatisfying(
                    value -> assertThat(value).startsWith("application/problem+json"));
            assertThat(response.body()).isEqualTo("""
                    {"title":"Too Many Requests","status":429,"detail":"Too many catalog requests from this \
                    address. Try again shortly."}""");
            var refused = response;
            BROWSER_HEADERS.forEach((name, value) ->
                    assertThat(refused.headers().allValues(name)).containsExactly(value));
            assertThat(refused.headers().allValues("Cache-Control")).containsExactly("no-store");
            // A CORS preflight gets the same refusal rather than Spring Boot's error body. A token
            // returns every 50 ms, and an admitted preflight takes it.
            var preflight = preflight(client, "198.51.100.57");
            for (int i = 0; preflight.statusCode() == 200 && i < 100; i++) preflight = preflight(client, "198.51.100.57");
            assertThat(preflight.statusCode()).isEqualTo(429);
            assertThat(preflight.headers().firstValue("Content-Type"))
                    .isEqualTo(refused.headers().firstValue("Content-Type"));
            assertThat(preflight.headers().firstValue("Retry-After")).contains("1");
            assertThat(preflight.body()).isEqualTo(refused.body());
            // Tomcat rejects an encoded slash itself, before the limit applies.
            assertThat(send(client, "/api/v1/courses%2Fx", "198.51.100.57").statusCode()).isEqualTo(400);
            assertThat(send(client, "/api/v1/terms", "198.51.100.58").statusCode()).isEqualTo(200);
            // Health checks and scheduling do not draw on the catalog budget.
            assertThat(send(client, "/api/v1/health", "198.51.100.57").statusCode()).isEqualTo(200);
            assertThat(send(client, "/api/v1/schedules/preview", "198.51.100.57").statusCode()).isEqualTo(200);
        }
    }

    @Test
    void addressesInOneIpv6NetworkShareALimit() throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            int admitted = 0;
            while (send(client, "/api/v1/terms", "2001:db8:6:6::" + Integer.toHexString(admitted + 1))
                    .statusCode() == 200 && admitted < 1000) admitted++;
            assertThat(admitted).isGreaterThanOrEqualTo(300).isLessThan(1000);
            assertThat(send(client, "/api/v1/terms", "2001:db8:6:7::1").statusCode()).isEqualTo(200);
        }
    }
}
