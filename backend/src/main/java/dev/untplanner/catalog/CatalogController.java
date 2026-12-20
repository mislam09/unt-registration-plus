package dev.untplanner.catalog;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
class CatalogController {
    private final Catalog catalog;
    private final JdbcClient db;

    CatalogController(Catalog catalog, JdbcClient db) {
        this.catalog = catalog;
        this.db = db;
    }

    record Term(String id, String label, LocalDate starts, LocalDate ends,
                String source, String kind, LocalDate collected) {}

    @GetMapping("/terms")
    List<Term> terms() {
        return db.sql("""
                select t.id,t.label,t.starts,t.ends,s.label as source,s.kind,b.collected_on as collected
                from term t join import_batch b on b.id=t.batch_id join source s on s.id=b.source_id
                where s.kind <> 'benchmark' order by t.starts desc,t.id
                """).query(Term.class).list();
    }

    @GetMapping("/courses")
    Catalog.Page search(@Valid @ModelAttribute Search search) {
        return catalog.search(search);
    }

    @GetMapping("/courses/{code}")
    Course detail(@RequestParam @NotBlank @Size(max=64) @Pattern(regexp=Search.TEXT) String term,
                  @PathVariable @Size(max=32) @Pattern(regexp=Search.TEXT) String code) {
        return catalog.courses(term, List.of(code)).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Course not offered"));
    }

    @GetMapping("/courses/batch")
    List<Course> batch(@RequestParam @NotBlank @Size(max=64) @Pattern(regexp=Search.TEXT) String term,
                       @RequestParam @Size(min=1,max=16)
                       List<@Size(max=32) @Pattern(regexp=Search.TEXT) String> codes) {
        return catalog.courses(term, codes);
    }

    record History(String period, String instructor, String source, String url,
                   String convention, Map<String,Integer> counts, int sample) {}

    @GetMapping("/grades")
    List<History> grades(@RequestParam @NotBlank @Size(max=32) @Pattern(regexp=Search.TEXT) String code) {
        record Key(String period, String instructor, String source, String url, String convention) {}
        Map<Key, Map<String,Integer>> groups = new LinkedHashMap<>();
        db.sql("""
                select d.period,d.instructor_label,s.label,s.url,d.convention,g.grade,sum(g.count) as total
                from distribution d join grade_count g on g.distribution_id=d.id
                join import_batch b on b.id=d.batch_id join source s on s.id=b.source_id
                where d.course_code=upper(:code) and s.kind in ('external','official')
                group by d.period,d.instructor_label,s.label,s.url,d.convention,g.grade
                order by left(d.period,4) desc,
                    case split_part(d.period,' ',2)
                        when 'Fall' then 3 when 'Summer' then 2 when 'Spring' then 1 else 0 end desc,
                    d.period, s.label, s.url, d.convention, d.instructor_label, g.grade
                """)
                .param("code", code.strip()).query(rs -> {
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
}
