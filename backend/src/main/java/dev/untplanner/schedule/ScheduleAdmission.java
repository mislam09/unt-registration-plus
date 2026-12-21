package dev.untplanner.schedule;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Refuses scheduling requests that would be refused at once before their bodies are read, parsed
 * and validated, so that refusals cost little. Only requests that carry a search are screened, and
 * the controller still admits each of them itself.
 */
@Component
class ScheduleAdmission implements WebMvcConfigurer, HandlerInterceptor {
    private final ScheduleController schedules;

    ScheduleAdmission(ScheduleController schedules) {
        this.schedules = schedules;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/v1/schedules/generate", "/api/v1/schedules/preview");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("POST".equals(request.getMethod())) schedules.screen(request.getRemoteAddr());
        return true;
    }
}
