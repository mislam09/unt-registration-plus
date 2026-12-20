package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import static java.net.http.HttpRequest.BodyPublishers;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class HttpContractTest {
    @LocalServerPort int port;

    private HttpResponse<String> post(HttpRequest.BodyPublisher body) throws Exception {
        var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/preview");
        var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json").POST(body).build();
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request, HttpResponse.BodyHandlers.ofString());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void limitsDeclaredAndChunkedBodiesBeforeDecoding(boolean chunked) throws Exception {
        byte[] bytes = new byte[JsonRequestLimit.MAX_BYTES + 1];
        var result = post(chunked ? BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(bytes))
                : BodyPublishers.ofByteArray(bytes));
        assertThat(result.statusCode()).isEqualTo(413);
        assertThat(result.body()).contains("256 KiB");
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
}
