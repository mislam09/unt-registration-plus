package dev.untplanner;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.util.DigestUtils;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.util.List;

/**
 * Serves the files that the website's pages and the planner load. This runs before Spring Boot's
 * own configurer, which then adds no second handler for the same paths.
 */
@Configuration
@Order(-1)
class SiteFiles implements WebMvcConfigurer {
    private final String folder;

    SiteFiles(@Value("${planner.site.root:classpath:/}") String root) {
        folder = root + "static/";
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        // The web build puts a hash of the content in each of these names.
        registry.addResourceHandler("/assets/**").addResourceLocations(folder + "assets/")
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable());
        // Fonts and pictures may be a day old after a release.
        for (var kind : List.of("fonts", "images")) {
            registry.addResourceHandler("/" + kind + "/**").addResourceLocations(folder + kind + "/")
                    .setCacheControl(CacheControl.maxAge(Duration.ofDays(1)).cachePublic())
                    .setUseLastModified(false).setEtagGenerator(SiteFiles::tag);
        }
        // A release can roll back to older files, so browsers compare content rather than dates.
        registry.addResourceHandler("/**").addResourceLocations(folder)
                .setCacheControl(CacheControl.noCache()).setUseLastModified(false).setEtagGenerator(SiteFiles::tag);
    }

    private static String tag(Resource file) {
        try (var content = file.getInputStream()) {
            return DigestUtils.md5DigestAsHex(content);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
