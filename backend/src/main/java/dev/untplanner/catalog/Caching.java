package dev.untplanner.catalog;

import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.filter.ShallowEtagHeaderFilter;

import java.time.Duration;

/**
 * Browsers and proxies may keep the term list and grade history, which are the same for everyone
 * and rarely change. Seats do change, so every other answer, and every error, keeps the no-store
 * that API responses start with.
 *
 * <p>The extension gets no answer to keep. Its data notice lists everything that stays in a
 * student's browser, and Chrome would add each course and instructor they looked up to its cache,
 * where removing the extension does not delete it.
 */
@Configuration(proxyBeanMethods = false)
class Caching {
    /**
     * An answer that may be kept for the given time. After that, its validator is checked again.
     * Browsers name an origin when the extension reads the API and none when the website does.
     */
    static <T> ResponseEntity<T> keep(Duration time, String origin, T body) {
        if (origin != null) return ResponseEntity.ok(body);
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(time).cachePublic()).body(body);
    }

    /**
     * Validators are taken from the body. They are weak because a proxy that compresses the body
     * changes a strong one, which would then never match.
     */
    @Bean
    FilterRegistrationBean<ShallowEtagHeaderFilter> validators() {
        var filter = new ShallowEtagHeaderFilter();
        filter.setWriteWeakETag(true);
        var registration = new FilterRegistrationBean<>(filter);
        registration.addUrlPatterns("/api/v1/terms", "/api/v1/grades", "/api/v1/grades/summary",
                "/api/v1/instructors");
        return registration;
    }
}
