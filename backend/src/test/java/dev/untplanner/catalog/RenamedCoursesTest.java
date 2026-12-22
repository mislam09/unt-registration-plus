package dev.untplanner.catalog;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.TreeMap;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

class RenamedCoursesTest {
    /** The list of catalog courses adds up the students of both codes, so it has to know the same ones. */
    @Test
    void theListOfCatalogCoursesKnowsTheSameCodes() throws IOException {
        String sql = Files.readString(Path.of("../scripts/collect-catalog-courses.sql"));
        String values = sql.substring(sql.indexOf("with renamed"), sql.indexOf("select "));
        var codes = new TreeMap<String,String>();
        Pattern.compile("\\('([^']+)',\\s*'([^']+)'\\)").matcher(values).results()
                .forEach(pair -> codes.put(pair.group(1), pair.group(2)));
        assertThat(codes).isNotEmpty().isEqualTo(new TreeMap<>(RenamedCourses.newCodes()));
    }

    /** A course is answered with the grades of one older code, which nothing looks up again. */
    @Test
    void noNewCodeIsAnOldOneOrHasTwoOldOnes() {
        var codes = RenamedCourses.newCodes();
        assertThat(codes.values()).doesNotHaveDuplicates().doesNotContainAnyElementsOf(codes.keySet());
        codes.forEach((old, code) -> assertThat(RenamedCourses.oldCode(code)).isEqualTo(old));
    }
}
