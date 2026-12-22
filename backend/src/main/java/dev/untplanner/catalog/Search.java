package dev.untplanner.catalog;

import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

public record Search(
        @NotBlank @Size(max = 64) @Pattern(regexp = TEXT) String term,
        @Size(max = 80) @Pattern(regexp = TEXT) String q,
        @Pattern(regexp = "[a-zA-Z]{2,8}") String subject,
        @Size(max = 80) @Pattern(regexp = TEXT) String instructor,
        @Size(max = 80) @Pattern(regexp = TEXT) String campus,
        @Size(max = 80) @Pattern(regexp = TEXT) String mode,
        @Pattern(regexp = "Open|Closed|Waitlist|Unknown") String status,
        @Min(1) @Max(7) Integer day,
        @Min(0) @Max(1439) Integer from,
        @Min(1) @Max(1440) Integer to,
        @DecimalMin("0") @DecimalMax("30") BigDecimal credits,
        @Min(0) @Max(100000) Integer offset,
        @Min(1) @Max(40) Integer limit
) {
    // PostgreSQL rejects NUL in text, so control characters are refused before any query.
    static final String TEXT = "\\P{Cc}*";

    public Search {
        term = text(term);
        q = text(q);
        subject = text(subject);
        instructor = text(instructor);
        campus = text(campus);
        mode = text(mode);
        status = text(status);
    }

    // strip() also removes tabs and line breaks, so values with control characters are kept to fail TEXT.
    private static String text(String value) {
        if (value == null || hasControl(value)) return value;
        return value.isBlank() ? null : value.strip();
    }

    static boolean hasControl(String value) {
        return value.chars().anyMatch(Character::isISOControl);
    }

    /** The first eight different words of {@code q} in lower case and without periods, so "U.S." is "us". */
    List<String> words() {
        return Arrays.stream(q.toLowerCase(Locale.ROOT).replace(".", "").split("[\\s\\p{Z}]+"))
                .filter(word -> !word.isEmpty()).distinct().limit(8).toList();
    }

    int size() {
        return limit == null ? 15 : limit;
    }

    @AssertTrue(message = "End time must be after start time")
    public boolean isTimeRangeValid() {
        return from == null || to == null || from < to;
    }

    @AssertTrue(message = "Credits have at most one decimal place")
    public boolean isCreditsPrecise() {
        return credits == null || credits.stripTrailingZeros().scale() <= 1;
    }
}
