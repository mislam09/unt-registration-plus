package dev.untplanner;

import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {
    private final JdbcClient db;

    HealthController(JdbcClient db) {
        this.db = db;
    }

    record Health(String status) {}

    @GetMapping("/api/v1/health")
    ResponseEntity<Health> health() {
        try {
            db.sql("select 1").query(Integer.class).single();
            return ResponseEntity.ok(new Health("up"));
        } catch (DataAccessException ex) {
            return ResponseEntity.status(503).body(new Health("unavailable"));
        }
    }
}
