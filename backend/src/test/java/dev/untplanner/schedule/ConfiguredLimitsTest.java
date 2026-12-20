package dev.untplanner.schedule;

import dev.untplanner.catalog.Catalog;
import dev.untplanner.catalog.Course;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.util.List;
import java.util.function.Supplier;

import static dev.untplanner.schedule.ClientLimitsTest.assertBusy;
import static dev.untplanner.schedule.SchedulerTest.*;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = ScheduleController.class, webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {"planner.schedule.client-burst=2", "planner.schedule.client-interval=1h",
                "planner.schedule.client-concurrency=1", "planner.schedule.tracked-clients=1"})
class ConfiguredLimitsTest {
    @MockitoBean Catalog catalog;
    @Autowired ScheduleController controller;

    @Test
    void propertiesReplaceTheDefaultLimits() {
        Supplier<List<Course>> one = () -> List.of(course("A",section("1",at(600))));
        Supplier<List<Course>> nested = () -> {
            assertBusy(() -> controller.schedule("a",one,1,defaults(),1),"this address");
            return one.get();
        };
        assertThat(controller.schedule("a",nested,1,defaults(),1).plans()).hasSize(1);
        assertThat(controller.schedule("a",one,1,defaults(),1).plans()).hasSize(1);
        assertBusy(() -> controller.schedule("a",one,1,defaults(),1),"this address",3600);
        assertThat(controller.schedule("b",one,1,defaults(),1).plans()).hasSize(1);
        assertThat(controller.schedule("a",one,1,defaults(),1).plans()).hasSize(1);
    }
}
