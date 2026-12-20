package dev.untplanner;

import com.zaxxer.hikari.HikariDataSource;
import org.springframework.boot.autoconfigure.flyway.FlywayConfigurationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;

import java.util.List;
import java.util.Properties;

@Configuration(proxyBeanMethods = false)
class MigrationConnections {
    // Flyway connects as its own user through a separate data source that does not receive the pool's
    // driver properties. Reads stay unlimited there because a migration may outlast any request.
    @Bean
    FlywayConfigurationCustomizer migrationConnectionLimits(HikariDataSource pool) {
        return flyway -> {
            if (flyway.getDataSource() instanceof SimpleDriverDataSource migrations) {
                var limits = new Properties();
                for (var name : List.of("connectTimeout", "loginTimeout")) {
                    var value = pool.getDataSourceProperties().getProperty(name);
                    if (value != null) limits.setProperty(name, value);
                }
                migrations.setConnectionProperties(limits);
            }
        };
    }
}
