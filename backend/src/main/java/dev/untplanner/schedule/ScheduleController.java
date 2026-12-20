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
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

@RestController
@RequestMapping("/api/v1/schedules")
class ScheduleController {
    private final Offerings offerings;
    /** Every search takes a slot, and one from a recently charged address first takes a shared one. */
    private final Semaphore slots, shared;
    private final ClientLimits clients;
    private final long slotWait, tokenTime;
    private final Scheduler.Limits limits;

    /**
     * The burst leaves room for students behind one campus address. Solver slots default to the
     * processor count, but at least two. One address may have fewer requests in flight than there
     * are slots, so that it cannot hold all of them: by default three, or one less than the slots
     * if that is fewer. Startup fails on settings that break this. A request costs one token from
     * its address's bucket, plus one for each whole {@code token-solver-time} its search ran.
     * For a minute after such a charge, the address's searches share all but one slot with other
     * charged addresses, so the last slot stays free for the rest. A request waits up to
     * {@code slot-wait} in all for its address's earlier requests and for a slot.
     */
    ScheduleController(Offerings offerings, @Value("${planner.schedule.client-burst:60}") int burst,
                       @Value("${planner.schedule.client-interval:250ms}") Duration interval,
                       @Value("${planner.schedule.client-concurrency:#{null}}") Integer concurrent,
                       @Value("${planner.schedule.tracked-clients:4096}") int tracked,
                       @Value("${planner.schedule.solver-slots:#{null}}") Integer solvers,
                       @Value("${planner.schedule.slot-wait:200ms}") Duration slotWait,
                       @Value("${planner.schedule.time-limit:1s}") Duration timeLimit,
                       @Value("${planner.schedule.token-solver-time:50ms}") Duration tokenTime) {
        int slotCount = solvers != null ? solvers : Math.max(2, Runtime.getRuntime().availableProcessors());
        int perClient = concurrent != null ? concurrent : Math.min(3, slotCount - 1);
        if (perClient < 1 || perClient >= slotCount) {
            throw new IllegalArgumentException("planner.schedule.client-concurrency (" + perClient
                    + ") must be at least 1 and below planner.schedule.solver-slots (" + slotCount + ")");
        }
        if (slotWait.isNegative()) throw new IllegalArgumentException("planner.schedule.slot-wait is negative");
        if (!timeLimit.isPositive()) throw new IllegalArgumentException("planner.schedule.time-limit is not positive");
        if (!tokenTime.isPositive()) {
            throw new IllegalArgumentException("planner.schedule.token-solver-time is not positive");
        }
        this.offerings = offerings;
        slots = new Semaphore(slotCount);
        shared = new Semaphore(slotCount - 1);
        clients = new ClientLimits(burst, nanos("client-interval", interval), perClient, tracked, System::nanoTime);
        this.slotWait = nanos("slot-wait", slotWait);
        limits = Scheduler.Limits.timed(nanos("time-limit", timeLimit));
        this.tokenTime = nanos("token-solver-time", tokenTime);
    }

    private static long nanos(String property, Duration value) {
        try {
            return value.toNanos();
        } catch (ArithmeticException e) {
            throw new IllegalArgumentException("planner.schedule." + property + " is too long");
        }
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
        long deadline = System.nanoTime() + slotWait;
        long wait = clients.acquire(client, slotWait);
        if (wait > 0) throw busy("Too many schedule requests from this address. Try again shortly.", wait);
        try {
            var held = acquireSlots(clients.charged(client), deadline);
            if (held == null) throw busy("Scheduling is busy. Try again.", 1);
            try {
                var term = load.get();
                if (term.courses().size() != count) {
                    throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Course not offered in term");
                }
                long started = System.nanoTime();
                try {
                    return Scheduler.solve(term.courses(), term.starts(), term.ends(), prefs, limit, limits);
                } finally {
                    clients.charge(client, (System.nanoTime() - started) / tokenTime);
                }
            } catch (IllegalArgumentException error) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, error.getMessage());
            } finally {
                held.forEach(Semaphore::release);
            }
        } finally {
            clients.release(client);
        }
    }

    /**
     * Takes a slot, first taking a shared one for a charged address, and returns what it took, or
     * returns null if they were not all free by the deadline.
     */
    private List<Semaphore> acquireSlots(boolean charged, long deadline) {
        var wanted = charged ? List.of(shared, slots) : List.of(slots);
        var held = new ArrayList<Semaphore>(wanted.size());
        try {
            for (var semaphore : wanted) {
                if (!semaphore.tryAcquire(deadline - System.nanoTime(), TimeUnit.NANOSECONDS)) break;
                held.add(semaphore);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (held.size() == wanted.size()) return held;
        held.forEach(Semaphore::release);
        return null;
    }

    private static ErrorResponseException busy(String detail, long seconds) {
        var error = new ErrorResponseException(HttpStatus.TOO_MANY_REQUESTS);
        error.setDetail(detail);
        error.getHeaders().set(HttpHeaders.RETRY_AFTER, String.valueOf(seconds));
        return error;
    }
}
