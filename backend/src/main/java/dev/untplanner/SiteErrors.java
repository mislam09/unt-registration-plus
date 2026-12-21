package dev.untplanner;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.webmvc.autoconfigure.error.ErrorViewResolver;
import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.ErrorResponse;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.view.json.JacksonJsonView;

import java.util.Map;

/**
 * Gives browsers a short page when an address outside the API cannot be opened. The API keeps its
 * JSON errors, also for a browser. Spring asks for an exception's answer first, and Tomcat's error
 * page asks for whatever Spring did not handle.
 */
@Component
class SiteErrors implements HandlerExceptionResolver, ErrorViewResolver, HandlerInterceptor, WebMvcConfigurer,
        Ordered {
    private final SitePages pages;

    SiteErrors(SitePages pages) {
        this.pages = pages;
    }

    @Override
    public int getOrder() {
        return HIGHEST_PRECEDENCE;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/error");
    }

    /**
     * Tomcat opens /error itself to answer a failed request. A client that asks for that address
     * would get a 500 without any fault, so for clients the address does not exist.
     */
    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (request.getDispatcherType() == DispatcherType.REQUEST) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return true;
    }

    @Override
    public ModelAndView resolveException(HttpServletRequest request, HttpServletResponse response, Object handler,
                                         Exception ex) {
        if (BrowserHeaders.api(request.getServletPath()) || !(ex instanceof ErrorResponse error)) return null;
        var page = page(HttpStatus.valueOf(error.getStatusCode().value()));
        if (page != null) error.getHeaders().forEach((name, values) -> values.forEach(v -> response.addHeader(name, v)));
        return page;
    }

    @Override
    public ModelAndView resolveErrorView(HttpServletRequest request, HttpStatus status, Map<String,Object> model) {
        if (!BrowserHeaders.api((String) request.getAttribute(RequestDispatcher.ERROR_REQUEST_URI))) return page(status);
        var json = new JacksonJsonView();
        json.setDisableCaching(false);
        return new ModelAndView(json, model);
    }

    /** The page for a status, or null in a jar that was built without the website. */
    private ModelAndView page(HttpStatus status) {
        return pages.error(status).map(html -> new ModelAndView((model, request, response) -> {
            response.setStatus(status.value());
            response.setContentType(SitePages.HTML.toString());
            response.setHeader("Cache-Control", "no-cache");
            response.getOutputStream().write(html);
        })).orElse(null);
    }
}
