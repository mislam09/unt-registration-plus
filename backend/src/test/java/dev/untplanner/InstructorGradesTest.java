package dev.untplanner;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** An instructor's grades in every course. */
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class InstructorGradesTest {
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;
    private int section = 100;

    private ResultActions ask(String... names) throws Exception {
        return http.perform(get("/api/v1/instructors").param("name", names)).andExpect(status().isOk());
    }

    /** Adds one section with ten students, who all got this grade. */
    private void taught(int batch, String period, String code, String instructor, String convention, String grade) {
        long id = db.queryForObject("""
                insert into distribution (batch_id,period,course_code,section_number,session,instructor_label,convention)
                values (?,?,?,?,'1',?,?) returning id""", Long.class, batch, period, code,
                String.valueOf(section++), instructor, convention);
        db.update("insert into grade_count values (?,?,10)", id, grade);
    }

    private void taught(String period, String code, String instructor) {
        taught(-2, period, code, instructor, "Historical", "A");
    }

    @Test
    void answersEachNameInOrderWithTheNewestCourseFirst() throws Exception {
        ask("Nobody Known", "Example").andExpect(content().string("""
                {"instructors":[{"name":"Nobody Known","courses":[]},{"name":"Example","courses":[\
                {"code":"ZZ 2","title":null,"latest":"2018 Spring","semesters":3,"counts":{"A":6,"B":6,"F":1},\
                "sample":13,"source":"Historical test fixture","url":"https://example.org/","convention":"Historical"},\
                {"code":"ZZ 1","title":null,"latest":"2017 Fall","semesters":1,"counts":{"A":10,"W":2},"sample":12,\
                "source":"Historical test fixture","url":"https://example.org/","convention":"Historical"}]}]}"""));
    }

    @Test
    void coursesFollowTheSemestersOfAYearAndThenTheirCodes() throws Exception {
        db.update("insert into course values ('ZZ 3','ZZ','3'), ('ZZ 4','ZZ','4')");
        for (var course : List.of("2018 Spring|ZZ 1", "2018 Fall|ZZ 4", "2018 Summer|ZZ 2", "2018 Fall|ZZ 3")) {
            taught(course.split("\\|")[0], course.split("\\|")[1], "Avery Reed");
        }
        ask("Avery Reed")
                .andExpect(jsonPath("$.instructors[0].courses[*].code").value(
                        equalTo(List.of("ZZ 3", "ZZ 4", "ZZ 2", "ZZ 1"))))
                .andExpect(jsonPath("$.instructors[0].courses[*].latest").value(
                        equalTo(List.of("2018 Fall", "2018 Fall", "2018 Summer", "2018 Spring"))));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Ana-Lucía Reed Marlowe", "ANA-LUCÍA REED MARLOWE", "ana-lucía  reed   marlowe",
            "  Ana-Lucía Reed Marlowe ", "Ana-Lucía\u00a0Reed Marlowe"})
    void namesMatchWhateverTheirLetterCaseAndSpaces(String name) throws Exception {
        taught("2018 Fall", "ZZ 1", "Ana-Lucía Reed Marlowe");
        ask(name).andExpect(jsonPath("$.instructors[0].name").value(name))
                .andExpect(jsonPath("$.instructors[0].courses[*].code").value(equalTo(List.of("ZZ 1"))));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Avery", "Reed", "Avery Q Reed", "Avery Ree_", "Avery%", "AveryReed", "Avery Reéd"})
    void otherNamesDoNotMatch(String name) throws Exception {
        taught("2018 Fall", "ZZ 1", "Avery Reed");
        ask(name).andExpect(jsonPath("$.instructors.length()").value(1))
                .andExpect(jsonPath("$.instructors[0].courses").isEmpty());
    }

    // Spring splits the only value of a list at its commas, but not several values.
    @Test
    void aNameWithACommaIsOneName() throws Exception {
        taught("2018 Fall", "ZZ 1", "Quentin D Marlowe, PhD");
        ask("Quentin D Marlowe, PhD")
                .andExpect(jsonPath("$.instructors[*].name").value(equalTo(List.of("Quentin D Marlowe, PhD"))))
                .andExpect(jsonPath("$.instructors[0].courses.length()").value(1));
        ask("Quentin D Marlowe, PhD", "Example")
                .andExpect(jsonPath("$.instructors[*].name").value(
                        equalTo(List.of("Quentin D Marlowe, PhD", "Example"))))
                .andExpect(jsonPath("$.instructors[*].courses.length()").value(equalTo(List.of(1, 2))));
    }

    @Test
    void aRepeatedNameIsAnsweredEachTime() throws Exception {
        ask("Another", "another", "Nobody", "Another").andExpect(
                jsonPath("$.instructors[*].courses[*].sample").value(equalTo(List.of(6, 6, 6))))
                .andExpect(jsonPath("$.instructors[*].name").value(
                        equalTo(List.of("Another", "another", "Nobody", "Another"))));
    }

    /** Releases count grades in different ways, so their counts are never added together. */
    @Test
    void eachNameIsAnsweredFromTheNewestReleaseThatHasIt() throws Exception {
        db.update("insert into source values ('recent','Recent test fixture','official',null)");
        db.update("""
                insert into import_batch (id,source_id,checksum,collected_on,record_count)
                overriding system value values (-4,'recent',repeat('d',64),current_date,1)""");
        taught(-4, "2024 Fall", "ZZ 1", "Example", "Recent", "B");
        taught(-4, "2023 Spring", "ZZ 1", "Example", "Recent", "C");
        taught(-2, "2025 Fall", "ZZ 2", "Another", "Revised", "D");
        ask("Example", "Another")
                .andExpect(jsonPath("$.instructors[0].courses.length()").value(1))
                .andExpect(jsonPath("$.instructors[0].courses[0].code").value("ZZ 1"))
                .andExpect(jsonPath("$.instructors[0].courses[0].latest").value("2024 Fall"))
                .andExpect(jsonPath("$.instructors[0].courses[0].semesters").value(2))
                .andExpect(jsonPath("$.instructors[0].courses[0].counts").value(equalTo(Map.of("B", 10, "C", 10))))
                .andExpect(jsonPath("$.instructors[0].courses[0].source").value("Recent test fixture"))
                .andExpect(jsonPath("$.instructors[0].courses[0].url").isEmpty())
                // One source can count its files in different ways too.
                .andExpect(jsonPath("$.instructors[1].courses.length()").value(1))
                .andExpect(jsonPath("$.instructors[1].courses[0].convention").value("Revised"))
                .andExpect(jsonPath("$.instructors[1].courses[0].counts").value(equalTo(Map.of("D", 10))));
    }

    @Test
    void teamTaughtSectionsBelongToNoneOfTheTeam() throws Exception {
        taught("2018 Fall", "ZZ 1", "Avery Reed; Jordan Lee");
        taught("2017 Fall", "ZZ 1", "Avery Reed");
        ask("Avery Reed", "Jordan Lee", "Avery Reed; Jordan Lee")
                .andExpect(jsonPath("$.instructors[0].courses[*].latest").value(equalTo(List.of("2017 Fall"))))
                .andExpect(jsonPath("$.instructors[0].courses[0].sample").value(10))
                .andExpect(jsonPath("$.instructors[1].courses").isEmpty())
                .andExpect(jsonPath("$.instructors[2].courses[*].latest").value(equalTo(List.of("2018 Fall"))));
    }

    @Test
    void sectionsLeftOutOfTheRecordsAndMadeUpOnesAreNotMentioned() throws Exception {
        String before = ask("Example", "Synthetic").andReturn().getResponse().getContentAsString();
        assertThat(before).endsWith("{\"name\":\"Synthetic\",\"courses\":[]}]}");
        db.update("""
                insert into grade_coverage values (-2,'2018 Fall','ZZ 1','Historical','enrollment_mismatch',3,90),
                    (-2,'2018 Fall','ZZ 1','Historical','missing_instructor',1,22)""");
        taught(-1, "2025 Fall", "ZZ 1", "Example", "Historical", "A");
        taught(-3, "2025 Fall", "ZZ 1", "Example", "Historical", "A");
        ask("Example", "Synthetic").andExpect(content().string(before));
    }

    /**
     * Sections under five students are kept out of the records behind GET /grades. An answer here only
     * adds up those records, so it can show nothing about such a section either.
     */
    @Test
    void everyFigureIsTheSumOfWhatTheCoursesGradesShow() throws Exception {
        taught("2018 Spring", "ZZ 2", "Another");
        for (var name : List.of("Example", "Another")) {
            List<Map<String,Object>> courses = JsonPath.read(
                    ask(name).andReturn().getResponse().getContentAsString(), "$.instructors[0].courses");
            assertThat(courses).isNotEmpty();
            for (var course : courses) {
                List<Map<String,Object>> records = JsonPath.read(http.perform(get("/api/v1/grades")
                        .param("code", (String) course.get("code"))).andReturn().getResponse().getContentAsString(),
                        "$.records[?(@.instructor == '" + name + "')]");
                var counts = new TreeMap<String,Integer>();
                for (var record : records) {
                    JsonPath.<Map<String,Integer>>read(record, "$.counts")
                            .forEach((grade, count) -> counts.merge(grade, count, Integer::sum));
                }
                assertThat(course.get("counts")).as(name + " in " + course.get("code")).isEqualTo(counts);
                assertThat(course.get("sample")).isEqualTo(
                        counts.values().stream().mapToInt(Integer::intValue).sum());
                assertThat(course.get("latest")).isEqualTo(records.getFirst().get("period"));
                assertThat(course.get("semesters")).isEqualTo(records.size());
            }
        }
    }

    @Test
    void titlesComeFromTheLatestTermWithRealClasses() throws Exception {
        db.update("""
                insert into term values ('older','Older',current_date-400,current_date-300,-2),
                    ('newer','Newer',current_date-200,current_date-100,-2)""");
        db.update("""
                insert into offering values ('older','ZZ 1','Old title',3), ('newer','ZZ 1','New title',3)""");
        ask("Example").andExpect(jsonPath("$.instructors[0].courses[*].title").value(
                equalTo(Arrays.asList(null, "New title"))));
    }

    @Test
    void aRequestHoldsUpToTwentyNamesOfUpTo120Characters() throws Exception {
        var names = IntStream.range(0, 20).mapToObj(i -> "%0120d".formatted(i)).toArray(String[]::new);
        ask(names).andExpect(jsonPath("$.instructors[*].name").value(equalTo(List.of(names))))
                .andExpect(jsonPath("$.instructors[*].courses[*]").isEmpty());
        http.perform(get("/api/v1/instructors").param("name", names).param("name", "Example"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        http.perform(get("/api/v1/instructors").param("name", "Example", "0".repeat(121)))
                .andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "?name=", "?name=%20", "?name=Example&name=", "?names=Example", "?name=Ex%00ample",
            "?name=%09Example", "?name=Example&name=An%0Aother", "?name=Example%7F"})
    void rejectsMissingBlankAndControlCharactersBeforeQuerying(String query) throws Exception {
        http.perform(get(URI.create("/api/v1/instructors" + query))).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    /**
     * The index holds an expression, so a query that spells it differently would read the whole table.
     * Each spelling of a name and each later request would otherwise read the name's sections again.
     */
    @Test
    void eachNameIsReadOnceThroughTheIndex() throws Exception {
        taught("2018 Fall", "ZZ 1", "Avery Reed");
        // PostgreSQL would read a table of a few rows whole or through any index, and may have planned the
        // query for an earlier test. With these rows and their statistics only one index is cheap.
        db.update("""
                with added as (
                    insert into distribution
                        (batch_id,period,course_code,section_number,session,instructor_label,convention)
                    select -2,'2017 Fall','ZZ 1','more ' || n,'1','Other ' || n,'Historical'
                    from generate_series(1,3000) n returning id)
                insert into grade_count select id,'A',10 from added""");
        db.execute("analyze distribution");
        db.execute("analyze grade_count");
        db.execute("set local plan_cache_mode = force_custom_plan");
        // Counts the scans of this connection, which may include some of earlier tests.
        String scans = "select pg_stat_get_xact_numscans('distribution_instructor'::regclass)";
        long before = db.queryForObject(scans, Long.class);
        ask("Example", "Avery Reed", "EXAMPLE", "avery  reed", "Example")
                .andExpect(jsonPath("$.instructors[*].courses.length()").value(equalTo(List.of(2, 1, 2, 1, 2))));
        assertThat(db.queryForObject(scans, Long.class)).isEqualTo(before + 2);
        ask("Avery Reed", "Example");
        assertThat(db.queryForObject(scans, Long.class)).isEqualTo(before + 2);
        taught("2018 Fall", "ZZ 2", "Avery Reed");
        ask("Avery Reed").andExpect(jsonPath("$.instructors[0].courses.length()").value(2));
    }
}
