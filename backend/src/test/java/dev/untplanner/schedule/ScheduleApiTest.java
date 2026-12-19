package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class ScheduleApiTest {
    private static final String BODY = """
            {"term":"fixture","courses":["ZZ 1"],"limit":5,
             "preferences":{"travelMinutes":20,"earliest":540,"latest":1020,"openOnly":true,
             "minimizeGaps":true,"fewerDays":false,"fewerTransfers":false,"shorterDays":false,
             "preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}
            """;
    @Autowired MockMvc http;

    @Test
    void generatesUsingRealSectionRecords() throws Exception {
        http.perform(post("/api/v1/schedules/generate").contentType("application/json").content(BODY))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].classes['ZZ 1'][1]").value("201"));
    }

    @Test
    void rejectsExpensiveOrInvalidQueries() throws Exception {
        for (var body : new String[]{BODY.replace(":5,",":500,"), BODY.replace("540","1300"),
                BODY.replace("540","539.5"), BODY.replace("540","null"), BODY + "{}",
                BODY.replace("ZZ 1","ZZ 1\",\"ZZ 1"), BODY.replace("\"blocked\":[]","\"blocked\":[null]")}) {
            http.perform(post("/api/v1/schedules/generate").contentType("application/json").content(body))
                    .andExpect(status().isBadRequest());
        }
    }

    @Test
    void distinguishesUnknownCourseFromNoSchedule() throws Exception {
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                .content(BODY.replace("ZZ 1","ZZ 9"))).andExpect(status().isUnprocessableEntity());
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                .content(BODY.replace("ZZ 1","ZZ 2"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.plans").isEmpty()).andExpect(jsonPath("$.reasons[0]").exists());
    }

    @Test
    void validatesAnonymousOptionsWithoutReadingTheCatalog() throws Exception {
        String preview = """
                {"groups":[{"slots":[{"id":1,"open":true,"preferred":false,"timing":"scheduled",
                "times":[{"day":3,"start":640,"end":810,"zone":2}]}],"options":[[1]]}],
                """ + BODY.substring(BODY.indexOf("\"limit\""));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(preview))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].classes.C0[0]").value("1"));
        for (String invalid : new String[]{preview.replace("[[1]]","[[2]]"),
                preview.replace("640","910"),preview.replace("[[1]]","[[1,1]]"),
                preview.replace("scheduled","async")}) {
            http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(invalid))
                    .andExpect(status().isBadRequest());
        }
    }
}
