package dev.untplanner.schedule;

import dev.untplanner.ClientLimits;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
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
        if (solvers != null && solvers < 2) {
            throw new IllegalArgumentException("planner.schedule.solver-slots (" + solvers + ") must be at least 2");
        }
        int slotCount = solvers != null ? solvers : Math.max(2, Runtime.getRuntime().availableProcessors());
        int perClient = concurrent != null ? concurrent : Math.min(3, slotCount - 1);
        if (perClient < 1 || perClient >= slotCount) {
            throw new IllegalArgumentException("planner.schedule.client-concurrency (" + perClient
                    + ") must be at least 1 and below planner.schedule.solver-slots (" + slotCount + ")");
        }
        if (burst < 1) throw new IllegalArgumentException("planner.schedule.client-burst must be at least 1");
        if (tracked < 1) throw new IllegalArgumentException("planner.schedule.tracked-clients must be at least 1");
        if (interval.isNegative()) throw new IllegalArgumentException("planner.schedule.client-interval is negative");
        if (slotWait.isNegative()) throw new IllegalArgumentException("planner.schedule.slot-wait is negative");
        if (!timeLimit.isPositive()) throw new IllegalArgumentException("planner.schedule.time-limit is not positive");
        if (!tokenTime.isPositive()) {
            throw new IllegalArgumentException("planner.schedule.token-solver-time is not positive");
        }
        long intervalNanos = nanos("client-interval", interval);
        try {
            Math.multiplyExact(burst, intervalNanos);
        } catch (ArithmeticException e) {
            throw new IllegalArgumentException("planner.schedule.client-burst times planner.schedule.client-interval"
                    + " is too long");
        }
        this.offerings = offerings;
        slots = new Semaphore(slotCount);
        shared = new Semaphore(slotCount - 1);
        clients = new ClientLimits(burst, intervalNanos, perClient, tracked, System::nanoTime);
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

    /** {@code optional} is null when the request leaves it out. */
    record Request(@NotBlank @Size(max=64) String term,
                   @NotNull @Size(min=1, max=10) List<@NotBlank @Size(max=32) String> courses,
                   @Size(max=10) List<@NotBlank @Size(max=32)
                           @Pattern(regexp="\\P{Cc}*", message="must not contain control characters") String> optional,
                   @NotNull @Valid Preferences preferences, @Min(1) @Max(20) int limit) {}

    /** Course codes as the catalog compares them. */
    static String canonical(String code) {
        return code.strip().toUpperCase(Locale.ROOT);
    }

    @PostMapping("/generate")
    Scheduler.Result generate(@RequestBody @Valid Request request, HttpServletRequest http) {
        var courses = request.courses().stream().map(ScheduleController::canonical).toList();
        if (Set.copyOf(courses).size() != courses.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Duplicate courses");
        }
        var optional = request.optional() == null ? List.<String>of()
                : request.optional().stream().map(ScheduleController::canonical).toList();
        if (Set.copyOf(optional).size() != optional.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Duplicate optional courses");
        }
        if (!courses.containsAll(optional)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Optional courses must also be listed in courses");
        }
        return schedule(http.getRemoteAddr(), () -> offerings.load(request.term(), request.courses()),
                request.courses().size(), Set.copyOf(optional), request.preferences(), request.limit());
    }

    @PostMapping("/preview")
    Scheduler.Result preview(@RequestBody @Valid Preview preview, HttpServletRequest http) {
        return schedule(http.getRemoteAddr(), () -> new Offerings.Term(preview.courses(), null, null),
                preview.groups().size(), preview.optional(), preview.preferences(), preview.limit());
    }

    /** Schedules with every course required. */
    Scheduler.Result schedule(String address, Supplier<Offerings.Term> load, int count, Preferences prefs,
                              int limit) {
        return schedule(address, load, count, Set.of(), prefs, limit);
    }

    /**
     * Plans may leave out the loaded courses whose canonical codes are {@code optional}. Behind a
     * private-network proxy, Tomcat's RemoteIpValve takes the address from X-Forwarded-For.
     */
    Scheduler.Result schedule(String address, Supplier<Offerings.Term> load, int count, Set<String> optional,
                              Preferences prefs, int limit) {
        String client = ClientLimits.key(address);
        long deadline = System.nanoTime() + slotWait;
        long wait = clients.acquire(client, slotWait);
        if (wait > 0) throw ClientLimits.busy("Too many schedule requests from this address. Try again shortly.", wait);
        try {
            var held = acquireSlots(clients.charged(client), deadline);
            if (held == null) throw ClientLimits.busy("Scheduling is busy. Try again.", 1);
            try {
                var term = load.get();
                if (term.courses().size() != count) {
                    throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Course not offered in term");
                }
                var codes = new HashSet<String>();
                for (var course : term.courses()) {
                    if (optional.contains(canonical(course.code()))) codes.add(course.code());
                }
                long started = System.nanoTime();
                try {
                    return Scheduler.solve(term.courses(), codes, term.starts(), term.ends(), prefs, limit, limits);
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
}
