package dev.untplanner.catalog;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.*;

import static dev.untplanner.catalog.Course.*;

@Repository
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class Catalog {
    /** A word without periods: the start of a subject's name, or a part of the title, code or instructor's name. */
    private static final String WORD = """
            (s.course_code in (
                    select course_code from offering where term_id=:term
                      and (split_part(course_code,' ',1) = any(:%1$ss)
                           or strpos(replace(lower(title),'.',''),:%1$s) > 0
                           or strpos(lower(replace(course_code,' ','')),:%1$s) > 0))
                 or s.class_number in (
                    select si.class_number from section_instructor si
                    join instructor i on i.id = si.instructor_id
                    where si.term_id=:term and strpos(replace(lower(i.name),'.',''),:%1$s) > 0))
            """;
    /** A word that titles also write in other forms, such as the number of a course in a sequence. */
    private static final String TITLE_WORD =
            "s.course_code in (select course_code from offering where term_id=:term and lower(title) ~ :%s)";
    private final JdbcClient db;

    Catalog(JdbcClient db) {
        this.db = db;
    }

    public record Page(List<Course> items, boolean hasMore) {}

    public Page search(Search filters) {
        var where = new StringBuilder("""
                select s.course_code, array_agg(s.class_number order by s.class_number) matched
                from section s
                where s.term_id = :term
                """);
        var params = new HashMap<String, Object>();
        params.put("term", filters.term());
        if (filters.q() != null) {
            where.append("""
                    and (s.course_code in (
                            select course_code from offering where term_id=:term
                              and (strpos(replace(course_code,' ',''),replace(upper(:q),' ','')) > 0
                                   or strpos(lower(title),lower(:q)) > 0))
                         or s.class_number = :q
                         or s.class_number in (
                            select si.class_number from section_instructor si
                            join instructor i on i.id = si.instructor_id
                            where si.term_id=:term and strpos(lower(i.name),lower(:q)) > 0)
                    """);
            params.put("q", filters.q());
            var each = new ArrayList<String>();
            for (String word : filters.words()) {
                String name = "w" + each.size(), title = SearchWords.title(word);
                each.add((title == null ? WORD : TITLE_WORD).formatted(name));
                params.put(name, title == null ? word : title);
                if (title == null) params.put(name + "s", SearchWords.subjects(word));
            }
            if (!each.isEmpty()) where.append(" or ").append(String.join(" and ", each));
            where.append(")");
        }
        if (filters.subject() != null) {
            where.append(" and s.course_code like upper(:subject) || ' %'");
            params.put("subject", filters.subject());
        }
        if (filters.credits() != null) {
            where.append("""
                     and s.course_code in (
                        select course_code from offering where term_id=:term
                          and :credits between credits and coalesce(credits_max, credits))
                    """);
            // Validation allows one decimal place, but zero can arrive with a scale PostgreSQL rejects.
            params.put("credits", filters.credits().setScale(1, RoundingMode.UNNECESSARY));
        }
        if (filters.instructor() != null) {
            where.append("""
                     and s.class_number in (
                        select distinct si.class_number from section_instructor si
                        join instructor i on i.id = si.instructor_id
                        where si.term_id=:term and strpos(lower(i.name),lower(:instructor)) > 0)
                    """);
            params.put("instructor", filters.instructor());
        }
        if (filters.status() != null) {
            where.append(" and s.status = :status");
            params.put("status", filters.status());
        }
        if (filters.mode() != null) {
            where.append(" and lower(s.mode) = lower(:mode)");
            params.put("mode", filters.mode());
        }
        // A day needs one meeting on that day; time and campus bounds hold for every meeting.
        boolean bounded = filters.from() != null || filters.to() != null || filters.campus() != null;
        if (filters.day() != null || bounded) {
            where.append("""
                     and exists (select 1 from meeting m
                       where (m.term_id,m.class_number) = (s.term_id,s.class_number)
                    """);
            if (filters.day() != null) {
                where.append(" and m.day = :day");
                params.put("day", filters.day());
            }
            where.append(")");
        }
        if (bounded) {
            var outside = new ArrayList<String>();
            if (filters.from() != null) {
                outside.add("m.start_min < :start");
                params.put("start", filters.from());
            }
            if (filters.to() != null) {
                outside.add("m.end_min > :end");
                params.put("end", filters.to());
            }
            if (filters.campus() != null) {
                outside.add("lower(m.campus) is distinct from lower(:campus)");
                params.put("campus", filters.campus());
            }
            where.append("""
                     and not exists (select 1 from meeting m
                       where (m.term_id,m.class_number) = (s.term_id,s.class_number)
                    """).append(" and (").append(String.join(" or ", outside)).append("))");
        }
        where.append(" group by s.course_code order by s.course_code limit :limit offset :offset");
        params.put("limit", filters.size() + 1);
        params.put("offset", Objects.requireNonNullElse(filters.offset(), 0));

        Map<String, List<String>> matches = new LinkedHashMap<>();
        db.sql(where.toString()).params(params).query(rs -> {
            while (rs.next()) {
                matches.put(rs.getString(1), Arrays.asList((String[]) rs.getArray(2).getArray()));
            }
            return matches;
        });
        var codes = matches.keySet().stream().limit(filters.size()).toList();
        return new Page(load(filters.term(), codes, matches), matches.size() > filters.size());
    }

    public List<Course> courses(String term, Collection<String> codes) {
        // Schedule requests reach this without parameter validation, and PostgreSQL rejects NUL in text.
        if (Search.hasControl(term) || codes.stream().anyMatch(Search::hasControl)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Control characters are not allowed");
        }
        var canonical = codes.stream().map(code -> code.strip().toUpperCase(Locale.ROOT)).toList();
        return load(term.strip(), canonical, Map.of());
    }

    private List<Course> load(String term, Collection<String> codes, Map<String, List<String>> matches) {
        if (codes.isEmpty()) return List.of();
        var args = Map.of("term", term, "codes", codes);
        Map<String, List<Instructor>> staff = new HashMap<>();
        db.sql("""
                select si.class_number, i.id, i.name from section_instructor si
                join section s using(term_id,class_number) join instructor i on i.id=si.instructor_id
                where s.term_id=:term and s.course_code in (:codes) order by i.name,i.id
                """).params(args).query(rs -> {
            while (rs.next()) {
                staff.computeIfAbsent(rs.getString(1), k -> new ArrayList<>())
                        .add(new Instructor(rs.getString(2), rs.getString(3)));
            }
            return staff;
        });

        Map<String, List<Meeting>> meetings = new HashMap<>();
        db.sql("""
                select class_number, day, start_min, end_min, campus, room, starts, ends
                from meeting join section using(term_id,class_number)
                where term_id=:term and course_code in (:codes) order by day,start_min,starts
                """).params(args).query(rs -> {
            while (rs.next()) {
                meetings.computeIfAbsent(rs.getString(1), k -> new ArrayList<>())
                        .add(new Meeting(rs.getInt(2), rs.getInt(3), rs.getInt(4),
                                rs.getString(5), rs.getString(6),
                                rs.getObject(7, LocalDate.class), rs.getObject(8, LocalDate.class)));
            }
            return meetings;
        });

        Map<String, List<Section>> sections = new HashMap<>();
        db.sql("""
                select * from section left join section_dates using(term_id,class_number)
                where term_id=:term and course_code in (:codes) order by section_number,class_number
                """).params(args).query(rs -> {
            while (rs.next()) {
                String id = rs.getString("class_number");
                sections.computeIfAbsent(rs.getString("course_code"), k -> new ArrayList<>())
                        .add(new Section(id, rs.getString("section_number"), rs.getString("component"),
                                rs.getString("mode"), rs.getString("status"), rs.getObject("seats", Integer.class),
                                rs.getObject("capacity", Integer.class), rs.getString("timing"),
                                rs.getObject("starts", LocalDate.class), rs.getObject("ends", LocalDate.class),
                                staff.getOrDefault(id, List.of()), meetings.getOrDefault(id, List.of())));
            }
            return sections;
        });

        Map<String, List<List<String>>> options = new HashMap<>();
        db.sql("""
                select course_code, array_agg(class_number order by class_number)
                from option_member where term_id=:term and course_code in (:codes)
                group by course_code,option_number order by course_code,option_number
                """).params(args).query(rs -> {
            while (rs.next()) {
                options.computeIfAbsent(rs.getString(1), k -> new ArrayList<>())
                        .add(Arrays.asList((String[]) rs.getArray(2).getArray()));
            }
            return options;
        });

        return db.sql("""
                select * from offering where term_id=:term and course_code in (:codes)
                order by course_code
                """).params(args).query((rs, n) -> {
            var code = rs.getString("course_code");
            return new Course(code, rs.getString("title"), rs.getBigDecimal("credits"),
                    rs.getBigDecimal("credits_max"), rs.getString("description"),
                    rs.getString("prerequisites"), rs.getString("corequisites"),
                    sections.getOrDefault(code, List.of()), options.getOrDefault(code, List.of()),
                    matches.getOrDefault(code, List.of()));
        }).list();
    }
}
