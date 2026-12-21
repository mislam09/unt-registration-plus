package dev.untplanner;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;

/**
 * Health checks are not rate limited, so the database is asked at most once a second and other
 * checks repeat its last answer. A check arriving while the database is being asked waits for
 * that answer.
 */
@RestController
class HealthController {
    static final long PROBE_NANOS = 1_000_000_000L;
    private final BooleanSupplier database;
    private final LongSupplier clock;
    private boolean probed, up;
    private long answered;

    @Autowired
    HealthController(JdbcClient db) {
        this(() -> {
            try {
                db.sql("select 1").query(Integer.class).single();
                return true;
            } catch (DataAccessException ex) {
                return false;
            }
        }, System::nanoTime);
    }

    HealthController(BooleanSupplier database, LongSupplier clock) {
        this.database = database;
        this.clock = clock;
    }

    record Health(String status) {}

    @GetMapping("/api/v1/health")
    synchronized ResponseEntity<Health> health() {
        if (!probed || clock.getAsLong() - answered >= PROBE_NANOS) {
            up = database.getAsBoolean();
            answered = clock.getAsLong();
            probed = true;
        }
        return up ? ResponseEntity.ok(new Health("up")) : ResponseEntity.status(503).body(new Health("unavailable"));
    }
}
