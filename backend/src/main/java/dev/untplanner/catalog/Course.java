package dev.untplanner.catalog;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** {@code credits} is the lowest credit count and {@code creditsMax} the highest, or null when fixed. */
public record Course(String code, String title, BigDecimal credits, BigDecimal creditsMax,
                     String description, String prerequisites, String corequisites, List<Section> sections,
                     List<List<String>> options, List<String> matches) {
    /** A course with fixed credits. */
    public Course(String code, String title, BigDecimal credits, String description, String prerequisites,
                  String corequisites, List<Section> sections, List<List<String>> options,
                  List<String> matches) {
        this(code, title, credits, null, description, prerequisites, corequisites, sections, options, matches);
    }

    public record Instructor(String id, String name) {}

    /** Inclusive {@code starts} and {@code ends} are both null when the meeting spans the whole term. */
    public record Meeting(int day, int start, int end, String campus, String room,
                          LocalDate starts, LocalDate ends) {
        public Meeting(int day, int start, int end, String campus, String room) {
            this(day, start, end, campus, room, null, null);
        }
    }

    /** Inclusive {@code starts} and {@code ends} are both null when the section runs the whole term. */
    public record Section(String classNumber, String number, String component, String mode,
                          String status, Integer seats, Integer capacity, String timing,
                          LocalDate starts, LocalDate ends,
                          List<Instructor> instructors, List<Meeting> meetings) {
        public Section(String classNumber, String number, String component, String mode, String status,
                       Integer seats, Integer capacity, String timing, List<Instructor> instructors,
                       List<Meeting> meetings) {
            this(classNumber, number, component, mode, status, seats, capacity, timing, null, null, instructors,
                    meetings);
        }
    }
}
