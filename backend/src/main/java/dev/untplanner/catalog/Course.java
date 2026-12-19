package dev.untplanner.catalog;

import java.math.BigDecimal;
import java.util.List;

public record Course(String code, String title, BigDecimal credits, String description,
                     String prerequisites, String corequisites, List<Section> sections,
                     List<List<String>> options, List<String> matches) {
    public record Instructor(String id, String name) {}

    public record Meeting(int day, int start, int end, String campus, String room) {}

    public record Section(String classNumber, String number, String component, String mode,
                          String status, Integer seats, Integer capacity, String timing,
                          List<Instructor> instructors, List<Meeting> meetings) {}
}
