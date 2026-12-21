package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class ForwardedClientTest {
    private static final String PREVIEW = """
            {"groups":[{"slots":[{"id":1,"open":true,"preferred":false,"timing":"scheduled",
            "times":[{"day":3,"start":640,"end":810,"zone":2}]}],"options":[[1]]}],"limit":1,
            "preferences":{"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,
            "minimizeGaps":true,"fewerDays":false,"fewerTransfers":false,"shorterDays":false,
            "preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}
            """;
    @LocalServerPort int port;

    private HttpResponse<String> preview(HttpClient client, String forwardedFor) throws Exception {
        return preview(client, forwardedFor, PREVIEW);
    }

    private HttpResponse<String> preview(HttpClient client, String forwardedFor, String body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/preview"))
                .timeout(Duration.ofSeconds(5)).header("Content-Type", "application/json")
                .header("X-Forwarded-For", forwardedFor).POST(HttpRequest.BodyPublishers.ofString(body)).build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void limitsEachForwardedClientSeparately() throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            int admitted = 0;
            HttpResponse<String> response;
            while ((response = preview(client, "198.51.100.7")).statusCode() == 200 && admitted < 200) admitted++;
            assertThat(admitted).isGreaterThanOrEqualTo(60).isLessThan(200);
            assertThat(response.statusCode()).isEqualTo(429);
            assertThat(response.headers().firstValue("Retry-After")).contains("1");
            assertThat(response.body()).contains("Too many schedule requests");
            assertThat(preview(client, "198.51.100.8").statusCode()).isEqualTo(200);
        }
    }

    @Test
    void addressesInOneIpv6NetworkShareALimit() throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            int admitted = 0;
            while (preview(client, "2001:db8:5:6::" + Integer.toHexString(admitted + 1)).statusCode() == 200
                    && admitted < 200) admitted++;
            assertThat(admitted).isGreaterThanOrEqualTo(60).isLessThan(200);
            assertThat(preview(client, "2001:db8:5:7::1").statusCode()).isEqualTo(200);
        }
    }

    @Test
    void refusesALimitedAddressBeforeReadingItsRequest() throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            HttpResponse<String> refused, unread;
            int tries = 0;
            // A token returns every 250 ms. If one returns just before the unreadable request, that request
            // is admitted and gets 400, so use up the tokens again. A server that read the body before
            // checking the limit would answer 400 on every try.
            do {
                int admitted = 0;
                while ((refused = preview(client, "198.51.100.9")).statusCode() == 200 && admitted < 200) admitted++;
                unread = preview(client, "198.51.100.9", "{");
            } while (unread.statusCode() == 400 && ++tries < 10);
            assertThat(refused.statusCode()).isEqualTo(429);
            assertThat(refused.body()).isEqualTo("{\"title\":\"Too Many Requests\",\"status\":429,"
                    + "\"detail\":\"Too many schedule requests at once. Try again shortly.\"}");
            // A body that cannot be parsed gets the same refusal, so it was never read.
            assertThat(unread.statusCode()).isEqualTo(429);
            assertThat(unread.body()).isEqualTo(refused.body());
            for (var header : List.of("Content-Type", "Retry-After", "Cache-Control", "Content-Security-Policy")) {
                assertThat(unread.headers().allValues(header)).as(header).isEqualTo(refused.headers().allValues(header))
                        .isNotEmpty();
            }
            assertThat(unread.headers().firstValue("Content-Type")).contains("application/problem+json");
            assertThat(preview(client, "198.51.100.10", "{").statusCode()).isEqualTo(400);
            // Requests that carry no search are left alone.
            var uri = URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/preview");
            var unknown = URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/unknown");
            for (var address : List.of("198.51.100.9", "198.51.100.10")) {
                var options = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5))
                        .header("X-Forwarded-For", address).method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                        .build();
                assertThat(client.send(options, HttpResponse.BodyHandlers.ofString()).statusCode()).as(address)
                        .isEqualTo(200);
                var other = HttpRequest.newBuilder(unknown).timeout(Duration.ofSeconds(5))
                        .header("Content-Type", "application/json").header("X-Forwarded-For", address)
                        .POST(HttpRequest.BodyPublishers.ofString(PREVIEW)).build();
                assertThat(client.send(other, HttpResponse.BodyHandlers.ofString()).statusCode()).as(address)
                        .isEqualTo(404);
            }
        }
    }
}
