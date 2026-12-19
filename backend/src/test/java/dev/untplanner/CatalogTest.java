package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class CatalogTest {
    @Autowired MockMvc http;

    @Test
    void termHasProvenance() throws Exception {
        http.perform(get("/api/v1/terms")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].kind").value("synthetic"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"q=zz1","q=logic","q=Alex","q=200","instructor=pat","mode=Hybrid",
            "subject=zz&day=2&from=790&to=850&campus=Discovery%20Park","status=Open&credits=3"})
    void findsMatchingCourseAndKeepsTheBundle(String query) throws Exception {
        http.perform(get(java.net.URI.create("/api/v1/courses?term=fixture&" + query)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].code").value("ZZ 1"))
                .andExpect(jsonPath("$.items[0].sections[0].instructors.length()").value(2))
                .andExpect(jsonPath("$.items[0].options[0][1]").value("201"))
                .andExpect(jsonPath("$.items[0].matches[0]").value("200"));
    }

    @Test
    void matchesMultipleInstructorsOnceAndKeepsOtherSectionsForContext() throws Exception {
        http.perform(get("/api/v1/courses?term=fixture&instructor=test&q=logic&credits=3"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].matches").value(org.hamcrest.Matchers.contains("200")))
                .andExpect(jsonPath("$.items[0].sections.length()").value(2));
    }

    @ParameterizedTest
    @ValueSource(strings = {"q=Alex&day=3", "q=Alex&instructor=Pat&mode=Web", "instructor=Pat&day=3",
            "q=200&credits=4", "q=200&day=3", "q=Alex&status=Closed", "q=%25", "q=ZZ_1"})
    void allFiltersMustMatchTheSameSection(String query) throws Exception {
        http.perform(get(java.net.URI.create("/api/v1/courses?term=fixture&" + query)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void sameMeetingMustSatisfyAllConditions() throws Exception {
        http.perform(get("/api/v1/courses?term=fixture&day=2&campus=Denton"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void paginatesAndBatches() throws Exception {
        http.perform(get("/api/v1/courses?term=fixture&limit=1"))
                .andExpect(jsonPath("$.hasMore").value(true));
        http.perform(get("/api/v1/courses?term=fixture&limit=1&offset=1"))
                .andExpect(jsonPath("$.items[0].code").value("ZZ 2"))
                .andExpect(jsonPath("$.hasMore").value(false));
        http.perform(get("/api/v1/courses/batch").param("term","fixture").param("codes","ZZ 1","ZZ 2"))
                .andExpect(jsonPath("$.length()").value(2));
    }

    @ParameterizedTest
    @ValueSource(strings = {"limit=41","offset=-1","from=800&to=400","day=0","status=bogus"})
    void rejectsInvalidInput(String query) throws Exception {
        http.perform(get("/api/v1/courses?term=fixture&" + query)).andExpect(status().isBadRequest());
    }

    @Test
    void gradeCountsIncludeWithdrawalsAndSource() throws Exception {
        http.perform(get("/api/v1/grades").param("code","ZZ 1"))
                .andExpect(jsonPath("$[0].sample").value(12))
                .andExpect(jsonPath("$[0].counts.W").value(2))
                .andExpect(jsonPath("$[0].source").value("Historical test fixture"));
    }

    @Test
    void missingCourseReturns404() throws Exception {
        http.perform(get("/api/v1/courses/{code}","ZZ 9").param("term","fixture"))
                .andExpect(status().isNotFound());
    }
}
