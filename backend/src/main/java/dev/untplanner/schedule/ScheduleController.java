package dev.untplanner.schedule;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import java.util.function.Supplier;

@RestController
@RequestMapping("/api/v1/schedules")
class ScheduleController {
    private final Offerings offerings;
    private final Semaphore slots = new Semaphore(4);
    private final ClientLimits clients;

    /**
     * The burst leaves room for students behind one campus address, and the default number in
     * flight stays below the solver slots so that one address cannot hold all of them.
     */
    ScheduleController(Offerings offerings, @Value("${planner.schedule.client-burst:60}") int burst,
                       @Value("${planner.schedule.client-interval:250ms}") Duration interval,
                       @Value("${planner.schedule.client-concurrency:3}") int concurrent,
                       @Value("${planner.schedule.tracked-clients:4096}") int tracked) {
        this.offerings = offerings;
        clients = new ClientLimits(burst, interval.toNanos(), concurrent, tracked, System::nanoTime);
    }

    record Request(@NotBlank @Size(max=64) String term,
                   @NotNull @Size(min=1, max=10) List<@NotBlank @Size(max=32) String> courses,
                   @NotNull @Valid Preferences preferences, @Min(1) @Max(20) int limit) {}

    @PostMapping("/generate")
    Scheduler.Result generate(@RequestBody @Valid Request request, HttpServletRequest http) {
        if (request.courses().stream().map(code -> code.strip().toUpperCase(Locale.ROOT)).distinct().count()
                != request.courses().size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Duplicate courses");
        }
        return schedule(http.getRemoteAddr(), () -> offerings.load(request.term(), request.courses()),
                request.courses().size(), request.preferences(), request.limit());
    }

    @PostMapping("/preview")
    Scheduler.Result preview(@RequestBody @Valid Preview preview, HttpServletRequest http) {
        return schedule(http.getRemoteAddr(), () -> new Offerings.Term(preview.courses(), null, null),
                preview.groups().size(), preview.preferences(), preview.limit());
    }

    /** Behind a private-network proxy, Tomcat's RemoteIpValve takes the address from X-Forwarded-For. */
    Scheduler.Result schedule(String address, Supplier<Offerings.Term> load, int count, Preferences prefs,
                              int limit) {
        String client = ClientLimits.key(address);
        long wait = clients.acquire(client);
        if (wait > 0) throw busy("Too many schedule requests from this address. Try again shortly.", wait);
        try {
            if (!slots.tryAcquire()) throw busy("Scheduling is busy. Try again.", 1);
            try {
                var term = load.get();
                if (term.courses().size() != count) {
                    throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Course not offered in term");
                }
                return Scheduler.solve(term.courses(), term.starts(), term.ends(), prefs, limit);
            } catch (IllegalArgumentException error) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, error.getMessage());
            } finally {
                slots.release();
            }
        } finally {
            clients.release(client);
        }
    }

    private static ErrorResponseException busy(String detail, long seconds) {
        var error = new ErrorResponseException(HttpStatus.TOO_MANY_REQUESTS);
        error.setDetail(detail);
        error.getHeaders().set(HttpHeaders.RETRY_AFTER, String.valueOf(seconds));
        return error;
    }
}
