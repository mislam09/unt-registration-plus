package dev.untplanner.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

class SearchWordsTest {
    @Test
    void everySubjectOfACatalogHasAName() throws IOException {
        var subjects = new TreeSet<String>();
        try (var files = Files.newDirectoryStream(Path.of("../ingestion/catalogs"), "*.json")) {
            for (var file : files) {
                for (var course : JsonMapper.shared().readTree(file).get("courses")) {
                    subjects.add(course.get("code").asString().split(" ")[0]);
                }
            }
        }
        assertThat(subjects).hasSizeGreaterThan(50);
        // Every name starts like the empty word.
        assertThat(SearchWords.subjects("")).containsAll(subjects);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"english|ENGL", "math|MATH UGMT", "mathematics|MATH UGMT", "psych|PSYC",
            "psychology|PSYC", "econ|ECON", "bio|BIOC BIOL", "biology|BIOL", "chem|CHEM", "comp|BCIS CSCE",
            "compsci|CSCE", "polisci|PSCI", "government|PSCI", "history|HIST MUMH", "theater|THEA", "theatre|THEA",
            "kines|KINE", "account|ACCT", "us|", "ology|", "engl.*|", "stats|"})
    void aWordFindsTheSubjectsWithANameThatHasAWordLikeIt(String word, String codes) {
        assertThat(SearchWords.subjects(word)).containsExactlyInAnyOrder(codes == null ? new String[0] : codes.split(" "));
    }
}
