package dev.untplanner.schedule;

import dev.untplanner.catalog.Catalog;
import dev.untplanner.catalog.Course;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.HashSet;
import java.util.List;
import java.util.concurrent.Semaphore;
import java.util.function.Supplier;

@RestController
@RequestMapping("/api/v1/schedules")
class ScheduleController {
    private final Catalog catalog;
    private final Semaphore slots = new Semaphore(4);

    ScheduleController(Catalog catalog) {
        this.catalog = catalog;
    }

    record Request(@NotBlank @Size(max=64) String term,
                   @NotNull @Size(min=1, max=10) List<@NotBlank @Size(max=32) String> courses,
                   @NotNull @Valid Preferences preferences, @Min(1) @Max(20) int limit) {}

    @PostMapping("/generate")
    Scheduler.Result generate(@RequestBody @Valid Request request) {
        if (new HashSet<>(request.courses()).size() != request.courses().size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Duplicate courses");
        }
        return schedule(() -> catalog.courses(request.term(), request.courses()),
                request.courses().size(), request.preferences(), request.limit());
    }

    @PostMapping("/preview")
    Scheduler.Result preview(@RequestBody @Valid Preview preview) {
        return schedule(preview::courses, preview.groups().size(), preview.preferences(), preview.limit());
    }

    private Scheduler.Result schedule(Supplier<List<Course>> load, int count, Preferences prefs, int limit) {
        if (!slots.tryAcquire()) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Scheduling is busy. Try again.");
        }
        try {
            var courses = load.get();
            if (courses.size() != count) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Course not offered in term");
            }
            return Scheduler.solve(courses, prefs, limit);
        } catch (IllegalArgumentException error) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, error.getMessage());
        } finally {
            slots.release();
        }
    }
}
