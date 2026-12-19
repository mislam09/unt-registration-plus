package dev.untplanner.schedule;

import dev.untplanner.catalog.Course;
import dev.untplanner.catalog.Course.Meeting;
import dev.untplanner.catalog.Course.Section;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;

class SchedulerComparisonTest {
    private static final int SCENARIOS = 120;

    private List<Course> scenario(int seed) {
        var random = new Random(4250L + seed);
        int width = 3 + seed % 3;
        int count = 3 + (seed / 3) % 4;
        var courses = new ArrayList<Course>();
        for (int c = 1; c <= count; c++) {
            var sections = new Section[width];
            for (int s = 0; s < width; s++) {
                int start = 450 + 30 * random.nextInt(20);
                String campus = random.nextBoolean() ? "Main" : "Park";
                int day = 1 + random.nextInt(3);
                int length = random.nextBoolean() ? 50 : 80;
                sections[s] = section(String.valueOf(c * 100 + s),
                        new Meeting(day, start, start + length, campus, null),
                        new Meeting(day + 2, start, start + length, campus, null));
            }
            courses.add(course("TEST " + c,sections));
        }
        return courses;
    }

    @Test
    void rankedResultsAgreeWithEnumeration() throws IOException {
        String path = System.getProperty("planner.report");
        var lines = new ArrayList<String>();
        lines.add("seed,courses,options,baseline_nodes,optimized_nodes,pruned,ranked_plans,baseline_ns,optimized_ns");
        var prefs = defaults();
        for (int seed = 0; seed < SCENARIOS; seed++) {
            var courses = scenario(seed);
            var full = Scheduler.baseline(courses,prefs,5);
            var top = Scheduler.solve(courses,prefs,5);
            assertThat(full.truncated() || top.truncated()).as("seed %s",seed).isFalse();
            assertThat(top.plans()).as("seed %s",seed).isEqualTo(full.plans());
            if (path != null) {
                long[] times = measure(courses,prefs);
                lines.add(String.join(",", String.valueOf(seed), String.valueOf(courses.size()),
                        String.valueOf(courses.getFirst().options().size()), String.valueOf(full.explored()),
                        String.valueOf(top.explored()), String.valueOf(top.pruned()), String.valueOf(top.plans().size()),
                        String.valueOf(times[0]), String.valueOf(times[1])));
            }
        }
        if (path != null) Files.write(Path.of(path),lines);
    }

    private long[] measure(List<Course> courses, Preferences prefs) {
        long[][] nanos = new long[2][7];
        for (int i = -2; i < 7; i++) {
            for (int j = 0; j < 2; j++) {
                int index = (i + j) & 1;
                long start = System.nanoTime();
                var result = index == 0 ? Scheduler.baseline(courses,prefs,5)
                        : Scheduler.solve(courses,prefs,5);
                long elapsed = System.nanoTime() - start;
                assertThat(result.truncated()).isFalse();
                if (i >= 0) nanos[index][i] = elapsed;
            }
        }
        Arrays.sort(nanos[0]);
        Arrays.sort(nanos[1]);
        return new long[]{nanos[0][3],nanos[1][3]};
    }
}
