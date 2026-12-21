package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.convert.ApplicationConversionService;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.ErrorResponseException;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Every catalog limit keeps its default. */
@SpringBootTest(classes = CatalogLimits.class, webEnvironment = SpringBootTest.WebEnvironment.NONE)
class DefaultCatalogLimitsTest {
    private static final long INTERVAL = 50_000_000;
    @Autowired CatalogLimits limits;

    private boolean admits(String client) {
        var request = new MockHttpServletRequest("GET", "/api/v1/terms");
        request.setRemoteAddr(client);
        try {
            return limits.preHandle(request, new MockHttpServletResponse(), new Object());
        } catch (ErrorResponseException refused) {
            assertThat(refused.getHeaders().getFirst("Retry-After")).isEqualTo("1");
            return false;
        }
    }

    private int admitted(String client) {
        int admitted = 0;
        while (admitted < 10_000 && admits(client)) admitted++;
        return admitted;
    }

    @Test
    void oneAddressMaySendABurstOf300AndThenOneRequestPer50Milliseconds() throws Exception {
        long started = System.nanoTime();
        int burst = admitted("campus");
        long emptied = System.nanoTime();
        // Tokens also return while the burst is being used.
        assertThat(burst).isBetween(300, 300 + (int) ((emptied - started) / INTERVAL) + 1);
        Thread.sleep(500);
        long resumed = System.nanoTime();
        int refilled = admitted("campus");
        long finished = System.nanoTime();
        assertThat(refilled).isBetween((int) ((resumed - emptied) / INTERVAL) - 1,
                300 + (int) ((finished - started) / INTERVAL) + 1 - burst);
    }

    @Test
    void theLast4096ClientsAreRemembered() {
        assertThat(admitted("first")).isGreaterThanOrEqualTo(300);
        for (int i = 1; i < 4096; i++) assertThat(admits("other " + i)).isTrue();
        // The least recently seen of 4,096 clients is still remembered, so it gets only the
        // tokens returned since, not a new burst.
        assertThat(admitted("first")).isLessThan(300);
        for (int i = 1; i < 4096; i++) assertThat(admits("next " + i)).isTrue();
        // One more client makes the planner forget it.
        assertThat(admits("last")).isTrue();
        assertThat(admitted("first")).isGreaterThanOrEqualTo(300);
    }

    @Test
    void startupRequiresAPositiveBurstIntervalAndClientCount() {
        var runner = new ApplicationContextRunner()
                .withInitializer(context -> context.getBeanFactory()
                        .setConversionService(ApplicationConversionService.getSharedInstance()))
                .withUserConfiguration(CatalogLimits.class);
        runner.withPropertyValues("planner.catalog.client-burst=1", "planner.catalog.client-interval=1ns",
                "planner.catalog.tracked-clients=1").run(context -> assertThat(context).hasNotFailed());
        for (var invalid : List.of("planner.catalog.client-burst=0", "planner.catalog.client-interval=0s",
                "planner.catalog.client-interval=-1ms", "planner.catalog.tracked-clients=0",
                "planner.catalog.client-interval=300000d")) {
            runner.withPropertyValues(invalid).run(context -> assertThat(context).as(invalid).getFailure().rootCause()
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining(invalid.substring(0, invalid.indexOf('='))));
        }
        runner.withPropertyValues("planner.catalog.client-burst=2000000000", "planner.catalog.client-interval=1h")
                .run(context -> assertThat(context).getFailure().rootCause().hasMessage(
                        "planner.catalog.client-burst times planner.catalog.client-interval is too long"));
    }
}
