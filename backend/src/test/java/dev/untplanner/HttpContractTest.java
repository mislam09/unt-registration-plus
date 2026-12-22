package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static java.net.http.HttpRequest.BodyPublishers;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class HttpContractTest {
    static final Map<String,String> BROWSER_HEADERS = Map.of(
            "Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; "
                    + "frame-ancestors 'none'; form-action 'self'",
            "Cross-Origin-Opener-Policy", "same-origin",
            "Cross-Origin-Resource-Policy", "same-origin",
            "Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
            "Referrer-Policy", "no-referrer",
            "X-Content-Type-Options", "nosniff");
    @LocalServerPort int port;

    private HttpResponse<String> post(HttpRequest.BodyPublisher body) throws Exception {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/preview");
        return send(HttpRequest.newBuilder(uri).header("Content-Type", "application/json").POST(body));
    }

    private HttpResponse<String> send(String method, String path) throws Exception {
        return send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .method(method, BodyPublishers.noBody()));
    }

    private HttpResponse<String> send(HttpRequest.Builder request) throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.timeout(Duration.ofSeconds(5)).build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void limitsDeclaredAndChunkedBodiesBeforeDecoding(boolean chunked) throws Exception {
        byte[] bytes = new byte[JsonRequestLimit.MAX_BYTES + 1];
        var result = post(chunked ? BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(bytes))
                : BodyPublishers.ofByteArray(bytes));
        assertThat(result.statusCode()).isEqualTo(413);
        assertThat(result.body()).contains("256 KiB").isEqualTo("""
                {"title":"Content Too Large","status":413,"detail":"Request exceeds 256 KiB. \
                Reduce the number of sections."}""");
        assertThat(result.headers().firstValue("Content-Type")).hasValueSatisfying(
                value -> assertThat(value).startsWith("application/problem+json"));
    }

    @Test
    void controlCharactersInQueriesReturnProblemDetails() throws Exception {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/courses?term=fixture&q=a%00b");
        HttpResponse<String> result;
        try (var client = HttpClient.newHttpClient()) {
            result = client.send(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5)).build(),
                    HttpResponse.BodyHandlers.ofString());
        }
        assertThat(result.statusCode()).isEqualTo(400);
        assertThat(result.headers().firstValue("Content-Type")).hasValueSatisfying(
                value -> assertThat(value).startsWith("application/problem+json"));
        assertThat(result.headers().firstValue("X-Content-Type-Options")).contains("nosniff");
    }

    @Test
    void validationDoesNotEchoTheSubmittedPayload() throws Exception {
        var result = post(BodyPublishers.ofString("{\"unrecognized\":\"private-value\"}"));
        assertThat(result.statusCode()).isEqualTo(400);
        assertThat(result.body()).doesNotContain("private-value", "unrecognized", "Exception");
        assertThat(result.headers().firstValue("X-Content-Type-Options")).contains("nosniff");
        assertThat(result.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(result.headers().firstValue("Content-Security-Policy")).hasValueSatisfying(
                value -> assertThat(value).contains("frame-ancestors 'none'"));
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void logsNoAddressesQueriesOrBodiesForRejectedRequests(CapturedOutput output) throws Exception {
        var base = "http://127.0.0.1:" + port + "/api/v1/";
        var body = post(BodyPublishers.ofString("{\"unrecognized\":\"private-value\"}"));
        var method = send(HttpRequest.newBuilder(URI.create(base + "terms?private-query=1"))
                .header("X-Forwarded-For", "203.0.113.7").DELETE());
        var path = send(HttpRequest.newBuilder(URI.create(base + "private-path?private-query=2"))
                .header("X-Forwarded-For", "203.0.113.7"));
        assertThat(body.statusCode()).isEqualTo(400);
        assertThat(method.statusCode()).isEqualTo(405);
        assertThat(path.statusCode()).isEqualTo(404);
        assertThat(path.body()).contains("No static resource api/v1/private-path.").doesNotContain("private-query");
        assertThat(output).contains("Rejected a request method that the path does not support")
                .doesNotContain("private-value", "private-query", "private-path", "203.0.113.7", "DELETE");
    }

    @ParameterizedTest
    @CsvSource({"DELETE, /api/v1/terms, GET", "PRIVATE-METHOD, /api/v1/terms, GET",
            "GET, /api/v1/schedules/preview, POST"})
    @ExtendWith(OutputCaptureExtension.class)
    void unsupportedMethodsGetAFixedDetailAndTheAllowHeader(String method, String path, String allowed,
            CapturedOutput output) throws Exception {
        var result = send(method, path);
        assertThat(result.statusCode()).isEqualTo(405);
        assertThat(result.body()).isEqualTo("""
                {"title":"Method Not Allowed","status":405,"detail":"The request method is not supported \
                for this path."}""");
        assertThat(result.headers().firstValue("Content-Type")).hasValueSatisfying(
                value -> assertThat(value).startsWith("application/problem+json"));
        assertThat(result.headers().allValues("Allow")).containsExactly(allowed);
        BROWSER_HEADERS.forEach((name, value) -> assertThat(result.headers().allValues(name)).containsExactly(value));
        // Spring's own warning quoted the method. PRIVATE-METHOD appears nowhere else.
        assertThat(output).contains("Rejected a request method that the path does not support")
                .doesNotContain("'" + method + "'", "PRIVATE-METHOD");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void traceRefusalNamesThePathWithoutItsQuery(CapturedOutput output) throws Exception {
        var result = send("TRACE", "/api/v1/private-path?private-query=3");
        assertThat(result.statusCode()).isEqualTo(405);
        assertThat(result.headers().firstValue("Content-Type")).hasValueSatisfying(
                value -> assertThat(value).startsWith("application/json"));
        assertThat(result.body()).contains("\"path\":\"/api/v1/private-path\"").doesNotContain("private-query");
        assertThat(output).doesNotContain("private-path", "private-query");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void rejectsUndecodableOrExcessParametersWithoutRepeatingThem(CapturedOutput output) throws Exception {
        for (var path : List.of("/api/v1/courses?term=fixture&q=private-value%E9",
                "/api/v1/grades?code=private-grade%FF", "/api/v1/grades/summary?code=private-grade%FF",
                "/api/v1/instructors?name=private-name%E9",
                "/api/v1/courses/batch?term=fixture&codes=ZZ%201&private-name%E9=1",
                "/api/v1/courses/ZZ%201?term=private-term%C3", "/api/v1/grades?code=ZZ%201" + "&x=1".repeat(1000))) {
            var result = send("GET", path);
            assertThat(result.statusCode()).isEqualTo(400);
            assertThat(result.body()).isEqualTo("""
                    {"title":"Bad Request","status":400,"detail":"Query parameters must be UTF-8 \
                    percent-encoded, at most 1,000 in all."}""");
            assertThat(result.headers().firstValue("Content-Type")).hasValueSatisfying(
                    value -> assertThat(value).startsWith("application/problem+json"));
            BROWSER_HEADERS.forEach((name, value) -> assertThat(result.headers().allValues(name)).containsExactly(value));
            assertThat(result.headers().allValues("Cache-Control")).containsExactly("no-store");
        }
        var limit = send("GET", "/api/v1/grades?code=ZZ%201" + "&x=1".repeat(999));
        assertThat(limit.statusCode()).isEqualTo(200);
        assertThat(limit.body()).isEqualTo("{\"records\":[],\"coverage\":[]}");
        assertThat(output).doesNotContain("private-", "InvalidParameterException", "Parameter [");
    }

    @ParameterizedTest
    @ValueSource(strings = {"OPTIONS", "GET", "POST"})
    void grantsNoCrossOriginAccess(String method) throws Exception {
        var result = send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/preview"))
                .header("Origin", "https://example.org").header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "content-type").header("Content-Type", "application/json")
                .method(method, BodyPublishers.ofString("{}")));
        assertThat(result.headers().map().keySet())
                .noneMatch(name -> name.toLowerCase(Locale.ROOT).startsWith("access-control-"));
    }

    @ParameterizedTest
    @CsvSource({"GET, /api/v1/health, 200, true", "GET, /api/v1/missing, 404, true", "GET, /missing, 404, false",
            "GET, /api/v1/courses%2Fx, 400, true", "GET, /META-INF/MANIFEST.MF, 404, false",
            "TRACE, /api/v1/health, 405, true", "GET, /%61pi/v1/health, 200, true",
            "GET, /api;x=1/v1/health, 200, true"})
    void everyResponseCarriesTheBrowserHeadersOnce(String method, String path, int status, boolean api)
            throws Exception {
        var result = send(method, path);
        assertThat(result.statusCode()).isEqualTo(status);
        BROWSER_HEADERS.forEach((name, value) -> assertThat(result.headers().allValues(name)).containsExactly(value));
        assertThat(result.headers().allValues("Cache-Control")).isEqualTo(api ? List.of("no-store") : List.of());
    }
}
