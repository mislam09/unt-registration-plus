package dev.untplanner.schedule;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.util.List;
import java.util.Set;

public record Preferences(
        @Min(0) @Max(180) int travelMinutes,
        @Min(0) @Max(1439) int earliest,
        @Min(1) @Max(1440) int latest,
        boolean openOnly, boolean minimizeGaps, boolean fewerDays,
        boolean fewerTransfers, boolean shorterDays,
        @NotNull @Size(max=40) Set<@NotBlank @Size(max=129) String> preferredInstructors,
        @NotNull @Size(max=48) Set<@Pattern(regexp="[0-9]{1,8}", message=CLASS_NUMBER) @NotNull String> pinned,
        @NotNull @Size(max=200) Set<@Pattern(regexp="[0-9]{1,8}", message=CLASS_NUMBER) @NotNull String> excluded,
        @NotNull @Size(max=30) List<@NotNull @Valid Block> blocked
) {
    static final String CLASS_NUMBER = "must be a class number of 1 to 8 digits";

    public record Block(@Min(1) @Max(7) int day, @Min(0) @Max(1439) int start,
                        @Min(1) @Max(1440) int end) {
        @AssertTrue(message = "start must be before end")
        public boolean isValidRange() {
            return start < end;
        }
    }

    @AssertTrue(message = "earliest must be before latest")
    public boolean isValidRange() {
        return earliest < latest;
    }
}
