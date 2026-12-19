import hashlib
from datetime import timedelta

import psycopg
import pytest

from planner_etl import grades
from planner_etl.database import connect, import_catalog
from planner_etl.demo import demo
from planner_etl.grades import Release, import_release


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


CODE = "ZZGRADE 1010"


def grade_file(*sections):
    lines = ["Term,Session,Subject,Catalog,Section,Name,Tot Enrl,Grade,Actual Count"]
    for number, name, counts in sections:
        total = sum(counts.values())
        lines += [
            f'2017 Fall,1,ZZGRADE,1010,{number},"{name}",{total},{g},{n}' for g, n in counts.items()
        ]
    return "\n".join(lines).encode("mac_roman")


SECTIONS = (
    ("001", "Reed, Avery", {"A": 6, "B": 4}),
    ("002", "Chen, Mina", {"A": 2, "C": 3, "W": 1}),
)


def stored_grades(db):
    return db.execute(
        """select d.section_number, d.instructor_label, g.grade, g.count from distribution d
        join grade_count g on g.distribution_id=d.id where d.course_code=%s order by 1, 3""",
        (CODE,),
    ).fetchall()


def release_for(data):
    return Release(
        "synthetic.csv",
        hashlib.sha256(data).hexdigest(),
        "Actual Count",
        {"2017 Fall": "2017 Fall"},
    )


def test_grade_import_maps_counts_and_skips_replays(db):
    data = grade_file(*SECTIONS)
    release = release_for(data)
    first = import_release(db, release, data)
    assert (first["imported"], first["replaced"]) == (2, 0)
    assert first["periods"]["2017 Fall"] == {"sections": 2, "outcomes": 16}
    assert db.execute("select subject, number from course where code=%s", (CODE,)).fetchone() == (
        "ZZGRADE",
        "1010",
    )
    expected = [
        ("001", "Avery Reed", "A", 6),
        ("001", "Avery Reed", "B", 4),
        ("002", "Mina Chen", "A", 2),
        ("002", "Mina Chen", "C", 3),
        ("002", "Mina Chen", "W", 1),
    ]
    assert stored_grades(db) == expected
    assert import_release(db, release, data)["imported"] == 0
    assert stored_grades(db) == expected


def test_rule_change_replaces_earlier_distributions(db, monkeypatch):
    data = grade_file(*SECTIONS)
    release = release_for(data)
    import_release(db, release, data)
    monkeypatch.setattr(grades, "RULES", "test")
    again = import_release(db, release, data)
    assert (again["imported"], again["replaced"]) == (2, 2)
    assert count(db, "select count(*) from distribution where course_code=%s", CODE) == 2
    assert len(stored_grades(db)) == 5


def test_failed_release_rolls_back_the_run(db):
    data = grade_file(*SECTIONS)
    tiny = grade_file(("003", "Lee, Jordan", {"A": 2}))
    with pytest.raises(ValueError, match="no validated"), db.transaction():
        import_release(db, release_for(data), data)
        import_release(db, release_for(tiny), tiny)
    assert stored_grades(db) == []
    assert count(db, "select count(*) from course where code=%s", CODE) == 0
