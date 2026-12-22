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
 * Whether the planner can serve the catalog and the grade records, which it cannot while the
 * database is down or lacks a table or column that this version reads. Empty tables are fine. A
 * column of another type passes. After a rollback the older planner answers, so a migration that
 * changes a type needs a check of it here one release earlier. Health checks are not rate limited,
 * so the database is asked at most once a second and other checks repeat its last answer. A check
 * arriving while the database is being asked waits for that answer.
 */
@RestController
class HealthController {
    static final long PROBE_NANOS = 1_000_000_000L;
    /** Reads at most one row of each table that requests read, with every column they use. */
    private static final String READ_CATALOG = """
            select (select row(id,label,kind,url)::text from source limit 1),
              (select row(id,source_id,collected_on)::text from import_batch limit 1),
              (select row(id,label,starts,ends,batch_id,scope,example_codes,example_pinned)::text
                 from term limit 1),
              (select row(term_id,course_code,title,credits,credits_max,description,prerequisites,
                 corequisites)::text from offering limit 1),
              (select row(term_id,course_code,class_number,section_number,component,mode,status,seats,
                 capacity,timing)::text from section limit 1),
              (select row(term_id,class_number,starts,ends)::text from section_dates limit 1),
              (select row(term_id,class_number,day,start_min,end_min,campus,room,starts,ends)::text
                 from meeting limit 1),
              (select row(term_id,class_number,instructor_id)::text from section_instructor limit 1),
              (select row(id,name)::text from instructor limit 1),
              (select row(term_id,course_code,option_number,class_number)::text from option_member limit 1),
              (select row(id,batch_id,period,course_code,instructor_label,convention)::text
                 from distribution limit 1),
              (select row(distribution_id,grade,count)::text from grade_count limit 1),
              (select row(batch_id,period,course_code,convention,status,sections,students)::text
                 from grade_coverage limit 1)
            """;
    private static final Logger log = LoggerFactory.getLogger(HealthController.class);
    private final Supplier<String> database;
    private final LongSupplier clock;
    private boolean probed, up = true;
    private long answered;

    @Autowired
    HealthController(JdbcClient db) {
        this(() -> {
            try {
                db.sql(READ_CATALOG).query().singleRow();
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
