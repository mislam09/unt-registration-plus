package dev.untplanner;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.exception.FlywayValidateException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Each case migrates into its own schema so the shared test schema stays untouched. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
class SchemaMigrationTest {
    private static final String PROBE = "schema_migration_probe";
    @Autowired JdbcTemplate db;
    @Autowired DataSource dataSource;
    @TempDir Path failing;

    @BeforeEach
    @AfterEach
    void dropProbe() {
        if (db.queryForObject("select to_regnamespace(?) is not null", Boolean.class, PROBE)) {
            db.execute("alter default privileges in schema " + PROBE + " revoke all on tables from public");
            db.execute("drop schema " + PROBE + " cascade");
        }
    }

    private static String[] inProbe(String... args) {
        return Stream.concat(Stream.of("--spring.flyway.schemas=" + PROBE, "--spring.flyway.default-schema=" + PROBE),
                Stream.of(args)).toArray(String[]::new);
    }

    private Flyway probe() {
        return Flyway.configure().dataSource(dataSource).schemas(PROBE).defaultSchema(PROBE).load();
    }

    private static void startValidating() {
        var app = new SpringApplication(PlannerApplication.class);
        app.setWebApplicationType(WebApplicationType.NONE);
        app.run(inProbe("--planner.flyway.mode=validate")).close();
    }

    private List<String> publicPrivileges(String table) {
        return db.queryForList("""
                select a.privilege_type from pg_class c cross join aclexplode(c.relacl) a
                where c.oid = ?::regclass and a.grantee = 0 order by 1""", String.class, PROBE + "." + table);
    }

    @Test
    void migrateCommandAppliesEveryMigrationWithoutServing() throws Exception {
        try (var context = PlannerApplication.migrate(inProbe("--planner.flyway.mode=validate"))) {
            assertThat(context).isNotInstanceOf(WebServerApplicationContext.class);
            var migrations = context.getBean(Flyway.class).getConfiguration().getDataSource();
            try (var connection = migrations.getConnection()) {
                assertThat(connection.getNetworkTimeout()).isZero();
            }
        }
        assertThat(probe().info().applied()).isNotEmpty();
        assertThat(probe().info().pending()).isEmpty();
    }

    @Test
    void validateModeStartsOnlyOnceMigrationsAreApplied() {
        PlannerApplication.migrate(inProbe("--spring.flyway.target=1")).close();
        int pending = probe().info().pending().length;
        assertThat(pending).isPositive();
        assertThatThrownBy(SchemaMigrationTest::startValidating).rootCause()
                .isInstanceOf(FlywayValidateException.class).hasMessageContaining("not applied");
        assertThat(probe().info().pending()).hasSize(pending);
        PlannerApplication.migrate(inProbe()).close();
        startValidating();
    }

    @Test
    void onlyTheOwnerKeepsWritePrivilegesOnTheSchemaHistory() {
        db.execute("create schema " + PROBE);
        db.execute("alter default privileges in schema " + PROBE
                + " grant select, insert, update, delete, truncate on tables to public");
        PlannerApplication.migrate(inProbe()).close();
        assertThat(publicPrivileges("flyway_schema_history")).containsExactly("SELECT");
        assertThat(publicPrivileges("offering")).containsExactly("DELETE", "INSERT", "SELECT", "TRUNCATE", "UPDATE");
    }

    /** The deployed roles get their table privileges only through the owner's defaults. */
    @Test
    void everyMigratedTableTakesTheDefaultPrivileges() {
        db.execute("create schema " + PROBE);
        db.execute("alter default privileges in schema " + PROBE + " grant select on tables to public");
        PlannerApplication.migrate(inProbe()).close();
        var tables = db.queryForList("""
                select relname from pg_class where relnamespace = ?::regnamespace and relkind = 'r'
                and relname <> 'flyway_schema_history' order by 1""", String.class, PROBE);
        assertThat(tables).contains("distribution", "grade_count", "grade_coverage");
        for (var table : tables) assertThat(publicPrivileges(table)).as(table).containsExactly("SELECT");
    }

    /** Adds a migration after the last real one that fails once it has created a table. */
    private String[] withFailingMigration() throws IOException {
        Files.writeString(failing.resolve("V900__fails.sql"), "create table probe_failed (id int);\nselect 1 / 0;\n");
        return inProbe("--spring.flyway.locations=classpath:db/migration,filesystem:" + failing.toAbsolutePath());
    }

