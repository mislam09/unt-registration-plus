package dev.untplanner;

import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.NestedTestConfiguration;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class DatabaseTest {
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;

    @Test
    void readyWhenDatabaseResponds() throws Exception {
        http.perform(get("/api/v1/health")).andExpect(status().isOk())
                .andExpect(content().string("{\"status\":\"up\"}"));
    }

    /** Requests that together read every column the catalog and the grade records are served from. */
    private static final List<String> READS =
            List.of("/api/v1/terms", "/api/v1/courses?term=T&q=ZZ", "/api/v1/grades?code=ZZ 1");

    /** As after a rollback to a planner that is older than the schema. */
    @Test
    void healthFailsForExactlyTheColumnsThatTheCatalogAndTheGradesRead() throws Exception {
        insertSection();
        db.update("insert into instructor values ('test-1','Avery Reed')");
        db.update("insert into section_instructor values ('T','1','test-1')");
        db.update("insert into meeting values ('T','1',1,600,650,null,null,null,null)");
        db.update("insert into option_member values ('T','ZZ 1',1,'1')");
        // Last come those of section, which a search reads with "select *": a statement that is still
        // prepared for the last new name would fail the search at the end.
        var columns = db.query("""
                select table_name, column_name from information_schema.columns
                where table_schema = 'public' and table_name <> 'flyway_schema_history'
                order by table_name = 'section', table_name, column_name
                """, (row, n) -> row.getString(1) + " rename column " + row.getString(2));
        var softly = new SoftAssertions();
        int read = 0;
        db.execute("savepoint intact");
        for (var column : columns) {
            db.execute("alter table " + column + " to renamed");
            db.execute("savepoint renamed");
            boolean readable = READS.stream().allMatch(path -> answers(path, column));
            db.execute("rollback to savepoint renamed");
            softly.assertThat(health().equals(UP)).as(column).isEqualTo(readable);
            db.execute("rollback to savepoint intact");
            // The driver keeps statements prepared on the server, and this makes it prepare them again.
            db.execute("deallocate all");
            if (!readable) read++;
        }
        softly.assertAll();
        assertThat(read).isGreaterThan(60);
        assertThat(READS).allMatch(path -> answers(path, "at the end"));
        http.perform(get(READS.get(1))).andExpect(jsonPath("$.items.length()").value(1));
    }

    /** Whether a request succeeds. Each client has a limit, so every column gets its own. */
    private boolean answers(String path, String client) {
        try {
            return http.perform(get(path).with(request -> {
                request.setRemoteAddr(client);
                return request;
            })).andReturn().getResponse().getStatus() == 200;
        } catch (Exception unreadable) {
            return false;
        }
    }

    @Test
    void healthPassesOnAnEmptyCatalog() {
        db.execute("truncate source, course, instructor cascade");
        assertThat(health()).isEqualTo(UP);
    }

    private static final HealthController.Health UP = new HealthController.Health("up", null);

    /** A new controller, because one repeats its last answer for a second. */
    private HealthController.Health health() {
        return new HealthController(JdbcClient.create(db)).health().getBody();
    }

    @Test
    void pooledConnectionsStopWaitingOnStalledReads() {
        assertThat(db.execute((ConnectionCallback<Integer>) Connection::getNetworkTimeout)).isEqualTo(10_000);
    }

    @Nested
    @NestedTestConfiguration(NestedTestConfiguration.EnclosingConfiguration.OVERRIDE)
    @SpringBootTest(properties = {"spring.datasource.url=jdbc:postgresql://127.0.0.1:1/planner",
            "spring.flyway.enabled=false"})
    @AutoConfigureMockMvc
    class Unreachable {
        @Autowired MockMvc down;

        @Test
        void healthReportsUnavailable() throws Exception {
            down.perform(get("/api/v1/health")).andExpect(status().isServiceUnavailable())
                    .andExpect(content().string("{\"status\":\"unavailable\",\"problem\":\"database\"}"));
        }

        @Test
        void catalogReadsReturnProblemDetails() throws Exception {
            var generate = post("/api/v1/schedules/generate").contentType(MediaType.APPLICATION_JSON)
                    .content("""
                            {"term":"T","courses":["ZZ 1"],"limit":1,"preferences":{"travelMinutes":0,
                            "earliest":0,"latest":1440,"openOnly":false,"minimizeGaps":false,"fewerDays":false,
                            "fewerTransfers":false,"shorterDays":false,"preferredInstructors":[],"pinned":[],
                            "excluded":[],"blocked":[]}}
                            """);
            for (var request : List.of(get("/api/v1/terms"), get("/api/v1/courses?term=T"),
                    get("/api/v1/courses/batch?term=T&codes=Z"), get("/api/v1/grades?code=Z"),
                    get("/api/v1/grades/summary?code=Z"), get("/api/v1/instructors?name=Z"), generate)) {
                down.perform(request).andExpect(status().isServiceUnavailable())
                        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                        .andExpect(jsonPath("$.detail").value(containsString("temporarily unavailable")));
            }
        }
    }

    // Every PostgreSQL server has the database postgres, here one that answers but holds no catalog.
    @Nested
    @NestedTestConfiguration(NestedTestConfiguration.EnclosingConfiguration.OVERRIDE)
    @SpringBootTest(properties = {"spring.datasource.url=jdbc:postgresql://127.0.0.1:${DB_PORT:5437}/postgres",
            "spring.flyway.enabled=false"})
    @AutoConfigureMockMvc
    class WithoutACatalog {
        @Autowired MockMvc empty;

        @Test
        void healthReportsUnavailable() throws Exception {
            empty.perform(get("/api/v1/health")).andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.problem").value("database"));
        }
    }

    // The listener completes connections but never answers, like a stalled database server.
    @Nested
    @NestedTestConfiguration(NestedTestConfiguration.EnclosingConfiguration.OVERRIDE)
    @SpringBootTest(properties = "spring.flyway.enabled=false")
    @AutoConfigureMockMvc
    @Timeout(value = 60, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
    class Unresponsive {
        static final ServerSocket silent = listen();
        static final String url = "jdbc:postgresql://127.0.0.1:" + silent.getLocalPort() + "/planner";

        @DynamicPropertySource
        static void database(DynamicPropertyRegistry properties) {
            properties.add("spring.datasource.url", () -> url);
        }

        @Autowired MockMvc down;

        @Test
        void healthReportsUnavailableWithinSeconds() throws Exception {
            var started = System.nanoTime();
            down.perform(get("/api/v1/health")).andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.status").value("unavailable"));
            assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(10));
        }

        @Test
        void catalogReadReturnsProblemDetails() throws Exception {
            down.perform(get("/api/v1/terms")).andExpect(status().isServiceUnavailable())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.detail").value(containsString("temporarily unavailable")));
        }

        @Test
        void startupFailsWhenMigrationsCannotConnect() {
            var started = System.nanoTime();
            var app = new SpringApplicationBuilder(PlannerApplication.class).web(WebApplicationType.NONE);
            assertThatThrownBy(() -> app.run("--spring.datasource.url=" + url))
                    .hasRootCauseInstanceOf(SQLException.class);
            assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(20));
        }

        private static ServerSocket listen() {
            try {
                return new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
    }

    @Test
    void rejectsCrossCoursePairing() {
        insertSection();
        assertThatThrownBy(() -> db.update("insert into option_member values ('T','ZZ 2',1,'1')"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"date '2027-01-11',null", "null,date '2027-01-11'",
            "date '2027-01-12',date '2027-01-11'"})
    void meetingDatesAreBothSetOrBothNullAndOrdered(String dates) {
        insertSection();
        db.update("insert into meeting values ('T','1',1,600,650,null,null,null,null)");
        db.update("insert into meeting values ('T','1',2,600,650,null,null,date '2027-01-12',date '2027-01-12')");
        assertThatThrownBy(() -> db.update("insert into meeting values ('T','1',3,600,650,null,null," + dates + ")"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"date '2027-01-11',null", "null,date '2027-01-11'",
            "date '2027-01-12',date '2027-01-11'"})
    void sectionDatesAreBothSetAndOrdered(String dates) {
        insertSection();
        db.update("insert into section_dates values ('T','1',date '2027-01-11',date '2027-01-11')");
        db.update("delete from section_dates");
        assertThatThrownBy(() -> db.update("insert into section_dates values ('T','1'," + dates + ")"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aSectionWithoutSetTimesMayBeArranged() {
        insertSection();
        db.update("update section set timing = 'arranged'");
        assertThatThrownBy(() -> db.update("update section set timing = 'later'"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    /** The importer of an earlier version, which runs after a rollback, writes whole rows of these columns. */
    @Test
    void theRowsOfAnEarlierImporterStillFit() {
        insertSection();
        db.update("insert into term select 'U','Test',current_date,current_date,batch_id from term");
        assertThat(db.queryForList("""
                select column_name from information_schema.columns
                where table_schema = 'public' and table_name = 'section' order by ordinal_position""", String.class))
                .containsExactly("term_id", "course_code", "class_number", "section_number", "component", "mode",
                        "status", "seats", "capacity", "timing");
    }

    @Test
    void anExampleHasBothItsCoursesAndItsPins() {
        insertSection();
        assertThatThrownBy(() -> db.update("update term set example_codes = '{ZZ 1}'"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    // With or without dates, so that a repeated row is refused either way.
    @ParameterizedTest
    @ValueSource(strings = {"date '2027-01-11',date '2027-03-05'", "null,null"})
    void sectionKeepsOneMeetingPerDayStartAndFirstDate(String dates) {
        insertSection();
        var meeting = "insert into meeting values ('T','1',1,600,650,null,null,%s)";
        db.update(meeting.formatted(dates));
        db.update(meeting.formatted("date '2027-03-15',date '2027-05-07'"));
        assertThatThrownBy(() -> db.update(meeting.formatted(dates))).isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void creditMaximumIsOptionalAndMayReachThirty() {
        insertSection();
        var maximums = "select credits_max from offering where term_id = 'T' order by course_code";
        assertThat(db.queryForList(maximums, BigDecimal.class)).containsExactly(null, null);
        db.update("update offering set credits = 0, credits_max = 30 where term_id = 'T' and course_code = 'ZZ 1'");
        db.update("update offering set credits_max = 3.5 where term_id = 'T' and course_code = 'ZZ 2'");
        assertThat(db.queryForList(maximums, BigDecimal.class))
                .containsExactly(new BigDecimal("30.0"), new BigDecimal("3.5"));
    }

    // ZZ 2 has 3 credits.
    @ParameterizedTest
    @ValueSource(strings = {"3", "2.5", "0", "-1", "30.5", "31"})
    void creditMaximumMustExceedTheMinimumAndStayWithinBounds(String max) {
        insertSection();
        assertThatThrownBy(() -> db.update("update offering set credits_max = " + max
                + " where term_id = 'T' and course_code = 'ZZ 2'"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    private void insertSection() {
        db.update("insert into source values ('test','Test','synthetic',null)");
        long batch = db.queryForObject("""
                insert into import_batch(source_id,checksum,collected_on,record_count)
                values ('test',repeat('a',64),current_date,1) returning id""", Long.class);
        db.update("insert into term values ('T','Test',current_date,current_date,?)", batch);
        db.update("insert into course values ('ZZ 1','ZZ','1'),('ZZ 2','ZZ','2')");
        db.update("insert into offering values ('T','ZZ 1','First',3),('T','ZZ 2','Second',3)");
        db.update("insert into section values ('T','ZZ 1','1','001','Lab','Web','Open',1,1,'async')");
    }
}
