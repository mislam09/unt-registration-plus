package dev.untplanner;

import jakarta.annotation.PreDestroy;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.cors.CorsUtils;
import org.springframework.web.servlet.HandlerMapping;

import java.io.IOException;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

/**
 * Logs one line a minute with how many requests each route answered, by status class, and how many
 * answers were slow. Routes are named by their pattern, such as {@code courses/{code}}, and other
 * requests by one of three fixed names, so the line never holds an address, a course code or
 * anything else a client sent. Requests that Tomcat refuses itself are not counted.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
class RequestCounts implements Filter {
    /** By default also the time limit of a schedule search, so one that runs into it counts as slow. */
    static final long SLOW_NANOS = TimeUnit.SECONDS.toNanos(1);
    private static final Logger log = LoggerFactory.getLogger(RequestCounts.class);
    private static final String API = "/api/v1/";
    private final LongSupplier clock;
    /** Per route, its answers by status class or "slow". */
    private Map<String,Map<String,Integer>> routes = new TreeMap<>();
    private int counted;

    @Autowired
    RequestCounts() {
        this(System::nanoTime);
    }

    RequestCounts(LongSupplier clock) {
        this.clock = clock;
    }

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        long started = clock.getAsLong();
        // Tomcat turns whatever escapes the chain into a 500.
        int status = 500;
        try {
            chain.doFilter(request, response);
            status = ((HttpServletResponse) response).getStatus();
        } finally {
            count(route((HttpServletRequest) request), status, clock.getAsLong() - started);
        }
    }

    private static String route(HttpServletRequest request) {
        if (CorsUtils.isPreFlightRequest(request)) return "preflights";
        if (request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE) instanceof String pattern
                && pattern.startsWith(API)) {
            return pattern.substring(API.length());
        }
        return request.getRequestURI().startsWith("/api/") ? "other API paths" : "pages";
    }

    private synchronized void count(String route, int status, long nanos) {
        var answers = routes.computeIfAbsent(route, name -> new TreeMap<>());
        answers.merge(status / 100 + "xx", 1, Integer::sum);
        if (nanos >= SLOW_NANOS) answers.merge("slow", 1, Integer::sum);
        counted++;
    }

    /** How many requests the next line will cover. */
    synchronized int counted() {
        return counted;
    }

    /** Also runs at shutdown, so that a restart loses no counts. A minute without requests has no line. */
    @Scheduled(initialDelay = 1, fixedRate = 1, timeUnit = TimeUnit.MINUTES)
    @PreDestroy
    void report() {
        Map<String,Map<String,Integer>> done;
        synchronized (this) {
            done = routes;
            routes = new TreeMap<>();
            counted = 0;
        }
        if (done.isEmpty()) return;
        var line = new StringBuilder();
        done.forEach((route, answers) -> {
            line.append(line.isEmpty() ? "" : ", ").append(route);
            answers.forEach((kind, count) -> line.append(' ').append(kind).append('=').append(count));
        });
        log.info("Requests in the last minute: {}", line);
    }
}
