package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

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
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/schedules/preview"))
                .timeout(Duration.ofSeconds(5)).header("Content-Type", "application/json")
                .header("X-Forwarded-For", forwardedFor).POST(HttpRequest.BodyPublishers.ofString(PREVIEW)).build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void limitsEachForwardedClientSeparately() throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            int admitted = 0;
            HttpResponse<String> response;
            while ((response = preview(client, "198.51.100.7")).statusCode() == 200 && admitted < 200) admitted++;
            assertThat(admitted).isGreaterThanOrEqualTo(30).isLessThan(200);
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
            assertThat(admitted).isGreaterThanOrEqualTo(30).isLessThan(200);
            assertThat(preview(client, "2001:db8:5:7::1").statusCode()).isEqualTo(200);
        }
    }
}
