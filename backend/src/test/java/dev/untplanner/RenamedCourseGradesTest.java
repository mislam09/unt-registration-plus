package dev.untplanner;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;

import static org.hamcrest.Matchers.equalTo;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Grades of a course that UNT lists under a new code: STAT 3680, which was MATH 3680. */
@SpringBootTest
@AutoConfigureMockMvc
@Transactional
@Sql("/catalog.sql")
class RenamedCourseGradesTest {
    private static final String OLD = "MATH 3680", NEW = "STAT 3680";
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;
    private int section = 100;

    @BeforeEach
    void bothCodesAreCourses() {
        db.update("""
                insert into course values ('MATH 3680','MATH','3680'), ('STAT 3680','STAT','3680')
                on conflict do nothing""");
    }

    private ResultActions ask(String route, String name, String... values) throws Exception {
        return http.perform(get("/api/v1" + route).param(name, values)).andExpect(status().isOk());
    }

    /** Adds one section whose students all got this grade. */
    private void taught(String period, String code, String instructor, String grade, int students) {
        taught(period, code, instructor, grade, students, "Historical");
    }

    private void taught(String period, String code, String instructor, String grade, int students,
                        String convention) {
        long id = db.queryForObject("""
                insert into distribution (batch_id,period,course_code,section_number,session,instructor_label,convention)
                values (-2,?,?,?,'1',?,?) returning id""", Long.class, period, code,
                String.valueOf(section++), instructor, convention);
        db.update("insert into grade_count values (?,?,?)", id, grade, students);
    }

    /** One semester with the old code alone and one with both. */
    private void taughtUnderBoth() {
        taught("2017 Fall", OLD, "Avery Reed", "A", 10);
        taught("2018 Spring", OLD, "Avery Reed", "B", 20);
        taught("2018 Spring", NEW, "Avery Reed", "B", 5);
        taught("2018 Spring", NEW, "Jordan Lee", "C", 7);
    }

    @Test
    void recordsOfBothCodesAreAnsweredUnderTheNewOne() throws Exception {
        taughtUnderBoth();
        ask("/grades", "code", " stat 3680 ")
                .andExpect(jsonPath("$.formerCode").value(OLD))
                .andExpect(jsonPath("$.records[*].period").value(
                        equalTo(List.of("2018 Spring", "2018 Spring", "2017 Fall"))))
                .andExpect(jsonPath("$.records[*].instructor").value(
                        equalTo(List.of("Avery Reed", "Jordan Lee", "Avery Reed"))))
                .andExpect(jsonPath("$.records[*].counts").value(
                        equalTo(List.of(Map.of("B", 25), Map.of("C", 7), Map.of("A", 10)))))
                .andExpect(jsonPath("$.records[*].sample").value(equalTo(List.of(25, 7, 10))));
    }

    @Test
    void sectionsLeftOutUnderBothCodesAddUpForEachReason() throws Exception {
        db.update("""
                insert into grade_coverage values (-2,'2017 Fall','MATH 3680','Historical','shown',2,40),
                    (-2,'2018 Spring','MATH 3680','Historical','shown',3,60),
                    (-2,'2018 Spring','STAT 3680','Historical','shown',1,20),
                    (-2,'2018 Spring','MATH 3680','Historical','no_grades',1,null),
                    (-2,'2018 Spring','STAT 3680','Historical','no_grades',2,null),
                    (-2,'2018 Spring','MATH 3680','Historical','blank_grade',1,30),
                    (-2,'2018 Spring','STAT 3680','Historical','blank_grade',1,12)""");
        ask("/grades", "code", NEW)
                .andExpect(content().string("""
                        {"records":[],"coverage":[{"period":"2018 Spring","source":"Historical test fixture",\
                        "url":"https://example.org/","convention":"Historical","shown":4,"excluded":[\
                        {"reason":"no_grades","sections":3,"students":null},\
                        {"reason":"blank_grade","sections":2,"students":42}]},\
                        {"period":"2017 Fall","source":"Historical test fixture","url":"https://example.org/",\
                        "convention":"Historical","shown":2,"excluded":[]}]}"""));
    }

