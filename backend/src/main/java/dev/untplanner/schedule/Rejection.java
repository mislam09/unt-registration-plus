package dev.untplanner.schedule;

import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * The first rule that keeps an option out of every schedule, in the order the rules are checked.
 * {@code remedy} is what the student can change about it, or null. The planner's own words for its
 * settings are in frontend/src/PreferencesDialog.tsx.
 */
enum Rejection {
    PINNED("your pinned sections", "unpin a section", false),
    EXCLUDED("your excluded sections", "stop excluding a section", false),
    UNCONFIRMED("class times that are not announced yet", null, false),
    CLOSED("sections that are not open", "turn off “Only use open sections”", true),
    BLOCKED("your busy times", "change your busy times", true),
    OVERLAP("linked sections that overlap", null, false),
    TRAVEL("the travel time between campuses", "shorten the travel time", true);

    private final String cause, remedy;
    private final boolean preference;

    Rejection(String cause, String remedy, boolean preference) {
        this.cause = cause;
        this.remedy = remedy;
        this.preference = preference;
    }

    /** Ends a sentence with the causes, and adds one with what to change where that can help. */
    static String explain(Set<Rejection> rejections) {
        var ordered = rejections.stream().sorted().toList();
        String causes = join(ordered.stream().map(r -> r.cause).toList(), " and ") + ".";
        String remedies = join(ordered.stream().map(r -> r.remedy).filter(Objects::nonNull).toList(), " or ");
        if (remedies.isEmpty()) return causes;
        return causes + " " + Character.toUpperCase(remedies.charAt(0)) + remedies.substring(1)
                + (ordered.stream().anyMatch(r -> r.preference) ? " in Preferences." : ".");
    }

    private static String join(List<String> parts, String last) {
        if (parts.size() < 2) return String.join("", parts);
        return String.join(", ", parts.subList(0, parts.size() - 1)) + last + parts.getLast();
    }
}
