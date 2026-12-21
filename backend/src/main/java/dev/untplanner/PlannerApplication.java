package dev.untplanner;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.scheduling.annotation.EnableScheduling;

import java.util.Arrays;
import java.util.Map;

@SpringBootApplication
@EnableScheduling
public class PlannerApplication {
    /** {@code java -jar planner.jar migrate} applies pending migrations and exits without serving. */
    public static void main(String[] args) {
        if (args.length > 0 && args[0].equals("migrate")) {
            System.exit(SpringApplication.exit(migrate(Arrays.copyOfRange(args, 1, args.length))));
        }
        SpringApplication.run(PlannerApplication.class, args);
    }

    static ConfigurableApplicationContext migrate(String... args) {
        var app = new SpringApplication(PlannerApplication.class);
        app.setWebApplicationType(WebApplicationType.NONE);
        app.addInitializers(context -> context.getEnvironment().getPropertySources().addFirst(
                new MapPropertySource("migrate", Map.of("planner.flyway.mode", "migrate"))));
        return app.run(args);
    }
}
