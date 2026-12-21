package dev.untplanner;

import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ResourceLoader;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.stream.Collectors;

/**
 * The website's HTML, which the image build copies from site/pages. Canonical links and share
 * previews need the public address, which PLANNER_SITE_URL gives. Without one, the lines that
 * contain {@code {{site}}} are left out.
 */
@Component
class SitePages {
    static final MediaType HTML = new MediaType(MediaType.TEXT_HTML, StandardCharsets.UTF_8);
    private final ResourceLoader resources;
    private final String folder, address;

    SitePages(ResourceLoader resources, @Value("${planner.site.root:classpath:/}") String root,
              @Value("${planner.site.url:}") String address) {
        if (!address.isEmpty() && !origin(address)) {
            throw new IllegalArgumentException(
                    "PLANNER_SITE_URL must be the website's HTTPS origin, such as https://planner.example");
        }
        this.resources = resources;
        this.folder = root + "site/";
        this.address = address;
        if (address.isEmpty() && read("index").isPresent()) {
            LoggerFactory.getLogger(SitePages.class).info("PLANNER_SITE_URL is not set, so the website's pages "
                    + "have no canonical links and no preview image for shared links.");
        }
    }

    private static boolean origin(String address) {
        try {
            var uri = URI.create(address);
            return uri.getHost() != null && address.equals("https://" + uri.getHost()
                    + (uri.getPort() < 0 ? "" : ":" + uri.getPort()));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /** The page, or nothing in a jar that was built without the website. */
    Optional<byte[]> read(String name) {
        var page = resources.getResource(folder + name + ".html");
        if (!page.exists()) return Optional.empty();
        try {
            String html = page.getContentAsString(StandardCharsets.UTF_8);
            html = address.isEmpty()
                    ? html.lines().filter(line -> !line.contains("{{site}}")).collect(Collectors.joining("\n", "", "\n"))
                    : html.replace("{{site}}", address);
            return Optional.of(html.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** The page for an error status, or nothing in a jar that was built without the website. */
    Optional<byte[]> error(HttpStatus status) {
        return read(status == HttpStatus.NOT_FOUND ? "404" : status.is4xxClientError() ? "4xx" : "5xx");
    }
}
