package dev.untplanner;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.NestedTestConfiguration;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class MetaControllerTest {
    @Autowired MockMvc http;

    @Test
    void servesEveryReleaseAndSaysNothingByDefault() throws Exception {
        http.perform(get("/api/v1/meta")).andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().string("""
                        {"apiVersion":1,"minExtensionVersion":"1.0.0","notice":null}"""));
    }

    @Nested
    @NestedTestConfiguration(NestedTestConfiguration.EnclosingConfiguration.OVERRIDE)
    @SpringBootTest(properties = {"planner.min-extension-version=1.2.10", "planner.notice= Closed Sunday 6-8 am. ",
            "spring.datasource.url=jdbc:postgresql://127.0.0.1:1/planner", "spring.flyway.enabled=false"})
    @AutoConfigureMockMvc
    class Configured {
        @Autowired MockMvc configured;

        /** A notice matters most during an outage, so it does not depend on the database. */
        @Test
        void answersWithTheConfiguredValuesWhileTheDatabaseIsDown() throws Exception {
            configured.perform(get("/api/v1/meta")).andExpect(status().isOk()).andExpect(content().string("""
                    {"apiVersion":1,"minExtensionVersion":"1.2.10","notice":"Closed Sunday 6-8 am."}"""));
        }
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = "  ")
    void aBlankNoticeIsNone(String notice) {
        assertThat(new MetaController("1.0.0", notice).meta().notice()).isNull();
    }

    /** Installed copies ignore an answer whose minimum they cannot compare, its notice included. */
    @ParameterizedTest
    @ValueSource(strings = {"", "v1.0.0", "1.0.0-beta", "1.", "1.2.3.4.5", "latest"})
    void startupRequiresAComparableMinimum(String minimum) {
        assertThatThrownBy(() -> new MetaController(minimum, "")).isInstanceOf(IllegalArgumentException.class)
                .hasMessageStartingWith("planner.min-extension-version");
    }
}
