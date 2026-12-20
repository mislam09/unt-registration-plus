package dev.untplanner.schedule;

import dev.untplanner.catalog.Catalog;
import dev.untplanner.catalog.Course;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;

/** Reads requested courses and their term's dates from one snapshot. */
@Repository
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
class Offerings {
    private final Catalog catalog;
    private final JdbcClient db;

    /** Courses to schedule and the inclusive dates of their term, or null dates when unknown. */
    record Term(List<Course> courses, LocalDate starts, LocalDate ends) {}

    Offerings(Catalog catalog, JdbcClient db) {
        this.catalog = catalog;
        this.db = db;
    }

    public Term load(String term, List<String> codes) {
        var courses = catalog.courses(term, codes);
        if (courses.isEmpty()) return new Term(courses, null, null);
        return db.sql("select starts, ends from term where id = :term").param("term", term.strip())
                .query((rs, n) -> new Term(courses, rs.getObject(1, LocalDate.class), rs.getObject(2, LocalDate.class)))
                .single();
    }
}
