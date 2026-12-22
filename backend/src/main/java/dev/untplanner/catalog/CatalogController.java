package dev.untplanner.catalog;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.beans.propertyeditors.CustomCollectionEditor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Array;
import java.sql.SQLException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
class CatalogController {
    /** Grades change with a release, a few times a year, and terms with every import. */
    private static final Duration GRADES = Duration.ofHours(1), TERMS = Duration.ofMinutes(5);
    private final Catalog catalog;
    private final GradeHistory grades;
    private final JdbcClient db;

    CatalogController(Catalog catalog, GradeHistory grades, JdbcClient db) {
        this.catalog = catalog;
        this.grades = grades;
        this.db = db;
    }

    /** The courses of a term's example schedule and the classes pinned in them. */
    record Example(List<String> codes, List<String> pinned) {}

    /** {@code scope} says what the catalog covers. It and {@code example} are null when the import gave none. */
    record Term(String id, String label, LocalDate starts, LocalDate ends,
                String source, String kind, LocalDate collected, String scope, Example example) {}

    @GetMapping("/terms")
    ResponseEntity<List<Term>> terms(@RequestHeader(name=HttpHeaders.ORIGIN, required=false) String origin) {
        // An extension plans only the courses saved from myUNT. Version 1.0.0 would list these terms beside them.
        if (origin != null) return ResponseEntity.ok(List.of());
        return Caching.keep(TERMS, origin, db.sql("""
                select t.id,t.label,t.starts,t.ends,s.label,s.kind,b.collected_on,t.scope,t.example_codes,t.example_pinned
                from term t join import_batch b on b.id=t.batch_id join source s on s.id=b.source_id
                where s.kind <> 'benchmark' order by t.starts desc,t.id
                """).query((rs, n) -> new Term(rs.getString(1), rs.getString(2), rs.getObject(3, LocalDate.class),
                rs.getObject(4, LocalDate.class), rs.getString(5), rs.getString(6), rs.getObject(7, LocalDate.class),
                rs.getString(8), example(rs.getArray(9), rs.getArray(10)))).list());
    }

    private static Example example(Array codes, Array pinned) throws SQLException {
        return codes == null ? null
                : new Example(List.of((String[]) codes.getArray()), List.of((String[]) pinned.getArray()));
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

    @GetMapping("/grades")
    ResponseEntity<GradeHistory.Grades> grades(
            @RequestParam @NotBlank @Size(max=32) @Pattern(regexp=Search.TEXT) String code,
            @RequestHeader(name=HttpHeaders.ORIGIN, required=false) String origin) {
        return Caching.keep(GRADES, origin, grades.of(code.strip()));
    }

    // Objects rather than lists, so that both answers can gain fields.
    record Summaries(List<GradeHistory.Summary> courses) {}
    record Instructors(List<GradeHistory.Instructor> instructors) {}

    @GetMapping("/grades/summary")
    ResponseEntity<Summaries> summaries(
            @RequestParam @Size(min=1,max=50)
            List<@NotBlank @Size(max=32) @Pattern(regexp=Search.TEXT) String> code,
            @RequestHeader(name=HttpHeaders.ORIGIN, required=false) String origin) {
        return Caching.keep(GRADES, origin, new Summaries(grades.summaries(code)));
    }

    @GetMapping("/instructors")
    ResponseEntity<Instructors> instructors(
            @RequestParam @Size(min=1,max=20)
            List<@NotBlank @Size(max=120) @Pattern(regexp=Search.TEXT) String> name,
            @RequestHeader(name=HttpHeaders.ORIGIN, required=false) String origin) {
        return Caching.keep(GRADES, origin, new Instructors(grades.ofInstructors(name)));
    }

    /** Keeps a name such as "Quentin D Marlowe, PhD" whole. Spring splits a list's only value at its commas. */
    @InitBinder({"code", "name"})
    void wholeValues(WebDataBinder binder) {
        binder.registerCustomEditor(List.class, new CustomCollectionEditor(List.class));
    }
}
