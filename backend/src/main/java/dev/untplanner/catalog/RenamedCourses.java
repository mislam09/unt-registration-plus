package dev.untplanner.catalog;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Courses that UNT lists under a new code, with the same number and title. Their older grades are
 * recorded under the code of that time.
 */
final class RenamedCourses {
    private static final Map<String,String> NEW_CODES = read();
    private static final Map<String,String> OLD_CODES = NEW_CODES.entrySet().stream()
            .collect(Collectors.toUnmodifiableMap(Map.Entry::getValue, Map.Entry::getKey));

    private RenamedCourses() {}

    /** The new codes by the old ones. */
    static Map<String,String> newCodes() {
        return NEW_CODES;
    }

    /** The code that this course had before, or null. */
    static String oldCode(String code) {
        return OLD_CODES.get(code);
    }

    private static Map<String,String> read() {
        try (var file = RenamedCourses.class.getResourceAsStream("/renamed-courses.json")) {
            return Map.copyOf(JsonMapper.shared().readValue(file, new TypeReference<Map<String,String>>() {}));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
