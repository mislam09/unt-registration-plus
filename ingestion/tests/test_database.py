import os

import psycopg
import pytest

from planner_etl.database import import_catalog
from planner_etl.demo import demo


@pytest.fixture
def db():
    with (
        psycopg.connect(
            host="127.0.0.1",
            port=os.getenv("DB_PORT", "5437"),
            dbname="planner_test",
            user="planner",
            password=os.getenv("POSTGRES_PASSWORD", "planner-local"),
        ) as connection,
        connection.transaction(force_rollback=True),
    ):
        yield connection


def test_repeat_and_replacement(db):
    data = demo()
    assert import_catalog(db, data)["imported"] == 35
    assert import_catalog(db, data)["duplicate"]
    data.courses.pop()
    assert import_catalog(db, data)["imported"] == 33
    assert db.execute("select count(*) from section where term_id='demo-2027'").fetchone() == (33,)


def test_failed_copy_preserves_snapshot(db):
    data = demo()
    import_catalog(db, data)
    data.courses[0].sections[0].seats = -1
    with pytest.raises(psycopg.errors.CheckViolation):
        import_catalog(db, data)
    assert db.execute("select seats from section where class_number='11001'").fetchone() == (12,)
    assert db.execute("select count(*) from import_batch where source_id='demo'").fetchone() == (1,)


def test_source_swap_is_rejected(db):
    data = demo()
    import_catalog(db, data)
    data.source = "other"
    with pytest.raises(ValueError, match="another source"):
        import_catalog(db, data)
