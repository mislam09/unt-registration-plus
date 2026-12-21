package dev.untplanner;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.http.HttpHeaders;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.filter.CorsFilter;

import java.io.IOException;
import java.time.Duration;
import java.util.List;

/**
 * Lets extension pages and workers read the API without a host permission, so that installing the
 * extension names only myUNT and the API's address can change without asking anyone again. The API
 * holds no accounts and grants no credentials, so any extension may read it.
 *
 * <p>Requests from other origins get no grant and are otherwise answered as usual. They must not be
 * refused: browsers send an Origin with the website's own POST requests, and behind a proxy that
 * changes the scheme or host that origin looks foreign here.
 */
@Configuration(proxyBeanMethods = false)
class ExtensionAccess {
    private static final String SCHEME = "chrome-extension://";
    /** Early, so that a preflight costs no more than its answer. */
    static final int ORDER = Ordered.HIGHEST_PRECEDENCE + 1;

    @Bean
    FilterRegistrationBean<CorsFilter> extensionRequests() {
        var grant = new CorsConfiguration();
        grant.setAllowedOriginPatterns(List.of(SCHEME + "*"));
        grant.setAllowedMethods(List.of("GET", "POST"));
        grant.setAllowedHeaders(List.of(HttpHeaders.CONTENT_TYPE));
        grant.setExposedHeaders(List.of(HttpHeaders.RETRY_AFTER));
        // The longest that Chrome remembers a preflight's answer.
        grant.setMaxAge(Duration.ofHours(2));
        var registration = new FilterRegistrationBean<CorsFilter>(new CorsFilter(request -> {
            String origin = request.getHeader(HttpHeaders.ORIGIN);
            return origin != null && origin.startsWith(SCHEME) ? grant : null;
        }) {
            /** Every answer varies, so that no cache gives the extension one stored without its grant. */
            @Override
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                            FilterChain chain) throws ServletException, IOException {
                response.addHeader(HttpHeaders.VARY, HttpHeaders.ORIGIN);
                super.doFilterInternal(request, response, chain);
            }
        });
        registration.addUrlPatterns("/api/*");
        registration.setOrder(ORDER);
        return registration;
    }
}