    @Test
    void theSummaryAddsUpBothCodes() throws Exception {
        taughtUnderBoth();
        ask("/grades/summary", "code", NEW).andExpect(content().string("""
                {"courses":[{"code":"STAT 3680","latest":"2018 Spring","semesters":2,\
                "counts":{"A":10,"B":25,"C":7},"sample":42,"source":"Historical test fixture",\
                "url":"https://example.org/","convention":"Historical","instructorCount":2,"instructors":[\
                {"name":"Avery Reed","latest":"2018 Spring","semesters":2,"counts":{"A":10,"B":25},"sample":35},\
                {"name":"Jordan Lee","latest":"2018 Spring","semesters":1,"counts":{"C":7},"sample":7}]}]}"""));
    }

    /** Releases count grades in different ways, so the summary covers the newest one of both codes. */
    @Test
    void theSummaryLeavesOutAnOldCodeThatOnlyAnEarlierReleaseHas() throws Exception {
        taught("2017 Fall", OLD, "Avery Reed", "A", 10);
        taught("2018 Spring", NEW, "Avery Reed", "B", 5, "Newer");
        ask("/grades/summary", "code", NEW).andExpect(jsonPath("$.courses[0].latest").value("2018 Spring"))
                .andExpect(jsonPath("$.courses[0].semesters").value(1))
                .andExpect(jsonPath("$.courses[0].counts").value(equalTo(Map.of("B", 5))))
                .andExpect(jsonPath("$.courses[0].convention").value("Newer"));
        ask("/grades", "code", NEW).andExpect(jsonPath("$.records[*].sample").value(equalTo(List.of(5, 10))))
                .andExpect(jsonPath("$.formerCode").value(OLD));
    }

    @Test
    void theOldCodeAloneIsEnoughForAHistory() throws Exception {
        taught("2017 Fall", OLD, "Avery Reed", "A", 10);
        ask("/grades", "code", NEW).andExpect(jsonPath("$.records[*].sample").value(equalTo(List.of(10))))
                .andExpect(jsonPath("$.formerCode").value(OLD));
        ask("/grades/summary", "code", NEW).andExpect(jsonPath("$.courses[0].code").value(NEW))
                .andExpect(jsonPath("$.courses[0].sample").value(10));
    }

    @Test
    void theFormerCodeIsNamedOnlyWhereItHasGrades() throws Exception {
        taught("2018 Spring", NEW, "Avery Reed", "B", 5);
        for (var code : List.of(NEW, OLD, "ZZ 1")) {
            ask("/grades", "code", code).andExpect(jsonPath("$.formerCode").doesNotHaveJsonPath());
        }
    }

    @Test
    void theOldCodeStillAnswersWithItsOwnGrades() throws Exception {
        taughtUnderBoth();
        ask("/grades", "code", OLD).andExpect(jsonPath("$.records[*].sample").value(equalTo(List.of(20, 10))))
                .andExpect(jsonPath("$.formerCode").doesNotHaveJsonPath());
        // Each code gets all of its grades when one request asks for both.
        ask("/grades/summary", "code", OLD, NEW, "ZZ 1")
                .andExpect(jsonPath("$.courses[*].code").value(equalTo(List.of(OLD, NEW, "ZZ 1"))))
                .andExpect(jsonPath("$.courses[*].sample").value(equalTo(List.of(30, 42, 12))));
    }

    @Test
    void anInstructorHasTheCourseOnceUnderTheNewCode() throws Exception {
        db.update("insert into term values ('newer','Newer',current_date-200,current_date-100,-2)");
        db.update("insert into offering values ('newer','STAT 3680','Applied Statistics',3)");
        db.update("insert into course values ('PHYS 1000','PHYS','1000') on conflict do nothing");
        taughtUnderBoth();
        taught("2018 Spring", "PHYS 1000", "Avery Reed", "A", 9);
        // Courses of one semester follow their codes, which is the new one here.
        ask("/instructors", "name", "Avery Reed")
                .andExpect(jsonPath("$.instructors[0].courses[*].code").value(equalTo(List.of("PHYS 1000", NEW))))
                .andExpect(jsonPath("$.instructors[0].courses[1].title").value("Applied Statistics"))
                .andExpect(jsonPath("$.instructors[0].courses[1].semesters").value(2))
                .andExpect(jsonPath("$.instructors[0].courses[1].counts").value(equalTo(Map.of("A", 10, "B", 25))))
                .andExpect(jsonPath("$.instructors[0].courses[1].sample").value(35));
    }
}
