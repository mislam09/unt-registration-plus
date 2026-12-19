from datetime import timedelta

import psycopg
import pytest

from planner_etl.database import connect, import_catalog
from planner_etl.demo import demo


@pytest.fixture
def db():
    try:
        connection = connect(dbname="planner_test")
    except psycopg.OperationalError as error:
        reason = str(error).strip().splitlines()[0]
        pytest.skip(f"planner_test unavailable ({reason}); run scripts/test-db.sh and mvnw verify")
    with connection, connection.transaction(force_rollback=True):
        if connection.execute("SELECT to_regclass('public.distribution')").fetchone() == (None,):
            pytest.skip("planner_test has no schema; run ./mvnw verify in backend first")
        yield connection


def count(db, query, *params):
    return db.execute(query, params).fetchone()[0]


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


def test_older_snapshot_is_rejected(db):
    data = demo()
    import_catalog(db, data)
    data.collected -= timedelta(days=1)
    data.courses[0].sections[0].seats = 3
    with pytest.raises(ValueError, match="newer snapshot"):
        import_catalog(db, data)
    assert db.execute("select seats from section where class_number='11001'").fetchone() == (12,)


def test_earlier_snapshot_can_be_restored(db):
    first = demo()
    second = demo()
    second.courses[0].sections[0].seats = 3
    import_catalog(db, first)
    import_catalog(db, second)
    restored = import_catalog(db, first)
    assert restored["imported"] == 35 and not restored["duplicate"]
    assert restored["changes"] == {"added": 0, "removed": 0, "changed": 1}
    assert db.execute("select seats from section where class_number='11001'").fetchone() == (12,)
    assert count(db, "select count(*) from import_batch where source_id='demo'") == 2


def test_rows_and_changes(db):
    data = demo()
    first = import_catalog(db, data)
    assert first["changes"] == {"added": 35, "removed": 0, "changed": 0}
    assert (first["meetings"], first["instructors"]) == (60, 9)
    assert count(db, "select count(*) from meeting where term_id='demo-2027'") == 60
    assert count(db, "select count(*) from section_instructor where term_id='demo-2027'") == 35
    assert count(db, "select count(*) from option_member where term_id='demo-2027'") == 40
    assert db.execute(
        """select m.day, m.start_min, m.end_min, m.room, i.id, i.name from meeting m
        join section_instructor s using (term_id, class_number)
        join instructor i on i.id=s.instructor_id
        where m.term_id='demo-2027' and m.class_number='11001' order by m.day"""
    ).fetchall() == [
        (2, 570, 650, "E264", "demo:ar", "Avery Reed"),
        (4, 570, 650, "E264", "demo:ar", "Avery Reed"),
    ]
    data.courses[0].sections[0].seats = 3
    data.courses[0].sections[1].meetings[0].room = "B156"
    for i in (i for c in data.courses for s in c.sections for i in s.instructors if i.id == "ar"):
        i.name = "Avery Reed-Lee"
    data.courses.pop()
    second = import_catalog(db, data)
    assert second["changes"] == {"added": 0, "removed": 2, "changed": 2}
    assert db.execute("select name from instructor where id='demo:ar'").fetchone() == (
        "Avery Reed-Lee",
    )


def test_source_metadata_is_kept(db):
    data = demo()
    import_catalog(db, data)
    data.label = "Renamed catalog"
    data.collected += timedelta(days=1)
    with pytest.raises(ValueError, match="source demo .* different label"):
        import_catalog(db, data)
