package dev.untplanner.catalog;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

/**
 * Grade records and coverage of one course. Both reads share one repeatable-read snapshot, so a
 * response never pairs the records of one grade import with the coverage of another.
 */
@Repository
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class GradeHistory {
    private final JdbcClient db;

    GradeHistory(JdbcClient db) {
        this.db = db;
    }

    public record History(String period, String instructor, String source, String url,
                          String convention, Map<String,Integer> counts, int sample) {}

    /**
     * Sections the importer left out for one reason, with their enrollment as released. students
     * is null for sections that list no grades.
     */
    public record Exclusion(String reason, int sections, Integer students) {}

    /**
     * How many sections of the course one release shows for a semester, and which it left out.
     * Sections under five students are left out of these counts too, so that nothing the API
     * returns depends on them, and a semester with no other section has no entry.
     */
    public record Coverage(String period, String source, String url, String convention, int shown,
                           List<Exclusion> excluded) {}

    /** A course's grade records and coverage, read from one snapshot. */
    public record Grades(List<History> records, List<Coverage> coverage) {}

    private static final String NEWEST_FIRST = """
            left(period,4) desc,
            case split_part(period,' ',2)
                when 'Fall' then 3 when 'Summer' then 2 when 'Spring' then 1 else 0 end desc,
            period, s.label, s.url, convention""";

    public Grades of(String code) {
        return new Grades(records(code), coverage(code));
    }

    private List<History> records(String code) {
        record Key(String period, String instructor, String source, String url, String convention) {}
        Map<Key, Map<String,Integer>> groups = new LinkedHashMap<>();
        db.sql("""
                select d.period,d.instructor_label,s.label,s.url,d.convention,g.grade,sum(g.count) as total
                from distribution d join grade_count g on g.distribution_id=d.id
                join import_batch b on b.id=d.batch_id join source s on s.id=b.source_id
                where d.course_code=upper(:code) and s.kind in ('external','official')
                group by d.period,d.instructor_label,s.label,s.url,d.convention,g.grade
                order by %s, d.instructor_label, g.grade
                """.formatted(NEWEST_FIRST))
                .param("code", code).query(rs -> {
                    while (rs.next()) {
                        Key key = new Key(rs.getString(1), rs.getString(2), rs.getString(3),
                                rs.getString(4), rs.getString(5));
                        groups.computeIfAbsent(key, k -> new TreeMap<>()).put(rs.getString(6), rs.getInt(7));
                    }
                    return groups;
                });
        return groups.entrySet().stream().map(entry -> {
            var key = entry.getKey();
            var counts = entry.getValue();
            return new History(key.period(), key.instructor(), key.source(), key.url(), key.convention(),
                    counts, counts.values().stream().mapToInt(Integer::intValue).sum());
        }).toList();
    }

    private List<Coverage> coverage(String code) {
        record Key(String period, String source, String url, String convention) {}
        Map<Key, Integer> shown = new LinkedHashMap<>();
        Map<Key, List<Exclusion>> excluded = new HashMap<>();
        // Exclusions follow the order in which the importer checks its reasons.
        db.sql("""
                select c.period,s.label,s.url,c.convention,c.status,c.sections,c.students
                from grade_coverage c join import_batch b on b.id=c.batch_id join source s on s.id=b.source_id
                where c.course_code=upper(:code) and s.kind in ('external','official')
                    and c.status <> 'small_group'
                order by %s, array_position(array['shown','no_grades','missing_instructor',
                    'ambiguous_instructor','blank_grade','zero_count','duplicate_grade','enrollment_mismatch'],
                    c.status)
                """.formatted(NEWEST_FIRST))
                .param("code", code).query(rs -> {
                    Key key = new Key(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4));
                    int sections = rs.getInt(6);
                    shown.merge(key, rs.getString(5).equals("shown") ? sections : 0, Integer::sum);
                    if (!rs.getString(5).equals("shown")) {
                        excluded.computeIfAbsent(key, k -> new ArrayList<>()).add(
                                new Exclusion(rs.getString(5), sections, rs.getObject(7, Integer.class)));
                    }
                });
        return shown.entrySet().stream().map(entry -> {
            var key = entry.getKey();
            return new Coverage(key.period(), key.source(), key.url(), key.convention(), entry.getValue(),
                    excluded.getOrDefault(key, List.of()));
        }).toList();
    }
}
