package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class DatabaseTest {
    @Autowired MockMvc http;
    @Autowired JdbcTemplate db;

    @Test
    void readyWhenDatabaseResponds() throws Exception {
        http.perform(get("/api/v1/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("up"));
    }

    @Test
    void rejectsCrossCoursePairing() {
        db.update("insert into source values ('test','Test','synthetic',null)");
        long batch = db.queryForObject("""
                insert into import_batch(source_id,checksum,collected_on,record_count)
                values ('test',repeat('a',64),current_date,1) returning id""", Long.class);
        db.update("insert into term values ('T','Test',current_date,current_date,?)", batch);
        db.update("insert into course values ('ZZ 1','ZZ','1'),('ZZ 2','ZZ','2')");
        db.update("insert into offering values ('T','ZZ 1','First',3),('T','ZZ 2','Second',3)");
        db.update("insert into section values ('T','ZZ 1','1','001','Lab','Web','Open',1,1,'async')");
        assertThatThrownBy(() -> db.update("insert into option_member values ('T','ZZ 2',1,'1')"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
