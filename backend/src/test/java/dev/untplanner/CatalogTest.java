package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class CatalogTest {
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;

    @Test
    void termHasProvenance() throws Exception {
        http.perform(get("/api/v1/terms")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].kind").value("synthetic"));
    }

    @Test
    void termsHideBenchmarkDataAndStartWithTheLatest() throws Exception {
        http.perform(get("/api/v1/terms")).andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(equalTo(List.of("later", "fixture"))))
                .andExpect(jsonPath("$[1].source").value("Fixture"));
    }

    @Test
    void anExtensionGetsNoTerms() throws Exception {
        http.perform(get("/api/v1/terms").header("Origin", "chrome-extension://abcdefghijklmnopabcdefghijklmnop"))
                .andExpect(status().isOk()).andExpect(content().string("[]"));
        http.perform(get("/api/v1/terms")).andExpect(jsonPath("$.length()").value(2));
    }

    @Test
    void termsSayWhatTheyCoverAndGiveAnExampleOnlyWhereTheImportDid() throws Exception {
        db.update("""
                update term set scope = 'Two courses', example_codes = '{ZZ 2,ZZ 1}', example_pinned = '{200}'
                where id = 'fixture'""");
        db.update("update term set example_codes = '{ZZ 1}', example_pinned = '{}' where id = 'later'");
        db.update("insert into term values ('plain','Plain',current_date-90,current_date,-1)");
        var today = db.queryForObject("select current_date", LocalDate.class);
        http.perform(get("/api/v1/terms")).andExpect(status().isOk()).andExpect(content().string("""
                [{"id":"later","label":"Later sample","starts":"%s","ends":"%s","source":"Fixture",\
                "kind":"synthetic","collected":"%s","scope":null,"example":{"codes":["ZZ 1"],"pinned":[]}},\
                {"id":"fixture","label":"Sample","starts":"%3$s","ends":"%s","source":"Fixture",\
                "kind":"synthetic","collected":"%3$s","scope":"Two courses",\
                "example":{"codes":["ZZ 2","ZZ 1"],"pinned":["200"]}},\
                {"id":"plain","label":"Plain","starts":"%s","ends":"%3$s","source":"Fixture",\
                "kind":"synthetic","collected":"%3$s","scope":null,"example":null}]""".formatted(today.plusDays(120),
                today.plusDays(210), today, today.plusDays(90), today.minusDays(90))));
    }

    @ParameterizedTest
    @ValueSource(strings = {"q=zz1","q=logic","q=Alex","q=200","instructor=pat","mode=Hybrid",
            "subject=zz&day=2&from=600&to=850","status=Open&credits=3","credits=3","credits=3.00",
            "credits=300E-2"})
    void findsMatchingCourseAndKeepsTheBundle(String query) throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=fixture&" + query)))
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
        http.perform(get(URI.create("/api/v1/courses?term=fixture&" + query)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void sameMeetingMustSatisfyAllConditions() throws Exception {
        http.perform(get("/api/v1/courses?term=fixture&day=2&campus=Denton"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    // Section 200 meets on Tuesdays for part of the term only; filters ignore meeting dates.
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"day=1|200 202", "day=2|200", "from=600|200 201 202", "from=601|201",
            "from=700|", "to=849|201 202", "to=850|200 201 202", "campus=denton|201 202",
            "campus=Discovery%20Park|", "day=1&campus=Denton|202", "day=2&from=600&to=850|200",
            "day=3&from=660&to=720|201", "mode=web|203"})
    void dayNeedsOneMeetingWhileTimesAndCampusBoundEveryMeeting(String query, String classes)
            throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=fixture&" + query))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].matches[*]").value(
                        equalTo(classes == null ? List.of() : List.of(classes.split(" ")))));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"campus=Denton|", "day=1&campus=Denton|", "campus=Frisco|202",
            "day=1|204", "day=3|204", "from=600&to=650|204", "to=950|204 202"})
    void meetingWithUnknownCampusFailsOnlyACampusFilter(String query, String classes) throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=later&" + query))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].matches[*]").value(
                        equalTo(classes == null ? List.of() : List.of(classes.split(" ")))));
    }

    @ParameterizedTest
    @ValueSource(strings = {"credits=0", "credits=0e-20000", "credits=0E-16384", "credits=0E%2B5000"})
    void zeroCreditsInAnyNotationMatchNothing(String query) throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=fixture&" + query)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    // ZZ 1 has 3 credits and ZZ 2 here takes 4 to 6.
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"3|ZZ 1", "3.9|", "4|ZZ 2", "5.5|ZZ 2", "6|ZZ 2", "6.0|ZZ 2",
            "6.1|", "30|"})
    void creditsFilterMatchesAnyValueInAVariableRange(String credits, String code) throws Exception {
        db.update("update offering set credits_max = 6 where term_id = 'fixture' and course_code = 'ZZ 2'");
        http.perform(get("/api/v1/courses?term=fixture&credits=" + credits)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].code").value(
                        equalTo(code == null ? List.of() : List.of(code))));
    }

    @Test
    void creditMaximumIsNullForFixedCredits() throws Exception {
        db.update("update offering set credits_max = 6 where term_id = 'fixture' and course_code = 'ZZ 2'");
        http.perform(get("/api/v1/courses/batch").param("term", "fixture").param("codes", "ZZ 1,ZZ 2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].credits").value(equalTo(List.of(3.0, 4.0))))
                .andExpect(jsonPath("$[*].creditsMax").value(equalTo(Arrays.asList(null, 6.0))));
        http.perform(get("/api/v1/courses/{code}", "ZZ 2").param("term", "fixture"))
                .andExpect(jsonPath("$.creditsMax").value(6.0));
        http.perform(get("/api/v1/courses/{code}", "ZZ 2").param("term", "later"))
                .andExpect(jsonPath("$.credits").value(3.0))
                .andExpect(jsonPath("$.creditsMax").value(nullValue()));
    }

    @Test
    void blankFiltersAreIgnored() throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=%20fixture%20&q=%20&subject=&instructor=&campus="
                        + "&mode=%20&status=&day=&from=&to=&credits=")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].matches[*]")
                        .value(equalTo(List.of("200", "201", "202", "203"))));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"q=logic|", "q=sequel|", "q=Quinn|", "instructor=quinn|",
            "credits=3|", "day=5|", "to=720|202"})
    void searchIgnoresOtherTerms(String query, String classes) throws Exception {
        http.perform(get("/api/v1/courses?term=fixture&" + query)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.code == 'ZZ 2')].matches[*]").value(
                        equalTo(classes == null ? List.of() : List.of(classes))));
    }

    // Only the first eight words count.
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"computer science 1|210 211", "Computer Science 2|212", "computer science 3|",
            "comp sci|210 211 212", "sci comp|210 211 212", "chemistry 1 majors|213", "drawing line 1|214",
            "csce 1|210 211 212", "science 1|210 211 213", "csce science 1|210 211", "science reed|210 212",
            "csce1030  hale|211", "csce1030\u00a0hale|211", "lee avery|212", "reed hale|", "i 1|210 211 213 214",
            "% line|214", "% science|", "comp_ sci|", "c o m p u t e r zz|210 211 212"})
    void severalWordsAreFoundInAnyOrderAndPlace(String q, String classes) throws Exception {
        db.batchUpdate(
                "insert into course values ('CSCE 1030','CSCE','1030'), ('CSCE 1040','CSCE','1040'),"
                        + " ('CHEM 1410','CHEM','1410'), ('ART 1450','ART','1450')",
                """
                insert into offering values ('fixture','CSCE 1030','Computer Science I',3),
                    ('fixture','CSCE 1040','Computer Science II',3), ('later','CSCE 1040','Computer Science III',3),
                    ('fixture','CHEM 1410','General Chemistry I for Science Majors',3),
                    ('fixture','ART 1450','Drawing 1: 50% Line',3)""",
                """
                insert into section select 'fixture',code,number,'001','Lecture','Web','Open',1,20,'async'
                from (values ('CSCE 1030','210'), ('CSCE 1030','211'), ('CSCE 1040','212'), ('CHEM 1410','213'),
                    ('ART 1450','214')) s (code, number)""",
                "insert into instructor values ('reed','Avery Reed'), ('hale','Robin Hale'), ('lee','Jordan Lee')",
                """
                insert into section_instructor values ('fixture','210','reed'), ('fixture','211','hale'),
                    ('fixture','212','reed'), ('fixture','212','lee')""");
        http.perform(get("/api/v1/courses").param("term", "fixture").param("q", q)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].matches[*]").value(
                        containsInAnyOrder(classes == null ? new String[0] : classes.split(" "))));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"english|210 211", "English 1310|210", "english 2|211", "ENGL|210 211",
            "math|212", "stats|212", "math stats|212", "probability statistics|212", "history|213 214", "us history|213",
            "u.s. history|213", "U.S. History|213", "crime u.s.|215", "us crime|215", "vale j.r.|215", ".|215",
            "history reed|213", "music history|214", "us 1865|213", "eng%|", "nglish|", "english history|"})
    void theNameOfASubjectFindsItsCourses(String q, String classes) throws Exception {
        db.batchUpdate(
                "insert into course values ('ENGL 1310','ENGL','1310'), ('ENGL 1320','ENGL','1320'),"
                        + " ('MATH 1680','MATH','1680'), ('HIST 2610','HIST','2610'), ('MUMH 2040','MUMH','2040'),"
                        + " ('CJUS 4870','CJUS','4870')",
                """
                insert into offering values ('fixture','ENGL 1310','First-Year Writing I',3),
                    ('fixture','ENGL 1320','First-Year Writing II',3),
                    ('fixture','MATH 1680','Elementary Probability and Statistics',3),
                    ('fixture','HIST 2610','United States to 1865',3),
                    ('fixture','MUMH 2040','Music Appreciation',3),
                    ('fixture','CJUS 4870','U.S.Crime/Justice',3)""",
                """
                insert into section select 'fixture',code,number,'001','Lecture','Web','Open',1,20,'async'
                from (values ('ENGL 1310','210'), ('ENGL 1320','211'), ('MATH 1680','212'), ('HIST 2610','213'),
                    ('MUMH 2040','214'), ('CJUS 4870','215')) s (code, number)""",
                "insert into instructor values ('reed','Avery Reed'), ('vale','J.R. Vale')",
                "insert into section_instructor values ('fixture','213','reed'), ('fixture','215','vale')");
        http.perform(get("/api/v1/courses").param("term", "fixture").param("q", q)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].matches[*]").value(
                        equalTo(classes == null ? List.of() : List.of(classes.split(" ")))));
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

    @Test
    void codesAreCaseInsensitive() throws Exception {
        http.perform(get("/api/v1/courses/batch").param("term","fixture").param("codes","zz 2, Zz 1 ,ZZ 9"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].code").value(equalTo(List.of("ZZ 1", "ZZ 2"))));
        http.perform(get("/api/v1/courses/{code}"," zz 1").param("term","fixture"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.code").value("ZZ 1"));
        http.perform(get("/api/v1/grades").param("code","zz 1"))
                .andExpect(jsonPath("$.records[0].period").value("2017 Fall"))
                .andExpect(jsonPath("$.coverage[0].period").value("2017 Fall"));
    }

    @Test
    void termsIgnoreSurroundingSpacesOnEveryEndpoint() throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=%20fixture&q=zz1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].code").value(equalTo(List.of("ZZ 1"))));
        http.perform(get("/api/v1/courses/{code}","ZZ 1").param("term"," fixture "))
                .andExpect(status().isOk()).andExpect(jsonPath("$.code").value("ZZ 1"));
        http.perform(get("/api/v1/courses/batch").param("term"," fixture").param("codes","ZZ 1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[*].code").value(equalTo(List.of("ZZ 1"))));
        http.perform(generate(" fixture ", " zz 1")).andExpect(status().isOk())
                .andExpect(jsonPath("$.plans[0].classes['ZZ 1']").value(equalTo(List.of("200", "201"))));
    }

    @Test
    void courseDetailSeparatesCourseAndSectionFieldsByTerm() throws Exception {
        http.perform(get("/api/v1/courses/{code}","ZZ 2").param("term","fixture"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Geometry"))
                .andExpect(jsonPath("$.credits").value(4.0))
                .andExpect(jsonPath("$.description").value(""))
                .andExpect(jsonPath("$.matches").isEmpty())
                .andExpect(jsonPath("$.options").value(equalTo(List.of(List.of("202"), List.of("203")))))
                .andExpect(jsonPath("$.sections[*].classNumber").value(equalTo(List.of("202", "203"))))
                .andExpect(jsonPath("$.sections[0].status").value("Closed"))
                .andExpect(jsonPath("$.sections[0].seats").value(0))
                .andExpect(jsonPath("$.sections[0].capacity").value(20))
                .andExpect(jsonPath("$.sections[0].instructors").isEmpty())
                .andExpect(jsonPath("$.sections[0].meetings.length()").value(1))
                .andExpect(jsonPath("$.sections[0].meetings[0].room").value("Z"))
                .andExpect(jsonPath("$.sections[1].timing").value("async"))
                .andExpect(jsonPath("$.sections[1].meetings").isEmpty());
        http.perform(get("/api/v1/courses/{code}","ZZ 2").param("term","later"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Logic sequel"))
                .andExpect(jsonPath("$.sections.length()").value(1))
                .andExpect(jsonPath("$.sections[0].instructors[0].name").value("Quinn Later"))
                .andExpect(jsonPath("$.sections[0].meetings[0].campus").value("Frisco"));
        http.perform(get("/api/v1/courses?term=later&q=Quinn&instructor=quinn&credits=3&day=5&to=950"))
                .andExpect(jsonPath("$.items[*].matches[*]").value(equalTo(List.of("202"))));
    }

    @ParameterizedTest
    @ValueSource(strings = {"limit=41","offset=-1","from=800&to=400","day=0","status=bogus",
            "credits=1e-20000","credits=3.25","credits=31","q=a%00b","instructor=%01","campus=Den%0Aton",
            "mode=%7F","q=%0Alogic","campus=Den%09","campus=%1F","status=Open%0D","subject=zz%0B"})
    void rejectsInvalidInput(String query) throws Exception {
        http.perform(get(URI.create("/api/v1/courses?term=fixture&" + query)))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/courses?term=%09fixture", "/courses?term=fix%00ture",
            "/courses/ZZ%001?term=fixture", "/courses/ZZ%201?term=fixture%00",
            "/courses/batch?term=fixture&codes=ZZ%201,ZZ%002", "/courses/batch?term=fixture%00&codes=ZZ%201",
            "/grades?code=ZZ%001"})
    void rejectsControlCharactersBeforeQuerying(String path) throws Exception {
        http.perform(get(URI.create("/api/v1" + path))).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"fixture\\u0000|ZZ 1", "fixture|ZZ\\u00001", "fixture\\t|ZZ 1",
            "fixture|zz 1\\u007f"})
    void generateRejectsControlCharactersBeforeQuerying(String term, String code) throws Exception {
        http.perform(generate(term, code)).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/courses", "/courses?term=%20", "/courses/ZZ%201?term=%20",
            "/courses/batch?term=%20&codes=ZZ%201"})
    void requiresATerm(String path) throws Exception {
        http.perform(get(URI.create("/api/v1" + path))).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }

    @Test
    void gradeCountsIncludeWithdrawalsAndSource() throws Exception {
        http.perform(get("/api/v1/grades").param("code","ZZ 1"))
                .andExpect(jsonPath("$.records[0].sample").value(12))
                .andExpect(jsonPath("$.records[0].counts.W").value(2))
                .andExpect(jsonPath("$.records[0].source").value("Historical test fixture"));
    }

    @Test
    void gradesOrderSemestersBeforeInstructorsAndKeepConventionsSeparate() throws Exception {
        db.update("""
                INSERT INTO distribution OVERRIDING SYSTEM VALUE VALUES
                (-8,-2,'2017 Summer','ZZ 1','001','1','Zed','Letter'),
                (-9,-2,'2017 Spring','ZZ 1','001','1','Alex','Letter'),
                (-10,-2,'2017 Summer','ZZ 1','002','1','Zed','Pass/fail')
                """);
        db.update("INSERT INTO grade_count VALUES (-8,'A',7),(-9,'B',9),(-10,'P',8)");
        http.perform(get("/api/v1/grades").param("code","ZZ 1"))
                .andExpect(jsonPath("$.records[*].period").value(equalTo(List.of(
                        "2017 Fall", "2017 Summer", "2017 Summer", "2017 Spring"))))
                .andExpect(jsonPath("$.records[*].sample").value(equalTo(List.of(12, 7, 8, 9))));
    }

    @Test
    void gradesOmitSyntheticDataAndSumSectionsPerPeriodAndInstructor() throws Exception {
        http.perform(get("/api/v1/grades").param("code","ZZ 1"))
                .andExpect(jsonPath("$.records[*].period").value(equalTo(List.of("2017 Fall"))))
                .andExpect(jsonPath("$.coverage[*].period").value(equalTo(List.of("2017 Fall"))));
        http.perform(get("/api/v1/grades").param("code","ZZ 2"))
                .andExpect(jsonPath("$.records[*].period").value(
                        equalTo(List.of("2018 Spring", "2017 Fall", "2017 Fall", "2017 Spring"))))
                .andExpect(jsonPath("$.records[*].instructor").value(
                        equalTo(List.of("Example", "Another", "Example", "Example"))))
                .andExpect(jsonPath("$.records[1].sample").value(6))
                .andExpect(jsonPath("$.records[2].counts").value(equalTo(Map.of("A", 5, "B", 4, "F", 1))))
                .andExpect(jsonPath("$.records[2].sample").value(10))
                .andExpect(jsonPath("$.records[2].url").value("https://example.org/"))
                .andExpect(jsonPath("$.records[2].convention").value("Historical"));
        http.perform(get("/api/v1/grades").param("code","ZZ 9"))
                .andExpect(jsonPath("$.records").isEmpty()).andExpect(jsonPath("$.coverage").isEmpty());
    }

    @Test
    void gradeCoverageListsExclusionsInCheckOrderWithTheirEnrollment() throws Exception {
        db.update("""
                INSERT INTO grade_coverage VALUES (-2,'2017 Spring','ZZ 1','Historical','shown',2,30),
                    (-2,'2017 Spring','ZZ 1','Historical','no_grades',1,NULL),
                    (-2,'2017 Spring','ZZ 1','Historical','missing_instructor',1,22),
                    (-2,'2017 Spring','ZZ 1','Historical','enrollment_mismatch',2,61)""");
        http.perform(get("/api/v1/grades").param("code","ZZ 1"))
                .andExpect(jsonPath("$.coverage[*].period").value(equalTo(List.of("2017 Fall", "2017 Spring"))))
                .andExpect(jsonPath("$.coverage[0].source").value("Historical test fixture"))
                .andExpect(jsonPath("$.coverage[0].url").value("https://example.org/"))
                .andExpect(jsonPath("$.coverage[0].convention").value("Historical"))
                .andExpect(jsonPath("$.coverage[*].shown").value(equalTo(List.of(1, 2))))
                .andExpect(jsonPath("$.coverage[1].excluded[*].reason").value(
                        equalTo(List.of("no_grades", "missing_instructor", "enrollment_mismatch"))))
                .andExpect(jsonPath("$.coverage[1].excluded[*].sections").value(equalTo(List.of(1, 1, 2))))
                .andExpect(jsonPath("$.coverage[1].excluded[*].students").value(
                        equalTo(Arrays.asList(null, 22, 61))));
    }

    @Test
    void gradeCoverageCoversSemestersWithNoSectionShownAndOnlyThoseRecorded() throws Exception {
        db.update("INSERT INTO grade_coverage VALUES (-2,'2017 Spring','ZZ 2','Historical','shown',1,5)");
        http.perform(get("/api/v1/grades").param("code","ZZ 2"))
                .andExpect(jsonPath("$.coverage[*].period").value(equalTo(List.of("2018 Fall", "2017 Spring"))))
                .andExpect(jsonPath("$.coverage[*].shown").value(equalTo(List.of(0, 1))))
                .andExpect(jsonPath("$.coverage[0].excluded[*].reason").value(equalTo(List.of("no_grades"))))
                .andExpect(jsonPath("$.coverage[0].excluded[*].students").value(
                        equalTo(Arrays.asList((Object) null))))
                .andExpect(jsonPath("$.coverage[1].excluded").isEmpty());
    }

    @Test
    void everyMeetingReportsItsDatesOrNullForTheWholeTerm() throws Exception {
        var today = db.queryForObject("select current_date", LocalDate.class);
        http.perform(get("/api/v1/courses?term=fixture")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].sections[*].meetings[*].day").value(equalTo(List.of(1, 2, 3, 1))))
                .andExpect(jsonPath("$.items[*].sections[*].meetings[*].starts").value(
                        equalTo(Arrays.asList(null, today.plusDays(7).toString(), null, null))))
                .andExpect(jsonPath("$.items[*].sections[*].meetings[*].ends").value(
                        equalTo(Arrays.asList(null, today.plusDays(48).toString(), null, null))));
        http.perform(get("/api/v1/courses/{code}","ZZ 1").param("term","later"))
                .andExpect(jsonPath("$.sections[0].meetings[*].starts").value(equalTo(Arrays.asList(null, null))))
                .andExpect(jsonPath("$.sections[0].meetings[*].ends").value(equalTo(Arrays.asList(null, null))));
    }

    @Test
    void aClassCanMeetAtOneTimeOnSeparateDates() throws Exception {
        db.update("delete from meeting where term_id = 'fixture' and class_number = '202'");
        db.update("update section set status = 'Open' where term_id = 'fixture' and class_number = '202'");
        for (var day : List.of("2027-02-20", "2027-01-23")) {
            db.update("insert into meeting values ('fixture','202',6,780,950,'Frisco','F',?::date,?::date)", day, day);
        }
        http.perform(get("/api/v1/courses?term=fixture&q=202")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].sections[0].meetings[*].starts").value(
                        equalTo(List.of("2027-01-23", "2027-02-20"))));
        http.perform(generate("fixture", "ZZ 2")).andExpect(status().isOk())
                .andExpect(jsonPath("$.plans[0].classes['ZZ 2']").value(equalTo(List.of("202"))));
    }

    @Test
    void sectionsReportTheirDatesAlsoWithoutSetTimes() throws Exception {
        db.update("update section set timing = 'arranged' where term_id = 'fixture' and class_number = '203'");
        db.update("insert into section_dates values ('fixture','203',date '2026-12-14',date '2027-01-08')");
        http.perform(get("/api/v1/courses?term=fixture&q=ZZ 2")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].sections[*].timing").value(equalTo(List.of("scheduled", "arranged"))))
                .andExpect(jsonPath("$.items[0].sections[*].starts").value(
                        equalTo(Arrays.asList(null, "2026-12-14"))))
                .andExpect(jsonPath("$.items[0].sections[*].ends").value(equalTo(Arrays.asList(null, "2027-01-08"))));
    }

    // Exact bytes, so that a JSON library or a change of its defaults cannot reorder, escape or
    // reformat members unnoticed.
    @Test
    void responsesKeepTheirJsonByteForByte() throws Exception {
        var today = db.queryForObject("select current_date", LocalDate.class);
        http.perform(get("/api/v1/courses/{code}", "ZZ 1").param("term", "fixture"))
                .andExpect(content().string("""
                        {"code":"ZZ 1","title":"Logic","credits":3.0,"creditsMax":null,"description":"",\
                        "prerequisites":"","corequisites":"","sections":[{"classNumber":"200","number":"001",\
                        "component":"Lecture",\
                        "mode":"Hybrid","status":"Open","seats":1,"capacity":20,"timing":"scheduled",\
                        "starts":null,"ends":null,"instructors":[{"id":"test:1","name":"Alex Test"},{"id":"test:2","name":"Pat Test"}],"meetings":[{"day":1,\
                        "start":600,"end":650,"campus":"Denton","room":null,"starts":null,"ends":null},{"day":2,\
                        "start":800,"end":850,"campus":"Discovery Park","room":"X","starts":"%s","ends":"%s"}]},\
                        {"classNumber":"201","number":"301","component":"Lab","mode":"In person","status":"Open",\
                        "seats":1,"capacity":20,"timing":"scheduled","starts":null,"ends":null,"instructors":[],\
                        "meetings":[{"day":3,\
                        "start":660,"end":720,"campus":"Denton","room":"Y","starts":null,"ends":null}]}],\
                        "options":[["200","201"]],"matches":[]}""".formatted(today.plusDays(7), today.plusDays(48))));
        http.perform(get("/api/v1/grades").param("code", "ZZ 1")).andExpect(content().string("""
                {"records":[{"period":"2017 Fall","instructor":"Example","source":"Historical test fixture",\
                "url":"https://example.org/","convention":"Historical","counts":{"A":10,"W":2},"sample":12}],\
                "coverage":[{"period":"2017 Fall","source":"Historical test fixture","url":"https://example.org/",\
                "convention":"Historical","shown":1,"excluded":[{"reason":"enrollment_mismatch","sections":1,\
                "students":40}]}]}"""));
        http.perform(get("/api/v1/courses?term=fixture&day=0")).andExpect(status().isBadRequest())
                .andExpect(content().string("""
                        {"title":"Bad Request","status":400,"detail":"Invalid request content."}"""));
        http.perform(get("/api/v1/courses/{code}", "ZZ 9").param("term", "fixture"))
                .andExpect(content().string("""
                        {"title":"Not Found","status":404,"detail":"Course not offered"}"""));
    }

    @Test
    void anImportChangesTheValidatorsOfTheTermsAndGradesItTouches() throws Exception {
        var paths = List.of("/api/v1/terms", "/api/v1/grades?code=ZZ 1");
        var validators = new ArrayList<String>();
        for (var path : paths) {
            validators.add(http.perform(get(path)).andExpect(status().isOk()).andReturn().getResponse().getHeader("ETag"));
            http.perform(get(path).header("If-None-Match", validators.getLast())).andExpect(status().isNotModified())
                    .andExpect(content().string(""));
        }
        db.update("update term set label = 'Renamed' where id = 'fixture'");
        db.update("update grade_count set count = 11 where grade = 'A' and distribution_id = -1");
        http.perform(get(paths.get(0)).header("If-None-Match", validators.get(0))).andExpect(status().isOk())
                .andExpect(jsonPath("$[1].label").value("Renamed"));
        http.perform(get(paths.get(1)).header("If-None-Match", validators.get(1))).andExpect(status().isOk())
                .andExpect(jsonPath("$.records[0].counts.A").value(11));
    }

    @Test
    void missingCourseReturns404() throws Exception {
        http.perform(get("/api/v1/courses/{code}","ZZ 9").param("term","fixture"))
                .andExpect(status().isNotFound());
    }

    // Arguments are placed inside JSON strings unescaped, so JSON escapes in them are decoded.
    private static MockHttpServletRequestBuilder generate(String term, String code) {
        return post("/api/v1/schedules/generate").contentType(MediaType.APPLICATION_JSON).content("""
                {"term":"%s","courses":["%s"],"limit":1,"preferences":{"travelMinutes":0,"earliest":0,
                "latest":1440,"openOnly":false,"minimizeGaps":false,"fewerDays":false,"fewerTransfers":false,
                "shorterDays":false,"preferredInstructors":[],"pinned":[],"excluded":[],"blocked":[]}}
                """.formatted(term, code));
    }
}
