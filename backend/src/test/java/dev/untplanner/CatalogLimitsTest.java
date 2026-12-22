package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Two catalog and two scheduling requests per client an hour, with two clients' catalog budgets kept. */
@SpringBootTest(properties = {"planner.catalog.client-burst=2", "planner.catalog.client-interval=1h",
        "planner.catalog.tracked-clients=2", "planner.schedule.client-burst=2", "planner.schedule.client-interval=1h"})
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class CatalogLimitsTest {
    static final String PREVIEW = """
            {"groups":[{"slots":[{"id":1,"open":true,"preferred":false,"timing":"scheduled",
            "times":[{"day":3,"start":640,"end":810,"zone":2}]}],"options":[[1]]}],"limit":1,
            "preferences":{"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,
            "minimizeGaps":true,"fewerDays":false,"fewerTransfers":false,"shorterDays":false,
            "preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}
            """;
    private static final String GENERATE = """
            {"term":"fixture","courses":["ZZ 1"],"limit":5,
             "preferences":{"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,
             "minimizeGaps":true,"fewerDays":false,"fewerTransfers":false,"shorterDays":false,
             "preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}
            """;
    private static final String REFUSED = """
            {"title":"Too Many Requests","status":429,"detail":"Too many requests at once. Try \
            again shortly."}""";
    @Autowired MockMvc http;

    private ResultActions read(String client, String path) throws Exception {
        return http.perform(from(client, get(URI.create(path))));
    }

    private ResultActions preview(String client) throws Exception {
        return http.perform(from(client, post("/api/v1/schedules/preview")
                .contentType(MediaType.APPLICATION_JSON).content(PREVIEW)));
    }

    private ResultActions generate(String client) throws Exception {
        return http.perform(from(client, post("/api/v1/schedules/generate")
                .contentType(MediaType.APPLICATION_JSON).content(GENERATE)));
    }

    private ResultActions preflight(String client) throws Exception {
        return http.perform(from(client, options(URI.create("/api/v1/courses?term=fixture&q=zz"))
                .header("Origin", "https://example.org").header("Access-Control-Request-Method", "GET")));
    }

    private static MockHttpServletRequestBuilder from(String client, MockHttpServletRequestBuilder request) {
        return request.with(r -> {
            r.setRemoteAddr(client);
            return r;
        });
    }

    private static void refused(ResultActions result, long seconds) throws Exception {
        result.andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", String.valueOf(seconds)))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(content().string(REFUSED));
    }

    // Unknown paths and invalid parameters cost a token too, since the limit applies first.
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            198.51.100.1 | 198.51.100.11 | /api/v1/terms                                        | 200
            198.51.100.2 | 198.51.100.12 | /api/v1/courses?term=fixture&q=zz                    | 200
            198.51.100.3 | 198.51.100.13 | /api/v1/courses/batch?term=fixture&codes=ZZ%201,ZZ%202 | 200
            198.51.100.4 | 198.51.100.14 | /api/v1/courses/ZZ%201?term=fixture                  | 200
            198.51.100.5 | 198.51.100.15 | /api/v1/grades?code=ZZ%201                           | 200
            198.51.100.6 | 198.51.100.16 | /api/v1/courses/ZZ%209?term=fixture                  | 404
            198.51.100.7 | 198.51.100.17 | /api/v1/courses?term=fixture&day=9                   | 400
            198.51.100.8 | 198.51.100.18 | /api/v1/missing                                      | 404
            198.51.100.9 | 198.51.100.19 | /api/v1/schedules/missing                            | 404
            198.51.100.21 | 198.51.100.22 | /api/v1/instructors?name=Example&name=Another      | 200
            198.51.100.23 | 198.51.100.24 | /api/v1/grades/summary?code=ZZ%201&code=ZZ%202     | 200
            """)
    void eachReadEndpointRefusesAClientOverItsBurst(String client, String other, String path, int status)
            throws Exception {
        for (int i = 0; i < 2; i++) read(client, path).andExpect(status().is(status));
        refused(read(client, path), 3600);
        refused(read(client, "/api/v1/terms"), 3600);
        read(other, path).andExpect(status().is(status));
    }

    @Test
    void healthChecksAreNeverLimited() throws Exception {
        for (int i = 0; i < 2; i++) read("198.51.100.20", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.20", "/api/v1/terms"), 3600);
        for (int i = 0; i < 10; i++) read("198.51.100.20", "/api/v1/health").andExpect(status().isOk());
    }

    @Test
    void schedulingAndCatalogReadsHaveSeparateBudgets() throws Exception {
        for (int i = 0; i < 2; i++) read("198.51.100.30", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.30", "/api/v1/terms"), 3600);
        for (int i = 0; i < 2; i++) preview("198.51.100.30").andExpect(status().isOk());
        preview("198.51.100.30").andExpect(status().isTooManyRequests()).andExpect(
                jsonPath("$.detail").value("Too many schedule requests at once. Try again shortly."));

        for (int i = 0; i < 2; i++) preview("198.51.100.31").andExpect(status().isOk());
        preview("198.51.100.31").andExpect(status().isTooManyRequests());
        for (int i = 0; i < 2; i++) read("198.51.100.31", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.31", "/api/v1/terms"), 3600);

        for (int i = 0; i < 2; i++) read("198.51.100.32", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.32", "/api/v1/terms"), 3600);
        for (int i = 0; i < 2; i++) generate("198.51.100.32").andExpect(status().isOk());
        generate("198.51.100.32").andExpect(status().isTooManyRequests()).andExpect(
                jsonPath("$.detail").value("Too many schedule requests at once. Try again shortly."));
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void preflightsAreNotCountedAndRefusalsNotLogged(CapturedOutput output) throws Exception {
        for (int i = 0; i < 3; i++) preflight("198.51.100.50").andExpect(status().isOk());
        for (int i = 0; i < 2; i++) read("198.51.100.50", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.50", "/api/v1/terms"), 3600);
        preflight("198.51.100.50").andExpect(status().isOk());
        refused(read("198.51.100.50", "/api/v1/terms"), 3600);
        assertThat(output).doesNotContain("TOO_MANY_REQUESTS", "HandlerExceptionResolver");
    }

    // Spring refuses an unsupported method while it looks up the handler, before the limit applies.
    @Test
    void unsupportedMethodsAreNotCounted() throws Exception {
        for (int i = 0; i < 3; i++) {
            http.perform(from("198.51.100.60", post("/api/v1/terms"))).andExpect(status().isMethodNotAllowed());
            http.perform(from("198.51.100.60", get("/api/v1/schedules/generate")))
                    .andExpect(status().isMethodNotAllowed());
        }
        for (int i = 0; i < 2; i++) read("198.51.100.60", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.60", "/api/v1/terms"), 3600);
        http.perform(from("198.51.100.60", post("/api/v1/terms"))).andExpect(status().isMethodNotAllowed());
    }

    @Test
    void addressesInOneIpv6NetworkShareABudget() throws Exception {
        read("2001:db8:7:1::a", "/api/v1/terms").andExpect(status().isOk());
        read("2001:db8:7:1:ffff::b", "/api/v1/terms").andExpect(status().isOk());
        refused(read("2001:db8:7:1::c", "/api/v1/terms"), 3600);
        read("2001:db8:7:2::a", "/api/v1/terms").andExpect(status().isOk());
    }

    @Test
    void onlyTheConfiguredNumberOfClientsIsRemembered() throws Exception {
        for (int i = 0; i < 2; i++) read("198.51.100.40", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.40", "/api/v1/terms"), 3600);
        read("198.51.100.41", "/api/v1/terms").andExpect(status().isOk());
        refused(read("198.51.100.40", "/api/v1/terms"), 3600);
        // A third client makes the planner forget the least recently seen one.
        read("198.51.100.41", "/api/v1/terms").andExpect(status().isOk());
        read("198.51.100.42", "/api/v1/terms").andExpect(status().isOk());
        read("198.51.100.40", "/api/v1/terms").andExpect(status().isOk());
    }
}
