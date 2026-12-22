package dev.untplanner;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/**
 * Per-client rate limit for every routed API request except the health check and the two
 * scheduling endpoints, which have their own limits, so heavy browsing and scheduling never use
 * up each other's budget. Clients are identified as for scheduling: IPv6 addresses by /64, and
 * behind a private-network proxy by Tomcat's RemoteIpValve. The check runs before a request's
 * parameters are read, so rejected and unknown requests cost a token too. CORS preflights are
 * answered before it and cost none.
 */
@Component
class CatalogLimits implements HandlerInterceptor, WebMvcConfigurer {
    private static final byte[] REFUSED = """
            {"title":"Too Many Requests","status":429,"detail":"Too many requests at once. Try \
            again shortly."}""".getBytes(StandardCharsets.UTF_8);
    private final ClientLimits clients;

    /**
     * Hundreds of students can share one campus address, and each page they open on myUNT sends one or
     * two requests.
     */
    CatalogLimits(@Value("${planner.catalog.client-burst:300}") int burst,
                  @Value("${planner.catalog.client-interval:25ms}") Duration interval,
                  @Value("${planner.catalog.tracked-clients:4096}") int tracked) {
        if (burst < 1) throw new IllegalArgumentException("planner.catalog.client-burst must be at least 1");
        if (!interval.isPositive()) {
            throw new IllegalArgumentException("planner.catalog.client-interval is not positive");
        }
        if (tracked < 1) throw new IllegalArgumentException("planner.catalog.tracked-clients must be at least 1");
        long nanos;
        try {
            nanos = interval.toNanos();
            Math.multiplyExact(burst, nanos);
        } catch (ArithmeticException e) {
            throw new IllegalArgumentException(
                    "planner.catalog.client-burst times planner.catalog.client-interval is too long");
        }
        clients = new ClientLimits(burst, nanos, tracked, System::nanoTime);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/v1/**").excludePathPatterns(
                "/api/v1/health", "/api/v1/schedules/generate", "/api/v1/schedules/preview");
    }

    /**
     * Writes the refusal itself rather than throwing it, so that a refusal costs little and reads the
     * same whatever would have handled the request.
     */
    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws IOException {
        long wait = clients.take(ClientLimits.key(request.getRemoteAddr()));
        if (wait == 0) return true;
        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setHeader(HttpHeaders.RETRY_AFTER, String.valueOf(wait));
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setContentLength(REFUSED.length);
        response.getOutputStream().write(REFUSED);
        return false;
    }
}
