package dev.untplanner;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Migrates its own schema so the shared test schema stays untouched. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
class GradeSourceMigrationTest {
    private static final String PROBE = "grade_source_probe";
    @Autowired JdbcTemplate db;
    @Autowired DataSource dataSource;

    @BeforeEach
    @AfterEach
    void dropProbe() {
        db.execute("drop schema if exists " + PROBE + " cascade");
    }

    private void migrate(String target) {
        Flyway.configure().dataSource(dataSource).schemas(PROBE).defaultSchema(PROBE).target(target).load().migrate();
    }

    @Test
    void gradeSourcesImportedEarlierCreditTheUniversityAndLinkTheRequest() {
        migrate("3");
        db.update("insert into " + PROBE + ".source values (?,?,?,?), (?,?,?,?), (?,?,?,?)",
                "unt-grade-distributions", "UNT Grade Distributions", "external",
                "https://github.com/jeffw16/unt-grade-distributions/tree/83dfcbae8a8fd0810584264149ebf99a22f258a7/static",
                "unt-grades-2e79c251", "University of North Texas, via Grades LLC", "external",
                "https://foia.grades.llc/schools/unt/requests/2e79c251/dataset",
                "demo", "Synthetic demo", "synthetic", null);
        migrate("latest");
        List<List<String>> sources = db.query("select id, label, url from " + PROBE + ".source order by id",
                (row, i) -> Arrays.asList(row.getString(1), row.getString(2), row.getString(3)));
        assertThat(sources).containsExactly(
                Arrays.asList("demo", "Synthetic demo", null),
                List.of("unt-grade-distributions", "University of North Texas, via UNT Grade Distributions",
                        "https://github.com/jeffw16/unt-grade-distributions/tree/83dfcbae8a8fd0810584264149ebf99a22f258a7/static"),
                List.of("unt-grades-2e79c251", "University of North Texas, via Grades LLC",
                        "https://foia.grades.llc/schools/unt/requests/2e79c251"));
    }
}
