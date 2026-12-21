package dev.untplanner;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

import javax.sql.DataSource;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/** Commits its own rows, because the request and the writer need separate connections. */
@SpringBootTest
@AutoConfigureMockMvc
class GradeSnapshotTest {
    private static final String CODE = "ZZ 71";
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;
    @Autowired DataSource dataSource;

    @BeforeEach
    @AfterEach
    void clean() {
        db.update("delete from grade_coverage where course_code=?", CODE);
        db.update("delete from distribution where course_code=?", CODE);
        db.update("delete from import_batch where source_id='snapshot-test'");
        db.update("delete from source where id='snapshot-test'");
        db.update("delete from course where code=?", CODE);
    }

    private long batch;

    private void insertOneShownSection() {
        db.update("insert into source values ('snapshot-test', 'Snapshot test grades', 'external', null)");
        batch = db.queryForObject("""
                insert into import_batch (source_id, checksum, collected_on, record_count)
                values ('snapshot-test', repeat('e', 64), current_date, 1) returning id""", Long.class);
        db.update("insert into course values (?, 'ZZ', '71')", CODE);
        long id = db.queryForObject("""
                insert into distribution (batch_id, period, course_code, section_number, session,
                    instructor_label, convention)
                values (?, '2025 Fall', ?, '001', '1', 'Example', 'Snapshot') returning id""",
                Long.class, batch, CODE);
        db.update("insert into grade_count values (?, 'A', 10)", id);
        db.update("insert into grade_coverage values (?, '2025 Fall', ?, 'Snapshot', 'shown', 1, 10)", batch, CODE);
    }

    private boolean requestWaitsForCoverage() {
        return Boolean.TRUE.equals(db.queryForObject("""
                select exists (select from pg_locks where not granted
                    and relation = 'grade_coverage'::regclass and database = (
                        select oid from pg_database where datname = current_database()))""", Boolean.class));
    }

    /**
     * Holds a lock on grade_coverage so that the request reads its records, then waits to read its
     * coverage while another import's coverage commits.
     */
    @Test
    void recordsAndCoverageComeFromOneSnapshot() throws Exception {
        insertOneShownSection();
        try (Connection writer = dataSource.getConnection()) {
            writer.setAutoCommit(false);
            writer.createStatement().execute("lock table grade_coverage in access exclusive mode");
            var response = CompletableFuture.supplyAsync(() -> {
                try {
                    return http.perform(get("/api/v1/grades").param("code", CODE))
                            .andReturn().getResponse().getContentAsString();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
            var deadline = Instant.now().plus(Duration.ofSeconds(10));
            while (!requestWaitsForCoverage()) {
                assertThat(Instant.now()).as("request waiting for the lock").isBefore(deadline);
                Thread.sleep(20);
            }
            try (var insert = writer.prepareStatement("""
                    insert into grade_coverage values (?, '2025 Fall', ?, 'Snapshot',
                        'enrollment_mismatch', 1, 30)""")) {
                insert.setLong(1, batch);
                insert.setString(2, CODE);
                insert.execute();
            }
            writer.commit();
            assertThat(response.get(10, TimeUnit.SECONDS))
                    .contains("\"counts\":{\"A\":10}")
                    .contains("\"shown\":1,\"excluded\":[]");
        }
        assertThat(http.perform(get("/api/v1/grades").param("code", CODE))
                .andReturn().getResponse().getContentAsString())
                .contains("\"reason\":\"enrollment_mismatch\",\"sections\":1,\"students\":30");
    }
}
