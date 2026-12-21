package dev.untplanner;

import com.fasterxml.jackson.annotation.JsonInclude;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * Whether the planner can serve the catalog, which it cannot while the database is down or holds no
 * readable catalog. Health checks are not rate limited, so the database is asked at most once a
 * second and other checks repeat its last answer. A check arriving while the database is being
 * asked waits for that answer.
 */
@RestController
class HealthController {
    static final long PROBE_NANOS = 1_000_000_000L;
    private static final Logger log = LoggerFactory.getLogger(HealthController.class);
    private final Supplier<String> database;
    private final LongSupplier clock;
    private boolean probed, up = true;
    private long answered;

    @Autowired
    HealthController(JdbcClient db) {
        this(() -> {
            try {
                db.sql("select exists(select 1 from term)").query(Boolean.class).single();
                return null;
            } catch (DataAccessException ex) {
                return NestedExceptionUtils.getMostSpecificCause(ex).toString().replaceAll("\\s+", " ");
            }
        }, System::nanoTime);
    }

    /** {@code database} returns what is wrong with the database, or null. */
    HealthController(Supplier<String> database, LongSupplier clock) {
        this.database = database;
        this.clock = clock;
    }

    /** {@code problem} is left out while there is none. */
    record Health(String status, @JsonInclude(JsonInclude.Include.NON_NULL) String problem) {}

    @GetMapping("/api/v1/health")
    synchronized ResponseEntity<Health> health() {
        if (!probed || clock.getAsLong() - answered >= PROBE_NANOS) {
            String problem = database.get();
            answered = clock.getAsLong();
            probed = true;
            // Checks repeat every few seconds, so only a change is logged.
            if (up && problem != null) log.warn("The database check failed: {}", problem);
            if (!up && problem == null) log.info("The database answers again");
            up = problem == null;
        }
        return up ? ResponseEntity.ok(new Health("up", null))
                : ResponseEntity.status(503).body(new Health("unavailable", "database"));
    }
}
