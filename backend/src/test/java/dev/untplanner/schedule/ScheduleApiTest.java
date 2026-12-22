package dev.untplanner.schedule;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

import java.util.Collections;
import java.util.List;
import java.util.StringJoiner;

import static org.assertj.core.api.Assertions.assertThat;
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
    @Autowired JsonMapper json;

    @Test
    void generatesUsingRealSectionRecords() throws Exception {
        http.perform(post("/api/v1/schedules/generate").contentType("application/json").content(BODY))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].classes['ZZ 1'][1]").value("201"))
                .andExpect(jsonPath("$.truncated").value(false)).andExpect(jsonPath("$.busy").doesNotExist());
    }

    @Test
    void namesABusyCutoffOnlyWhenOneHappened() {
        var busy = new Scheduler.Result(List.of(), List.of(), null, 1, 0, 0, true, true);
        assertThat(json.writeValueAsString(busy)).endsWith("\"truncated\":true,\"busy\":true}");
        var limited = new Scheduler.Result(List.of(), List.of(), null, 1, 0, 0, true, false);
        assertThat(json.writeValueAsString(limited)).endsWith("\"truncated\":true}");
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
    void rejectsDuplicateMembers() throws Exception {
        var requests = new String[][]{{"generate", BODY.replace("\"limit\":5,", "\"limit\":5,\"limit\":2,"), "limit"},
                {"generate", BODY.replace("\"openOnly\":true,", "\"openOnly\":true,\"openOnly\":false,"),
                        "preferences.openOnly"},
                {"preview", preview(time(1, 600, 660, ",\"zone\":2")), "groups[0].slots[0].times[0].zone"}};
        for (var request : requests) {
            http.perform(post("/api/v1/schedules/" + request[0]).contentType("application/json").content(request[1]))
                    .andExpect(status().isBadRequest()).andExpect(content().string("""
                            {"title":"Bad Request","status":400,"detail":"%s is repeated"}""".formatted(request[2])));
        }
    }

    @Test
    void distinguishesUnknownCourseFromNoSchedule() throws Exception {
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                .content(BODY.replace("ZZ 1","ZZ 9"))).andExpect(status().isUnprocessableContent())
                .andExpect(content().string("""
                        {"title":"Unprocessable Content","status":422,"detail":"Course not offered in term"}"""));
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                .content(BODY.replace("ZZ 1","ZZ 2"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.plans").isEmpty()).andExpect(jsonPath("$.reasons[0]").exists());
    }

    @Test
    void namesStalePinsAndIgnoresStaleExclusions() throws Exception {
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                .content(BODY.replace("\"pinned\":[]","\"pinned\":[\"999\"]"))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Pinned section 999 is not listed for these courses. Unpin to continue."));
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                .content(BODY.replace("\"excluded\":[]","\"excluded\":[\"999\"]"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.plans[0].classes['ZZ 1'][0]").value("200"));
    }

    @Test
    void rejectsPreviewsBeyondOptionAndMeetingLimits() throws Exception {
        String tail = BODY.substring(BODY.indexOf("\"limit\""));
        // Five courses with a hundred options each, at times of their own or half of them shared.
        for (boolean shared : new boolean[]{false, true}) {
            var groups = new StringJoiner(",");
            for (int g = 0; g < 5; g++) {
                var slots = new StringJoiner(",");
                var options = new StringJoiner(",");
                for (int s = 1; s <= 100; s++) {
                    int id = 100 * g + s, start = 540 + 90 * g + (shared ? s / 2 : s) % 60;
                    slots.add("{\"id\":" + id + ",\"open\":true,\"preferred\":false,\"timing\":\"scheduled\",\"times\":["
                            + "{\"day\":" + (s > 50 ? 1 : 2) + ",\"start\":" + start + ",\"end\":" + (start + 20)
                            + ",\"zone\":0}]}");
                    options.add("[" + id + "]");
                }
                groups.add("{\"slots\":[" + slots + "],\"options\":[" + options + "]}");
            }
            var answer = http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                    .content("{\"groups\":[" + groups + "]," + tail));
            if (shared) {
                answer.andExpect(status().isOk()).andExpect(jsonPath("$.plans").isNotEmpty());
            } else {
                answer.andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.detail").value("These courses have too many combinations to compare. Pin a section of one course to narrow them down."));
            }
        }

        var times = new StringJoiner(",");
        for (int t = 0; t < 12; t++) times.add("{\"day\":1,\"start\":" + (600 + t) + ",\"end\":" + (601 + t) + ",\"zone\":0}");
        var slots = new StringJoiner(",");
        for (int s = 1; s <= 6; s++) {
            slots.add("{\"id\":" + s + ",\"open\":true,\"preferred\":false,\"timing\":\"scheduled\",\"times\":[" + times + "]}");
        }
        String options = String.join(",", Collections.nCopies(120, "[1,2,3,4,5,6]"));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                .content("{\"groups\":[{\"slots\":[" + slots + "],\"options\":[" + options + "]}]," + tail))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value("Too many meeting blocks"));
    }

    @Test
    void comparesCourseCodesAsTheCatalogDoes() throws Exception {
        for (String courses : new String[]{"ZZ 1\",\"zz 1", "ZZ 1\",\" ZZ 1 "}) {
            http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                    .content(BODY.replace("ZZ 1", courses))).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Duplicate courses"));
        }
    }

    @Test
    void weightsPartTermMeetingsByTheTermDates() throws Exception {
        // Section 200 meets until 2:10 pm on 6 of the term's 13 Tuesdays, 30 minutes past a 1:40 pm limit.
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                        .content(BODY.replace("1020", "1220")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].outsideMinutes").value(0));
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                        .content(BODY.replace("1020", "820")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].outsideMinutes").value(14))
                .andExpect(jsonPath("$.plans[0].breakdown.outsideHours").value(28))
                .andExpect(jsonPath("$.plans[0].penalty").value(28))
                .andExpect(jsonPath("$.plans[0].days").value(2))
                .andExpect(jsonPath("$.plans[0].longestDay").value(60))
                .andExpect(jsonPath("$.plans[0].weighted").doesNotExist());
    }

    private static String optional(String body, String optional) {
        return body.replace("\"limit\":5,", "\"optional\":" + optional + ",\"limit\":5,");
    }

    private String respond(String route, String body) throws Exception {
        return http.perform(post("/api/v1/schedules/" + route).contentType("application/json").content(body))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    @Test
    void leavesOutOptionalCoursesAndListsThem() throws Exception {
        String both = BODY.replace("[\"ZZ 1\"]", "[\"ZZ 1\",\"ZZ 2\"]");
        // ZZ 2 has only closed sections, so it cannot be scheduled while open seats are required.
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                        .content(optional(both, "[\" zz 2 \"]")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans.length()").value(1))
                .andExpect(jsonPath("$.plans[0].classes['ZZ 1'][1]").value("201"))
                .andExpect(jsonPath("$.plans[0].classes['ZZ 2']").doesNotExist())
                .andExpect(jsonPath("$.plans[0].omitted.length()").value(1))
                .andExpect(jsonPath("$.plans[0].omitted[0]").value("ZZ 2"))
                .andExpect(jsonPath("$.reasons").isEmpty())
                .andExpect(jsonPath("$.unavailable.length()").value(1))
                .andExpect(jsonPath("$.unavailable['ZZ 2']").value("ZZ 2 cannot be scheduled because of sections that are not open. Turn off “Only use open sections” in Preferences."));
        // Allowing closed sections fits its online section, and that plan ranks before leaving it out.
        http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                        .content(optional(both.replace("\"openOnly\":true", "\"openOnly\":false"), "[\"ZZ 2\"]")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans.length()").value(2))
                .andExpect(jsonPath("$.plans[0].classes['ZZ 2'][0]").value("203"))
                .andExpect(jsonPath("$.plans[0].omitted").isEmpty())
                .andExpect(jsonPath("$.plans[1].omitted[0]").value("ZZ 2"))
                .andExpect(jsonPath("$.unavailable").isEmpty());
        http.perform(post("/api/v1/schedules/generate").contentType("application/json").content(both))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans").isEmpty())
                .andExpect(jsonPath("$.reasons[0]").value("ZZ 2 cannot be scheduled because of sections that are not open. Turn off “Only use open sections” in Preferences."));
    }

    @Test
    void responsesWithoutOptionalCoursesKeepTheirForm() throws Exception {
        String plain = respond("generate", BODY);
        assertThat(plain).contains("\"classes\"").doesNotContain("omitted").doesNotContain("unavailable");
        for (String none : new String[]{"[]", "null"}) {
            assertThat(respond("generate", optional(BODY, none))).isEqualTo(plain);
        }
        String twoGroups = preview(time(1, 600, 660, ""), time(2, 600, 660, ""));
        String anonymous = respond("preview", twoGroups);
        assertThat(anonymous).contains("\"classes\"").doesNotContain("omitted").doesNotContain("unavailable");
        assertThat(respond("preview", twoGroups.replace("\"options\":[[2]]", "\"options\":[[2]],\"optional\":false")))
                .isEqualTo(anonymous);
    }

    @Test
    void rejectsOptionalCoursesOutsideTheRequest() throws Exception {
        var invalid = new String[][]{{"[\"ZZ 2\"]", "Optional courses must also be listed in courses"},
                {"[\"ZZ 1\",\"zz 1\"]", "Duplicate optional courses"}};
        for (var entry : invalid) {
            http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                            .content(optional(BODY, entry[0])))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail").value(entry[1]));
        }
        for (String malformed : new String[]{"[\"\"]", "[null]", "\"ZZ 1\"", "[\"" + "Z".repeat(33) + "\"]",
                "[\"ZZ 1\\t\"]"}) {
            http.perform(post("/api/v1/schedules/generate").contentType("application/json")
                    .content(optional(BODY, malformed))).andExpect(status().isBadRequest());
        }
        String group = preview(time(1, 600, 660, ""));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(group.replace("\"options\":[[1]]", "\"options\":[[1]],\"optional\":\"yes\"")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void previewLeavesOutOptionalGroups() throws Exception {
        String clash = preview(time(1, 600, 660, ""), time(1, 630, 690, ""));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(clash))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans").isEmpty())
                .andExpect(jsonPath("$.reasons[0]").value("C0 and C1 overlap in every combination."));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(clash.replace("\"options\":[[1]]", "\"options\":[[1]],\"optional\":true")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans.length()").value(1))
                .andExpect(jsonPath("$.plans[0].classes.C1[0]").value("2"))
                .andExpect(jsonPath("$.plans[0].classes.C0").doesNotExist())
                .andExpect(jsonPath("$.plans[0].omitted[0]").value("C0"))
                .andExpect(jsonPath("$.unavailable").isEmpty());
        // A closed group cannot be scheduled while open seats are required, and the response says so.
        String closed = preview(time(1, 600, 660, ""), time(2, 600, 660, ""))
                .replace("{\"id\":2,\"open\":true", "{\"id\":2,\"open\":false")
                .replace("\"options\":[[2]]", "\"options\":[[2]],\"optional\":true");
        http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(closed))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans.length()").value(1))
                .andExpect(jsonPath("$.plans[0].omitted[0]").value("C1"))
                .andExpect(jsonPath("$.reasons").isEmpty())
                .andExpect(jsonPath("$.unavailable.C1").value("C1 cannot be scheduled because of sections that are not open. Turn off “Only use open sections” in Preferences."));
    }

    private static final String PREVIEW_TAIL = BODY.substring(BODY.indexOf("\"limit\""));

    private static String preview(String... times) {
        var groups = new StringJoiner(",");
        for (int g = 0; g < times.length; g++) {
            groups.add("{\"slots\":[{\"id\":" + (g + 1) + ",\"open\":true,\"preferred\":false,"
                    + "\"timing\":\"scheduled\",\"times\":[" + times[g] + "]}],\"options\":[[" + (g + 1) + "]]}");
        }
        return "{\"groups\":[" + groups + "]," + PREVIEW_TAIL;
    }

    private static String time(int day, int start, int end, String dates) {
        return "{\"day\":" + day + ",\"start\":" + start + ",\"end\":" + end + ",\"zone\":1" + dates + "}";
    }

    @Test
    void previewDayOffsetsSeparateSessions() throws Exception {
        String first = time(1, 600, 660, ",\"from\":0,\"to\":55");
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(preview(first, time(1, 600, 660, ",\"from\":56,\"to\":111"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].classes.C0[0]").value("1"))
                .andExpect(jsonPath("$.plans[0].classes.C1[0]").value("2"));
        String overlap = "C0 and C1 overlap in every combination.";
        for (String other : new String[]{time(1, 600, 660, ",\"from\":49,\"to\":111"), time(1, 600, 660, "")}) {
            http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                            .content(preview(first, other)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.plans").isEmpty())
                    .andExpect(jsonPath("$.reasons[0]").value(overlap));
        }
        // Offset 0 is a Monday, so offsets 1 to 6 hold a Tuesday but no Monday.
        String week = ",\"from\":0,\"to\":6", later = ",\"from\":1,\"to\":13";
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(preview(time(1, 600, 660, week), time(1, 600, 660, later))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].classes.C1[0]").value("2"));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(preview(time(2, 600, 660, week), time(2, 600, 660, later))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans").isEmpty());
    }

    @Test
    void previewRanksOverTheSpanOfItsOffsets() throws Exception {
        // An hour before 9:00 for the first 56 of 112 days, and an undated class that spans them all.
        http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(preview(
                        time(1, 480, 540, ",\"from\":0,\"to\":55"), time(3, 600, 660, ",\"from\":56,\"to\":111"),
                        time(5, 600, 660, ""))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].outsideMinutes").value(30))
                .andExpect(jsonPath("$.plans[0].penalty").value(60)).andExpect(jsonPath("$.plans[0].days").value(2));
        http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(preview(
                        time(1, 480, 540, ""), time(5, 600, 660, ""))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].outsideMinutes").value(60))
                .andExpect(jsonPath("$.plans[0].penalty").value(120));
        // Offset 5 is a Saturday. The span then runs a week, so the undated Monday class counts.
        http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(preview(
                        time(1, 480, 540, ""), time(6, 600, 660, ",\"from\":5,\"to\":5"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].outsideMinutes").value(60))
                .andExpect(jsonPath("$.plans[0].penalty").value(120)).andExpect(jsonPath("$.plans[0].days").value(2));
    }

    @Test
    void previewTakesAClassThatMeetsOnFifteenWeekends() throws Exception {
        // Offset 5 is a Saturday. The class leaves out the sixteenth weekend.
        var days = new StringJoiner(",");
        for (int week = 0; week < 15; week++) {
            for (int day = 5; day < 7; day++) {
                int at = 7 * week + day;
                days.add(time(day + 1, 480, 680, ",\"from\":" + at + ",\"to\":" + at));
            }
        }
        for (var other : List.of(time(6, 540, 710, ",\"from\":110,\"to\":110"), time(1, 540, 710, ""))) {
            http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                            .content(preview(days.toString(), other)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.plans.length()").value(1));
        }
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(preview(days.toString(), time(6, 540, 710, ",\"from\":33,\"to\":33"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.plans").isEmpty());
        http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                        .content(preview(days + "," + time(1, 480, 680, ""))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsInvalidDayOffsets() throws Exception {
        // Offsets 1 to 6 run from a Tuesday to a Sunday, and offset 400 is a Tuesday: neither holds a Monday.
        for (String dates : new String[]{",\"from\":0", ",\"to\":5", ",\"from\":10,\"to\":5", ",\"from\":1,\"to\":6",
                ",\"from\":400,\"to\":400"}) {
            http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                            .content(preview(time(1, 600, 660, dates)))).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Invalid meeting dates"));
        }
        for (String dates : new String[]{",\"from\":0,\"to\":401", ",\"from\":-1,\"to\":5",
                ",\"from\":1.5,\"to\":5", ",\"from\":\"0\",\"to\":[5]"}) {
            http.perform(post("/api/v1/schedules/preview").contentType("application/json")
                    .content(preview(time(1, 600, 660, dates)))).andExpect(status().isBadRequest());
        }
        for (String time : new String[]{time(2, 600, 660, ",\"from\":400,\"to\":400"),
                time(1, 600, 660, ",\"from\":1,\"to\":7"), time(7, 600, 660, ",\"from\":6,\"to\":6")}) {
            http.perform(post("/api/v1/schedules/preview").contentType("application/json").content(preview(time)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.plans[0].classes.C0[0]").value("1"));
        }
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