    @Test
    void aFailedMigrationStillLeavesOnlyTheOwnerWritingTheSchemaHistory() throws IOException {
        db.execute("create schema " + PROBE);
        db.execute("alter default privileges in schema " + PROBE
                + " grant select, insert, update, delete, truncate on tables to public");
        var args = withFailingMigration();
        assertThatThrownBy(() -> PlannerApplication.migrate(args).close()).rootCause()
                .hasMessageContaining("division by zero");
        assertThat(publicPrivileges("flyway_schema_history")).containsExactly("SELECT");
    }

    @Test
    void aFailedMigrationAppliesNoneOfTheMigrationsPendingWithIt() throws IOException {
        db.execute("create schema " + PROBE);
        int pending = probe().info().pending().length;
        assertThat(pending).isPositive();
        var args = withFailingMigration();
        assertThatThrownBy(() -> PlannerApplication.migrate(args).close()).rootCause()
                .hasMessageContaining("division by zero");
        assertThat(probe().info().applied()).isEmpty();
        assertThat(probe().info().pending()).hasSize(pending);
        assertThat(db.queryForObject("select to_regclass(?) is null and to_regclass(?) is null", Boolean.class,
                PROBE + ".offering", PROBE + ".probe_failed")).isTrue();
    }

    /**
     * A role that passed on its INSERT privilege on the schema history keeps it, because REVOKE
     * without CASCADE refuses to remove a privilege granted onwards. Roles belong to the whole
     * server, so their names include the database's, and they sort before public, so the failing
     * revocation comes before the one from public.
     */
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aRevocationThatFailsAfterAFailedMigrationIsLoggedWithoutHidingTheMigrationError(CapturedOutput output)
            throws IOException, SQLException {
        String database = db.queryForObject("select current_database()", String.class);
        String grantor = db.queryForObject("select quote_ident(?)", String.class, "history_grantor_" + database);
        String grantee = db.queryForObject("select quote_ident(?)", String.class, "history_grantee_" + database);
        String history = PROBE + ".flyway_schema_history";
        db.execute("drop role if exists " + grantor + ", " + grantee);
        try {
            PlannerApplication.migrate(inProbe()).close();
            db.execute("create role " + grantor);
            db.execute("create role " + grantee);
            db.execute("grant usage on schema " + PROBE + " to " + grantor);
            db.execute("grant insert on " + history + " to " + grantor + " with grant option");
            try (var connection = dataSource.getConnection(); var statement = connection.createStatement()) {
                connection.setAutoCommit(false);
                statement.execute("set local role " + grantor);
                statement.execute("grant insert on " + history + " to " + grantee);
                connection.commit();
            }
            db.execute("grant select, insert, update, delete on " + history + " to public");
            var args = withFailingMigration();
            assertThatThrownBy(() -> PlannerApplication.migrate(args).close()).rootCause()
                    .hasMessageContaining("division by zero");
            assertThat(publicPrivileges("flyway_schema_history")).containsExactly("SELECT");
            assertThat(output.getOut().lines().filter(line -> line.contains(" ERROR ")
                    && line.contains(SchemaMigration.class.getName())
                    && line.contains("Cannot revoke INSERT on flyway_schema_history from " + grantor
                            + " after the failed migration"))).hasSize(1);
            assertThat(output.getOut()).contains("dependent privileges exist");
            // After a successful run the same failure still stops the migration.
            assertThatThrownBy(() -> PlannerApplication.migrate(inProbe()).close()).rootCause()
                    .hasMessageContaining("dependent privileges exist");
        } finally {
            dropProbe();
            db.execute("drop role if exists " + grantor + ", " + grantee);
        }
    }

    @Test
    void migratingAnExistingSchemaAgainRevokesLaterWriteGrantsOnItsHistory() {
        PlannerApplication.migrate(inProbe()).close();
        db.execute("grant select, insert, update, delete on " + PROBE + ".flyway_schema_history to public");
        assertThat(probe().info().pending()).isEmpty();
        PlannerApplication.migrate(inProbe()).close();
        assertThat(publicPrivileges("flyway_schema_history")).containsExactly("SELECT");
    }
}
