package dev.untplanner.catalog;

import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;

/** What students type for a subject or a title. The planner searches saved courses with the same file. */
final class SearchWords {
    /** Subjects by code: their names, and what students also call them. Titles write each word in other forms. */
    private record Words(Map<String, String> names, Map<String, String> nicknames, Map<String, List<String>> titles) {}

    private static final Words WORDS = read();

    private SearchWords() {}

    /** The codes of the subjects with a name in which a word starts like this one, in lower case. */
    static String[] subjects(String start) {
        return WORDS.names().entrySet().stream().filter(subject -> {
            String nicknames = WORDS.nicknames().getOrDefault(subject.getKey(), "");
            return Stream.of((subject.getValue() + " " + nicknames).toLowerCase(Locale.ROOT).split("\\W+"))
                    .anyMatch(word -> word.startsWith(start));
        }).map(Map.Entry::getKey).toArray(String[]::new);
    }

    /** A regular expression for a word that titles also write in other forms, or null. */
    static String title(String word) {
        var forms = WORDS.titles().get(word);
        return forms == null ? null : "\\m(" + word + "|" + String.join("|", forms) + ")\\M";
    }

    private static Words read() {
        try (var file = SearchWords.class.getResourceAsStream("/search-words.json")) {
            return JsonMapper.shared().readValue(file, Words.class);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
