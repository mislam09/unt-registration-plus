package dev.untplanner;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Duration;

/**
 * Per-client rate limit for every API request except the health check and the scheduling
 * endpoints, which have their own limits, so heavy browsing and scheduling never use up each
 * other's budget. Clients are identified as for scheduling: IPv6 addresses by /64, and behind
 * a private-network proxy by Tomcat's RemoteIpValve. The check runs before a request's
 * parameters are read, so rejected and unknown requests cost a token too.
 */
@Component
class CatalogLimits implements HandlerInterceptor, WebMvcConfigurer {
    private final ClientLimits clients;

    /** The burst leaves room for students behind one campus address. */
    CatalogLimits(@Value("${planner.catalog.client-burst:300}") int burst,
                  @Value("${planner.catalog.client-interval:50ms}") Duration interval,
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
        registry.addInterceptor(this).addPathPatterns("/api/v1/**")
                .excludePathPatterns("/api/v1/health", "/api/v1/schedules/**");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        long wait = clients.take(ClientLimits.key(request.getRemoteAddr()));
        if (wait > 0) throw ClientLimits.busy("Too many catalog requests from this address. Try again shortly.", wait);
        return true;
    }
}
