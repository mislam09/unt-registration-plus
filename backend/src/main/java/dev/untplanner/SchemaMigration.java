package dev.untplanner;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.flywaydb.core.api.callback.Callback;
import org.flywaydb.core.api.callback.Context;
import org.flywaydb.core.api.callback.Event;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.flyway.FlywayMigrationStrategy;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.sql.SQLException;
import java.util.LinkedHashMap;

/**
 * Chooses what Flyway does at startup. {@code migrate} applies pending migrations. {@code
 * validate} only checks that the database already has every migration in this build, so a
 * serving process can run as a role without DDL privileges while a separate step migrates.
 */
@Configuration(proxyBeanMethods = false)
class SchemaMigration {
    private static final Logger log = LoggerFactory.getLogger(SchemaMigration.class);

    @Bean
    FlywayMigrationStrategy flywayMigrationStrategy(@Value("${planner.flyway.mode}") String mode) {
        return switch (mode) {
            case "migrate" -> Flyway::migrate;
            case "validate" -> Flyway::validate;
            default -> throw new IllegalArgumentException("planner.flyway.mode must be migrate or validate");
        };
    }

    /**
     * Default privileges that let an import role write every new table also cover Flyway's
     * history table, which would let that role change which migrations count as applied. After
     * each migration run, including one that fails, only the table's owner keeps any privilege
     * other than SELECT on it.
     */
    @Bean
    Callback schemaHistoryOwnerOnly() {
        return new Callback() {
            @Override
            public boolean supports(Event event, Context context) {
                return event == Event.AFTER_MIGRATE || event == Event.AFTER_MIGRATE_ERROR;
            }

            @Override
            public boolean canHandleInTransaction(Event event, Context context) {
                return true;
            }

            @Override
            public void handle(Event event, Context context) {
                var config = context.getConfiguration();
                String schema = config.getDefaultSchema() != null ? config.getDefaultSchema()
                        : config.getSchemas().length > 0 ? config.getSchemas()[0] : null;
                var revocations = new LinkedHashMap<String,String>();
                String table = null;
                try (var query = context.getConnection().prepareStatement("""
                        select c.oid::regclass::text, coalesce(quote_ident(r.rolname), 'public'),
                               string_agg(distinct a.privilege_type, ', ')
                        from pg_class c join pg_namespace n on n.oid = c.relnamespace
                        cross join aclexplode(c.relacl) a left join pg_roles r on r.oid = a.grantee
                        where c.relname = ? and n.nspname = coalesce(?, current_schema())
                          and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'
                        group by 1, 2""")) {
                    query.setString(1, config.getTable());
                    query.setString(2, schema);
                    try (var rows = query.executeQuery()) {
                        while (rows.next()) {
                            table = rows.getString(1);
                            revocations.put(rows.getString(2), rows.getString(3));
                        }
                    }
                    for (var grant : revocations.entrySet()) {
                        try (var revoke = context.getConnection().createStatement()) {
                            revoke.execute("revoke " + grant.getValue() + " on " + table + " from " + grant.getKey());
                        }
                        log.info("Revoked {} on {} from {}", grant.getValue(), table, grant.getKey());
                    }
                } catch (SQLException e) {
                    throw new FlywayException("Cannot restrict privileges on the schema history table", e);
                }
            }

            @Override
            public String getCallbackName() {
                return "schemaHistoryOwnerOnly";
            }
        };
    }
}
