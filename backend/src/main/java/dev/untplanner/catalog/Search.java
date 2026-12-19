package dev.untplanner.catalog;

import jakarta.validation.constraints.*;
import java.math.BigDecimal;

public record Search(
        @NotBlank @Size(max = 64) String term,
        @Size(max = 80) String q,
        @Pattern(regexp = "[a-zA-Z]{2,8}") String subject,
        @Size(max = 80) String instructor,
        @Size(max = 80) String campus,
        @Size(max = 80) String mode,
        @Pattern(regexp = "Open|Closed|Waitlist|Unknown") String status,
        @Min(1) @Max(7) Integer day,
        @Min(0) @Max(1439) Integer from,
        @Min(1) @Max(1440) Integer to,
        @DecimalMin("0") @DecimalMax("30") BigDecimal credits,
        @Min(0) @Max(100000) Integer offset,
        @Min(1) @Max(40) Integer limit
) {
    int size() {
        return limit == null ? 15 : limit;
    }

    @AssertTrue(message = "End time must be after start time")
    public boolean isTimeRangeValid() {
        return from == null || to == null || from < to;
    }
}
