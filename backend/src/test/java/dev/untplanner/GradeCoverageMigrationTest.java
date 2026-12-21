package dev.untplanner;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Migrates its own schema so the shared test schema stays untouched. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
class GradeCoverageMigrationTest {
    private static final String PROBE = "grade_coverage_probe";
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

    private void insertSection() {
        db.update("insert into " + PROBE + ".source values ('grades', 'Grades', 'external', null)");
        db.update("insert into " + PROBE + ".import_batch overriding system value values (1, 'grades', ?, current_date, now(), 1)",
                "0".repeat(64));
        db.update("insert into " + PROBE + ".course values ('ZZ 1', 'ZZ', '1')");
        db.update("insert into " + PROBE + ".distribution overriding system value values (1, 1, '2025 Fall', 'ZZ 1', '001', '1', 'Avery Reed', 'Codes')");
    }

    private void count(String grade) {
        db.update("insert into " + PROBE + ".grade_count values (1, ?, 1)", grade);
    }

    @Test
    void gradeCodesWithoutLettersAreStoredAsReleased() {
        migrate("4");
        insertSection();
        assertThatThrownBy(() -> count("***")).isInstanceOf(DataIntegrityViolationException.class);
        migrate("latest");
        count("***");
        count("WA");
        assertThat(db.queryForList("select grade from " + PROBE + ".grade_count order by 1", String.class))
                .containsExactly("***", "WA");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "A B", "ABCDEF", "É", "A\t"})
    void gradeCodesAreStillOneToFiveVisibleCharacters(String grade) {
        migrate("latest");
        insertSection();
        assertThatThrownBy(() -> count(grade)).isInstanceOf(DataIntegrityViolationException.class);
    }

    private void coverage(String status, int sections, Integer students) {
        db.update("insert into " + PROBE + ".grade_coverage values (1, '2025 Fall', 'ZZ 1', 'Codes', ?, ?, ?)",
                status, sections, students);
    }

    @Test
    void coverageWithholdsEnrollmentOnlyForSectionsWithoutGrades() {
        migrate("latest");
        insertSection();
        coverage("shown", 3, 90);
        coverage("enrollment_mismatch", 1, 5);
        coverage("no_grades", 4, null);
        assertThat(db.queryForObject("select count(*) from " + PROBE + ".grade_coverage", Integer.class)).isEqualTo(3);
    }

    /** Sections under five have no status, so no reader of the table can return or count them. */
    @ParameterizedTest
    @CsvSource({"small_group,1,", "small_group,1,4", "no_grades,1,30", "shown,1,", "missing_instructor,1,",
            "shown,1,4", "enrollment_mismatch,0,20", "unknown,1,20"})
    void coverageRejectsSmallGroupsAndUnknownStatuses(String status, int sections, Integer students) {
        migrate("latest");
        insertSection();
        assertThatThrownBy(() -> coverage(status, sections, students))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
