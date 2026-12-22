package dev.untplanner.catalog;

import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Grade records by course and by instructor. The reads behind one answer share a repeatable-read
 * snapshot, so a response never pairs the records of one grade import with the coverage of another.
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
     * The table holds no status for sections under five students, so nothing the API returns
     * depends on them, and a semester with no other section has no entry.
     */
    public record Coverage(String period, String source, String url, String convention, int shown,
                           List<Exclusion> excluded) {}

    /**
     * A course's grade records and coverage, read from one snapshot. formerCode is the code that the
     * course had when some of the records were made, and is left out for every other course.
     */
    public record Grades(List<History> records, List<Coverage> coverage,
                         @JsonInclude(JsonInclude.Include.NON_NULL) String formerCode) {}

    /**
     * An instructor's grades in one course, added up over the sections they taught alone. latest is
     * the newest period with such a section, and semesters is how many periods have one. title is
     * null when no term with real classes lists the course.
     */
    public record Taught(String code, String title, String latest, int semesters, Map<String,Integer> counts,
                         int sample, String source, String url, String convention) {}

    /** The courses recorded under one name, newest first. */
    public record Instructor(String name, List<Taught> courses) {}

    /** An instructor's grades in the course of a summary, added up over the sections they taught alone. */
    public record TaughtBy(String name, String latest, int semesters, Map<String,Integer> counts, int sample) {}

    /**
     * A course's grades in the newest release that has it. The counts cover every section with grades,
     * instructorCount everyone who taught one alone, and instructors a few of those.
     */
    public record Summary(String code, String latest, int semesters, Map<String,Integer> counts, int sample,
                          String source, String url, String convention, int instructorCount,
                          List<TaughtBy> instructors) {}

    private static final String NEWEST_FIRST = """
            left(period,4) desc,
            case split_part(period,' ',2)
                when 'Fall' then 3 when 'Summer' then 2 when 'Spring' then 1 else 0 end desc,
            period, s.label, s.url, convention""";

    /** One grade file and its way of counting. Counts of two releases are never added together. */
    private record Release(String source, String url, String convention) {}

    /** Grades added up over sections that are read newest first. */
    private record Tally(String latest, Set<String> periods, Map<String,Integer> counts) {
        Tally(String latest) {
            this(latest, new LinkedHashSet<>(), new TreeMap<>());
        }

        void add(String period, String grade, int count) {
            periods.add(period);
            counts.merge(grade, count, Integer::sum);
        }

        int sample() {
            return counts.values().stream().mapToInt(Integer::intValue).sum();
        }
    }

    /** An instructor's grades by course code, newest first, from the newest release that names them. */
    private record Recorded(Release release, Map<String,Tally> courses) {}

    /**
     * What was added up since the grades last changed. One request can ask for many courses or names,
     * and adding up takes far longer than reading one course's records, so each is added up once. Those
     * without grades are not kept, so that the maps never outgrow the data.
     */
    private record Known(long newestSection, Map<String,Summary> courses, Map<String,Recorded> instructors) {
        Known(long newestSection) {
            this(newestSection, new ConcurrentHashMap<>(), new ConcurrentHashMap<>());
        }
    }

    private volatile Known known = new Known(0);

    /** An import that changes grades always adds sections, and their ids only rise. */
    private Known known() {
        long newest = db.sql("select coalesce(max(id),0) from distribution").query(Long.class).single();
        var current = known;
        if (current.newestSection() != newest) known = current = new Known(newest);
        return current;
    }

    /** The grades of a course that has a new code include those under the old one. */
    public Grades of(String code) {
        String asked = code.toUpperCase(Locale.ROOT), old = RenamedCourses.oldCode(asked);
        if (old == null) return new Grades(records(List.of(asked)), coverage(List.of(asked)), null);
        var both = List.of(asked, old);
        return new Grades(records(both), coverage(both), records(List.of(old)).isEmpty() ? null : old);
    }

    private List<History> records(List<String> codes) {
        record Key(String period, String instructor, String source, String url, String convention) {}
        Map<Key, Map<String,Integer>> groups = new LinkedHashMap<>();
        db.sql("""
                select d.period,d.instructor_label,s.label,s.url,d.convention,g.grade,sum(g.count) as total
                from distribution d join grade_count g on g.distribution_id=d.id
                join import_batch b on b.id=d.batch_id join source s on s.id=b.source_id
                where d.course_code in (:codes) and s.kind in ('external','official')
                group by d.period,d.instructor_label,s.label,s.url,d.convention,g.grade
                order by %s, d.instructor_label, g.grade
                """.formatted(NEWEST_FIRST))
                .param("codes", codes).query(rs -> {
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

    private List<Coverage> coverage(List<String> codes) {
        record Key(String period, String source, String url, String convention) {}
        Map<Key, Integer> shown = new LinkedHashMap<>();
        Map<Key, List<Exclusion>> excluded = new HashMap<>();
        // Exclusions follow the order in which the importer checks its reasons.
        db.sql("""
                select c.period,s.label,s.url,c.convention,c.status,sum(c.sections),sum(c.students)::int
                from grade_coverage c join import_batch b on b.id=c.batch_id join source s on s.id=b.source_id
                where c.course_code in (:codes) and s.kind in ('external','official')
                group by c.period,s.label,s.url,c.convention,c.status
                order by %s, array_position(array['shown','no_grades','missing_instructor',
                    'ambiguous_instructor','blank_grade','zero_count','duplicate_grade','enrollment_mismatch'],
                    c.status)
                """.formatted(NEWEST_FIRST))
                .param("codes", codes).query(rs -> {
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

    /**
     * One entry for each name, in the order given. Letter case and repeated spaces make no
     * difference, and the importer stores labels without repeated spaces. Releases count grades in
     * different ways, so an entry covers only the newest one that has the name.
     */
    public List<Instructor> ofInstructors(List<String> names) {
        var known = known().instructors();
        Map<String,String> missing = new LinkedHashMap<>();
        for (var name : names) if (!known.containsKey(key(name))) missing.putIfAbsent(key(name), tidy(name));
        if (!missing.isEmpty()) known.putAll(recorded(missing));
        var nothing = new Recorded(null, Map.of());
        var taught = names.stream().map(name -> known.getOrDefault(key(name), nothing)).toList();
        var titles = titles(taught.stream().flatMap(one -> one.courses().keySet().stream()).distinct().toList());
        List<Instructor> instructors = new ArrayList<>();
        for (int i = 0; i < names.size(); i++) {
            var release = taught.get(i).release();
            List<Taught> courses = new ArrayList<>();
            taught.get(i).courses().forEach((code, course) -> courses.add(new Taught(code, titles.get(code),
                    course.latest(), course.periods().size(), course.counts(), course.sample(),
                    release.source(), release.url(), release.convention())));
            instructors.add(new Instructor(names.get(i), courses));
        }
        return instructors;
    }

    private static String tidy(String name) {
        return name.replaceAll("(?U)\\s+", " ").strip();
    }

    private static String key(String name) {
        return tidy(name).toLowerCase(Locale.ROOT);
    }

    /** The grades of these names, by the same keys and without those that have none. Codes are the new ones. */
    private Map<String,Recorded> recorded(Map<String,String> names) {
        var keys = List.copyOf(names.keySet());
        Map<String,Recorded> found = new HashMap<>();
        db.sql("""
                select asked.position,coalesce(renamed.code,d.course_code) as code,d.period,s.label,s.url,
                    d.convention,g.grade,sum(g.count) as total
                from unnest(:names) with ordinality as asked(name,position)
                join distribution d on lower(d.instructor_label)=lower(asked.name)
                left join unnest(:old,:new) as renamed(old,code) on renamed.old=d.course_code
                join grade_count g on g.distribution_id=d.id
                join import_batch b on b.id=d.batch_id join source s on s.id=b.source_id
                where s.kind in ('external','official')
                group by asked.position,coalesce(renamed.code,d.course_code),d.period,s.label,s.url,
                    d.convention,g.grade
                order by %s, code
                """.formatted(NEWEST_FIRST))
                .params(renamed(RenamedCourses.newCodes()))
                .param("names", names.values().toArray(String[]::new)).query(rs -> {
                    var release = new Release(rs.getString(4), rs.getString(5), rs.getString(6));
                    var one = found.computeIfAbsent(keys.get(rs.getInt(1) - 1),
                            key -> new Recorded(release, new LinkedHashMap<>()));
                    if (!release.equals(one.release())) return;
                    String period = rs.getString(3);
                    one.courses().computeIfAbsent(rs.getString(2), code -> new Tally(period))
                            .add(period, rs.getString(7), rs.getInt(8));
                });
        return found;
    }

    /** The parameters of a join with these new codes by the old ones. */
    private static Map<String,String[]> renamed(Map<String,String> newCodes) {
        return Map.of("old", newCodes.keySet().toArray(String[]::new),
                "new", newCodes.values().toArray(String[]::new));
    }

    /** What the latest term with each course calls it, leaving out terms of made-up classes. */
    private Map<String,String> titles(List<String> codes) {
        Map<String,String> titles = new HashMap<>();
        if (codes.isEmpty()) return titles;
        db.sql("""
                select o.course_code,o.title from offering o join term t on t.id=o.term_id
                join import_batch b on b.id=t.batch_id join source s on s.id=b.source_id
                where o.course_code in (:codes) and s.kind in ('external','official')
                order by t.starts desc,t.id
                """).param("codes", codes).query(rs -> {
                    titles.putIfAbsent(rs.getString(1), rs.getString(2));
                });
        return titles;
    }

    /** One entry for each course with grades, in the order first asked for. */
    public List<Summary> summaries(List<String> codes) {
        var known = known().courses();
        var asked = codes.stream().map(code -> code.strip().toUpperCase(Locale.ROOT)).distinct().toList();
        var missing = asked.stream().filter(code -> !known.containsKey(code)).toList();
        // Grades under an old code count for it and for the new one, so the two are added up apart.
        var byAge = missing.stream().collect(Collectors.partitioningBy(RenamedCourses.newCodes()::containsKey));
        for (var some : byAge.values()) {
            if (!some.isEmpty()) for (var course : addedUp(some)) known.put(course.code(), course);
        }
        return asked.stream().map(known::get).filter(Objects::nonNull).toList();
    }

    /**
     * The database marks the sections of a course's newest release and leaves the adding up to this
     * method, because grouping by so many texts would take it longer than reading the sections.
     */
    private List<Summary> addedUp(List<String> codes) {
        record Course(Release release, Tally all, Map<String,Tally> instructors) {}
        Map<String,Course> courses = new HashMap<>();
        var newCodes = new HashMap<>(RenamedCourses.newCodes());
        newCodes.values().retainAll(codes);
        db.sql("""
                with section as (
                    select d.id,coalesce(renamed.code,d.course_code) as code,d.period,d.instructor_label,
                        s.label,s.url,d.convention,
                        dense_rank() over newest as semester,
                        (s.label,s.url,d.convention) is not distinct from
                            first_value((s.label,s.url,d.convention)) over newest as in_newest_release
                    from distribution d
                    left join unnest(:old,:new) as renamed(old,code) on renamed.old=d.course_code
                    join import_batch b on b.id=d.batch_id join source s on s.id=b.source_id
                    where d.course_code in (:codes) and s.kind in ('external','official')
                    window newest as (partition by coalesce(renamed.code,d.course_code) order by %s))
                select code,period,label,url,convention,instructor_label,grade,count
                from section join grade_count g on g.distribution_id=section.id
                where in_newest_release order by semester
                """.formatted(NEWEST_FIRST))
                // The fifty largest courses have 31,000 rows, too many to hold for every request at once.
                .withFetchSize(5000)
                .param("codes", Stream.concat(codes.stream(), newCodes.keySet().stream()).toList())
                .params(renamed(newCodes)).query(rs -> {
                    String period = rs.getString(2), instructor = rs.getString(6), grade = rs.getString(7);
                    int count = rs.getInt(8);
                    var release = new Release(rs.getString(3), rs.getString(4), rs.getString(5));
                    var course = courses.computeIfAbsent(rs.getString(1), code -> new Course(release,
                            new Tally(period), new TreeMap<>(String.CASE_INSENSITIVE_ORDER)));
                    course.all().add(period, grade, count);
                    // The importer joins the names of a team this way. Its grades belong to none of them.
                    if (instructor.contains("; ")) return;
                    course.instructors().computeIfAbsent(instructor, name -> new Tally(period))
                            .add(period, grade, count);
                });
        return codes.stream().filter(courses::containsKey).map(code -> {
            var course = courses.get(code);
            var all = course.all();
            var release = course.release();
            return new Summary(code, all.latest(), all.periods().size(), all.counts(), all.sample(),
                    release.source(), release.url(), release.convention(), course.instructors().size(),
                    latelyTeaching(course.instructors(), List.copyOf(all.periods())));
        }).toList();
    }

    /** Who taught in the latest semester first, then who graded most students, then by name. */
    private static List<TaughtBy> latelyTeaching(Map<String,Tally> instructors, List<String> newestFirst) {
        return instructors.entrySet().stream()
                .map(entry -> {
                    var tally = entry.getValue();
                    return new TaughtBy(entry.getKey(), tally.latest(), tally.periods().size(), tally.counts(),
                            tally.sample());
                })
                .sorted(Comparator.comparingInt((TaughtBy one) -> newestFirst.indexOf(one.latest()))
                        .thenComparing(TaughtBy::sample, Comparator.reverseOrder()))
                .toList();
    }
}
