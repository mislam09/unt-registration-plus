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
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.equalTo;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** The grades of many courses at once, with the instructors who taught them lately. */
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class GradeSummaryTest {
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;
    private int section = 100;

    private ResultActions ask(String... codes) throws Exception {
        return http.perform(get("/api/v1/grades/summary").param("code", codes)).andExpect(status().isOk());
    }

    /** Adds one section of ZZ 1 whose students all got this grade. */
    private void taught(int batch, String period, String instructor, String convention, String grade, int students) {
        long id = db.queryForObject("""
                insert into distribution (batch_id,period,course_code,section_number,session,instructor_label,convention)
                values (?,?,'ZZ 1',?,'1',?,?) returning id""", Long.class, batch, period,
                String.valueOf(section++), instructor, convention);
        db.update("insert into grade_count values (?,?,?)", id, grade, students);
    }

    private void taught(String period, String instructor, int students) {
        taught(-2, period, instructor, "Historical", "A", students);
    }

    @Test
    void answersTheCoursesWithGradesInTheOrderAskedFor() throws Exception {
        ask("ZZ 2", "ZZ 9", " zz 1 ", "ZZ 2").andExpect(content().string("""
                {"courses":[{"code":"ZZ 2","latest":"2018 Spring","semesters":3,"counts":{"A":6,"B":6,"C":6,"F":1},\
                "sample":19,"source":"Historical test fixture","url":"https://example.org/",\
                "convention":"Historical","instructorCount":2,"instructors":[\
                {"name":"Example","latest":"2018 Spring","semesters":3,"counts":{"A":6,"B":6,"F":1},"sample":13},\
                {"name":"Another","latest":"2017 Fall","semesters":1,"counts":{"C":6},"sample":6}]},\
                {"code":"ZZ 1","latest":"2017 Fall","semesters":1,"counts":{"A":10,"W":2},"sample":12,\
                "source":"Historical test fixture","url":"https://example.org/","convention":"Historical",\
                "instructorCount":1,"instructors":[{"name":"Example","latest":"2017 Fall","semesters":1,\
                "counts":{"A":10,"W":2},"sample":12}]}]}"""));
        ask("ZZ 9").andExpect(content().string("{\"courses\":[]}"));
    }

    /** All students of an instructor count, not only those of the latest semester. */
    @Test
    void namesInstructorsByLatestSemesterAndThenStudents() throws Exception {
        taught("2018 Fall", "Avery Reed", 20);
        taught("2018 Fall", "Jordan Lee", 30);
        taught("2018 Fall", "Casey Blake", 5);
        taught("2018 Spring", "Casey Blake", 40);
        taught("2018 Fall", "Morgan Ellis", 20);
        taught("2018 Summer", "Robin Hale", 90);
        taught("2018 Spring", "Taylor Quinn", 99);
        ask("ZZ 1").andExpect(jsonPath("$.courses[0].latest").value("2018 Fall"))
                .andExpect(jsonPath("$.courses[0].semesters").value(4))
                .andExpect(jsonPath("$.courses[0].sample").value(316))
                .andExpect(jsonPath("$.courses[0].instructorCount").value(7))
                .andExpect(jsonPath("$.courses[0].instructors[*].name").value(equalTo(
                        List.of("Casey Blake", "Jordan Lee", "Avery Reed", "Morgan Ellis", "Robin Hale", "Taylor Quinn",
                                "Example"))))
                .andExpect(jsonPath("$.courses[0].instructors[*].sample").value(equalTo(
                        List.of(45, 30, 20, 20, 90, 99, 12))))
                .andExpect(jsonPath("$.courses[0].instructors[*].semesters").value(equalTo(
                        List.of(2, 1, 1, 1, 1, 1, 1))))
                .andExpect(jsonPath("$.courses[0].instructors[4].latest").value("2018 Summer"));
    }

    /** Releases count grades in different ways, so their counts are never added together. */
    @Test
    void eachCourseIsAnsweredFromItsNewestRelease() throws Exception {
        db.update("insert into source values ('recent','Recent test fixture','official',null)");
        db.update("""
                insert into import_batch (id,source_id,checksum,collected_on,record_count)
                overriding system value values (-4,'recent',repeat('d',64),current_date,1)""");
        taught(-4, "2024 Fall", "Avery Reed", "Recent", "B", 10);
        taught(-4, "2023 Spring", "Avery Reed", "Recent", "C", 10);
        ask("ZZ 1", "ZZ 2").andExpect(jsonPath("$.courses[*].sample").value(equalTo(List.of(20, 19))))
                .andExpect(jsonPath("$.courses[0].latest").value("2024 Fall"))
                .andExpect(jsonPath("$.courses[0].semesters").value(2))
                .andExpect(jsonPath("$.courses[0].source").value("Recent test fixture"))
                .andExpect(jsonPath("$.courses[0].url").isEmpty())
                .andExpect(jsonPath("$.courses[0].instructorCount").value(1))
                .andExpect(jsonPath("$.courses[0].instructors[0].counts").value(equalTo(Map.of("B", 10, "C", 10))))
                .andExpect(jsonPath("$.courses[1].source").value("Historical test fixture"));
        // One source can count its files in different ways too.
        taught(-4, "2025 Fall", "Jordan Lee", "Revised", "D", 10);
        ask("ZZ 1").andExpect(jsonPath("$.courses[0].convention").value("Revised"))
                .andExpect(jsonPath("$.courses[0].counts").value(equalTo(Map.of("D", 10))))
                .andExpect(jsonPath("$.courses[0].instructors[*].name").value(equalTo(List.of("Jordan Lee"))));
    }

    @Test
    void teamTaughtSectionsCountForTheCourseAndNoInstructor() throws Exception {
        taught("2018 Fall", "Avery Reed; Jordan Lee", 30);
        ask("ZZ 1").andExpect(jsonPath("$.courses[0].latest").value("2018 Fall"))
                .andExpect(jsonPath("$.courses[0].sample").value(42))
                .andExpect(jsonPath("$.courses[0].instructorCount").value(1))
                .andExpect(jsonPath("$.courses[0].instructors[*].name").value(equalTo(List.of("Example"))));
        db.update("delete from distribution where course_code='ZZ 1' and instructor_label='Example'");
        taught("2018 Fall", "Avery Reed; Jordan Lee", 5);
        ask("ZZ 1").andExpect(jsonPath("$.courses[0].sample").value(35))
                .andExpect(jsonPath("$.courses[0].instructorCount").value(0))
                .andExpect(jsonPath("$.courses[0].instructors").isEmpty());
    }

    /** Adding up takes far longer than reading, and one request asks for up to fifty courses. */
    @Test
    void eachCourseIsAddedUpOnceUntilAnImportChangesTheGrades() throws Exception {
        taught("2018 Fall", "Avery Reed", 20);
        // Counts the reads of this connection, which may include some of earlier tests.
        String reads = """
                select coalesce(sum(seq_scan+coalesce(idx_scan,0)),0) from pg_stat_xact_user_tables
                where relname='grade_count'""";
        long before = db.queryForObject(reads, Long.class);
        String answer = ask("ZZ 1", "ZZ 2").andReturn().getResponse().getContentAsString();
        long added = db.queryForObject(reads, Long.class);
        assertThat(added).isGreaterThan(before);
        ask("zz 1", "ZZ 2").andExpect(content().string(answer));
        ask("ZZ 2").andExpect(jsonPath("$.courses.length()").value(1));
        assertThat(db.queryForObject(reads, Long.class)).isEqualTo(added);
        taught("2018 Fall", "Avery Reed", 7);
        ask("ZZ 1", "ZZ 2").andExpect(jsonPath("$.courses[*].sample").value(equalTo(List.of(39, 19))));
    }

    // Each file spells a name one way, but a release can have several files.
    @Test
    void aNameSpelledInTwoLetterCasesIsOneInstructor() throws Exception {
        taught("2018 Fall", "Jordan McLee", 10);
        taught("2018 Spring", "Jordan Mclee", 20);
        ask("ZZ 1").andExpect(jsonPath("$.courses[0].instructorCount").value(2))
                .andExpect(jsonPath("$.courses[0].instructors[0].name").value("Jordan McLee"))
                .andExpect(jsonPath("$.courses[0].instructors[0].semesters").value(2))
                .andExpect(jsonPath("$.courses[0].instructors[0].sample").value(30));
    }

    @Test
    void sectionsLeftOutOfTheRecordsAndMadeUpOnesAreNotMentioned() throws Exception {
        db.update("insert into course values ('ZZ 3','ZZ','3')");
        String before = ask("ZZ 1", "ZZ 2", "ZZ 3").andReturn().getResponse().getContentAsString();
        db.update("""
                insert into grade_coverage values (-2,'2018 Fall','ZZ 1','Historical','enrollment_mismatch',3,90),
                    (-2,'2018 Fall','ZZ 3','Historical','missing_instructor',1,22)""");
        taught(-1, "2025 Fall", "Example", "Historical", "A", 10);
        taught(-3, "2025 Fall", "Example", "Historical", "A", 10);
        ask("ZZ 1", "ZZ 2", "ZZ 3").andExpect(content().string(before))
                .andExpect(jsonPath("$.courses.length()").value(2));
    }

    /**
     * Sections under five students are kept out of the records behind GET /grades. A summary only adds
     * up those records, so it can show nothing about such a section either.
     */
    @Test
    void everyFigureIsTheSumOfWhatTheCoursesGradesShow() throws Exception {
        taught("2018 Spring", "Another", 7);
        taught("2018 Spring", "Example", 9);
        List<Map<String,Object>> courses = JsonPath.read(
                ask("ZZ 1", "ZZ 2").andReturn().getResponse().getContentAsString(), "$.courses");
        assertThat(courses).hasSize(2);
        for (var course : courses) {
            List<Map<String,Object>> records = JsonPath.read(http.perform(get("/api/v1/grades")
                    .param("code", (String) course.get("code"))).andReturn().getResponse().getContentAsString(),
                    "$.records");
            assertSums(course, records);
            List<Map<String,Object>> instructors = JsonPath.read(course, "$.instructors");
            assertThat(instructors).hasSize(2);
            for (var instructor : instructors) {
                assertSums(instructor, records.stream()
                        .filter(record -> record.get("instructor").equals(instructor.get("name"))).toList());
            }
        }
    }

    private static void assertSums(Map<String,Object> figures, List<Map<String,Object>> records) {
        var counts = new TreeMap<String,Integer>();
        for (var record : records) {
            JsonPath.<Map<String,Integer>>read(record, "$.counts")
                    .forEach((grade, count) -> counts.merge(grade, count, Integer::sum));
        }
        assertThat(figures.get("counts")).isEqualTo(counts);
        assertThat(figures.get("sample")).isEqualTo(counts.values().stream().mapToInt(Integer::intValue).sum());
        assertThat(figures.get("latest")).isEqualTo(records.getFirst().get("period"));
        assertThat(figures.get("semesters")).isEqualTo(
                (int) records.stream().map(record -> record.get("period")).distinct().count());
    }

    @Test
    void aRequestHoldsUpToFiftyCodesOfUpTo32Characters() throws Exception {
        var codes = IntStream.range(0, 50).mapToObj(i -> "%032d".formatted(i)).toArray(String[]::new);
        codes[49] = "ZZ 1";
        ask(codes).andExpect(jsonPath("$.courses[*].code").value(equalTo(List.of("ZZ 1"))));
        http.perform(get("/api/v1/grades/summary").param("code", codes).param("code", "ZZ 2"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        http.perform(get("/api/v1/grades/summary").param("code", "ZZ 1", "0".repeat(33)))
                .andExpect(status().isBadRequest());
    }

    // Spring splits the only value of a list at its commas, but not several values.
    @Test
    void codesAreNotSplitAtCommas() throws Exception {
        ask("ZZ 1,ZZ 2").andExpect(jsonPath("$.courses").isEmpty());
        ask("ZZ 1,ZZ 2", "ZZ 1").andExpect(jsonPath("$.courses.length()").value(1));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "?code=", "?code=%20", "?code=ZZ%201&code=", "?codes=ZZ%201", "?code=ZZ%00",
            "?code=%09ZZ%201", "?code=ZZ%201&code=ZZ%0A2", "?code=ZZ%201%7F"})
    void rejectsMissingBlankAndControlCharactersBeforeQuerying(String query) throws Exception {
        http.perform(get(URI.create("/api/v1/grades/summary" + query))).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }
}
