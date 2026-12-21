package dev.untplanner;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.regex.Pattern;

/**
 * What the API tells installed releases, which update later than it does: the oldest extension
 * release it still serves and an optional message shown to every student. It reads no data, so it
 * also answers while the database is down.
 */
@RestController
class MetaController {
    /** The version of the paths under /api/v1, which only ever gain optional fields. */
    private static final int API_VERSION = 1;
    /** A version as Chrome accepts it for extensions. Releases ignore an answer they cannot compare. */
    private static final Pattern VERSION = Pattern.compile("\\d+(\\.\\d+){0,3}");
    private final Meta meta;

    MetaController(@Value("${planner.min-extension-version}") String minExtensionVersion,
                   @Value("${planner.notice}") String notice) {
        if (!VERSION.matcher(minExtensionVersion).matches()) {
            throw new IllegalArgumentException(
                    "planner.min-extension-version must be one to four numbers separated by dots");
        }
        meta = new Meta(API_VERSION, minExtensionVersion,
                notice == null || notice.isBlank() ? null : notice.strip());
    }

    record Meta(int apiVersion, String minExtensionVersion, String notice) {}

    @GetMapping("/api/v1/meta")
    Meta meta() {
        return meta;
    }
}
