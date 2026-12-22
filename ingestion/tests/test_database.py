import hashlib
import json
import logging
import os
from contextlib import nullcontext
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal

import psycopg
import pytest

import planner_etl.__main__
from planner_etl import grades
from planner_etl.catalog import Catalog
from planner_etl.database import connect, import_catalog
from planner_etl.demo import EARLIER_TERM, FIRST_HALF, SECOND_HALF, demo, import_demo
from planner_etl.grades import Release, import_release, import_releases


@pytest.fixture
def db():
    name = os.getenv("PLANNER_TEST_DB", "planner_test")
    setup = (
        "run scripts/test-db.sh, then ./mvnw verify in backend"
        if name == "planner_test"
        else "create and migrate it as the Importer section of docs/development.md describes"
    )
    try:
        connection = connect(dbname=name)
    except psycopg.OperationalError as error:
        reason = str(error).strip().splitlines()[0]
        pytest.skip(f"{name} unavailable ({reason}); {setup}")
    with connection, connection.transaction(force_rollback=True):
        if connection.execute("SELECT to_regclass('public.distribution')").fetchone() == (None,):
            pytest.skip(f"{name} has no schema; {setup}")
        yield connection


def count(db, query, *params):
    return db.execute(query, params).fetchone()[0]


def test_repeat_and_replacement(db):
    data = demo()
    assert import_catalog(db, data)["imported"] == 37
    assert import_catalog(db, data)["duplicate"]
    data.courses.pop()
    assert import_catalog(db, data)["imported"] == 35
    assert db.execute("select count(*) from section where term_id='demo'").fetchone() == (35,)


def earlier_demo():
    """The demo as an earlier importer wrote it, under the name and dates of a real semester."""
    data = demo().model_dump()
    data.update(term=EARLIER_TERM, term_label="Spring 2027")
    moved = date(2027, 1, 11) - data["starts"]
    meetings = (m for c in data["courses"] for s in c["sections"] for m in s["meetings"])
    for dated in (data, *meetings):
        if dated.get("starts"):
            dated.update(starts=dated["starts"] + moved, ends=dated["ends"] + moved)
    return Catalog.model_validate(data)


def stored_terms(db):
    """The sections of every term from the demo's source."""
    return dict(
        db.execute(
            """select t.id, count(s.class_number) from term t join import_batch b on b.id=t.batch_id
            left join section s on s.term_id=t.id where b.source_id='demo' group by t.id"""
        ).fetchall()
    )


def test_demo_import_replaces_the_term_an_earlier_importer_wrote(db, caplog):
    caplog.set_level(logging.INFO)
    import_catalog(db, earlier_demo())
    assert stored_terms(db) == {"demo-2027": 37}
    first = import_demo(db)
    assert (first["imported"], first["removed_terms"]) == (37, ["demo-2027"])
    assert caplog.messages[-1] == "Term demo-2027: removed"
    assert stored_terms(db) == {"demo": 37}
    for table in ("offering", "section", "meeting", "section_instructor", "option_member"):
        assert count(db, f"select count(*) from {table} where term_id='demo-2027'") == 0
    again = import_demo(db)
    assert (again["duplicate"], again["removed_terms"]) == (True, [])
    # An earlier importer can still run while a rollback is deployed.
    import_catalog(db, earlier_demo())
    again = import_demo(db)
    assert (again["duplicate"], again["removed_terms"]) == (True, ["demo-2027"])
    assert stored_terms(db) == {"demo": 37}


def test_demo_import_keeps_a_term_of_another_source_with_the_earlier_id(db):
    other = earlier_demo()
    other.source = "other"
    import_catalog(db, other)
    assert import_demo(db)["removed_terms"] == []
    assert count(db, "select count(*) from section where term_id='demo-2027'") == 37


def test_failed_demo_import_keeps_the_earlier_term(db, caplog):
    caplog.set_level(logging.INFO)
    import_catalog(db, earlier_demo())
    newer = demo()
    newer.collected += timedelta(days=1)
    import_catalog(db, newer)
    caplog.clear()
    with pytest.raises(ValueError, match="newer snapshot"):
        import_demo(db)
    assert stored_terms(db) == {"demo-2027": 37, "demo": 37}
    assert caplog.messages == []


@pytest.fixture
def command(db, monkeypatch, capsys):
    """Run a command of the importer on this connection and return its report."""

    def run(*arguments):
        monkeypatch.setattr(planner_etl.__main__, "connect", lambda: nullcontext(db))
        monkeypatch.setattr("sys.argv", ["planner_etl", *arguments])
        planner_etl.__main__.main()
        return json.loads(capsys.readouterr().out)

    return run


def test_demo_command_reports_the_terms_it_removed(db, command):
    import_catalog(db, earlier_demo())
    report = command("demo")
    assert (report["term"], report["imported"]) == ("demo", 37)
    assert report["removed_terms"] == ["demo-2027"]
    assert stored_terms(db) == {"demo": 37}


TERM_TABLES = (
    "term",
    "offering",
    "section",
    "section_dates",
    "meeting",
    "section_instructor",
    "option_member",
)


def test_remove_command_deletes_a_term_with_its_snapshot(db, command):
    import_demo(db)
    import_catalog(db, earlier_demo())
    report = command("remove", "demo")
    assert (report["term"], report["sections"]) == ("demo", 37)
    assert stored_terms(db) == {"demo-2027": 37}
    for table in TERM_TABLES:
        column = "id" if table == "term" else "term_id"
        assert count(db, f"select count(*) from {table} where {column}='demo'") == 0
    assert import_demo(db)["imported"] == 37


def test_remove_command_names_the_terms_there_are(db, command):
    db.execute("delete from term")
    with pytest.raises(ValueError, match="^no term demo in the database, which has none$"):
        command("remove", "demo")
    import_catalog(db, earlier_demo())
    import_demo(db)
    import_catalog(db, earlier_demo())
    with pytest.raises(ValueError, match="no term Demo in .* which has demo, demo-2027$"):
        command("remove", "Demo")
    assert stored_terms(db) == {"demo": 37, "demo-2027": 37}


def test_catalog_command_takes_a_published_name(db, command, monkeypatch, tmp_path):
    monkeypatch.setattr(planner_etl.__main__, "CATALOGS", tmp_path)
    (tmp_path / "later.json").write_text(demo().model_dump_json())
    assert command("catalog", "later")["imported"] == 37
    assert command("catalog", str(tmp_path / "later.json"))["duplicate"]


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
    assert restored["imported"] == 37 and not restored["duplicate"]
    assert restored["changes"] == {"added": 0, "removed": 0, "changed": 1}
    assert db.execute("select seats from section where class_number='11001'").fetchone() == (12,)
    assert count(db, "select count(*) from import_batch where source_id='demo'") == 2


def test_rows_and_changes(db):
    data = demo()
    first = import_catalog(db, data)
    assert first["changes"] == {"added": 37, "removed": 0, "changed": 0}
    assert (first["meetings"], first["instructors"]) == (64, 9)
    assert count(db, "select count(*) from meeting where term_id='demo'") == 64
    assert count(db, "select count(*) from section_instructor where term_id='demo'") == 37
    assert count(db, "select count(*) from option_member where term_id='demo'") == 42
    assert db.execute(
        """select m.day, m.start_min, m.end_min, m.room, i.id, i.name from meeting m
        join section_instructor s using (term_id, class_number)
        join instructor i on i.id=s.instructor_id
        where m.term_id='demo' and m.class_number='11001' order by m.day"""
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


def test_meeting_dates_are_stored_and_their_changes_counted(db):
    data = demo()
    import_catalog(db, data)
    dated = """select class_number, day, starts, ends from meeting
        where term_id='demo' and starts is not null order by 1, 2"""
    first, second = FIRST_HALF, SECOND_HALF
    shorter = first[1] - timedelta(days=2)
    assert db.execute(dated).fetchall() == [
        ("19003", 1, *first),
        ("19003", 3, *first),
        ("19004", 1, *second),
        ("19004", 3, *second),
    ]
    sections = {s.class_number: s for c in data.courses for s in c.sections}
    sections["19003"].meetings[1].ends = shorter
    for meeting in sections["19004"].meetings:
        meeting.starts = meeting.ends = None
    assert import_catalog(db, data)["changes"] == {"added": 0, "removed": 0, "changed": 2}
    assert db.execute(dated).fetchall() == [
        ("19003", 1, *first),
        ("19003", 3, first[0], shorter),
    ]


def test_meetings_at_one_time_on_other_dates_are_stored(db):
    data = demo()
    section = data.courses[0].sections[0]
    first, second = section.meetings[0], section.meetings[0].model_copy()
    (first.starts, first.ends), (second.starts, second.ends) = FIRST_HALF, SECOND_HALF
    # One of them has no room.
    second.campus = second.room = None
    section.meetings.append(second)
    import_catalog(db, data)
    assert db.execute(
        """select campus, room, starts, ends from meeting
        where term_id='demo' and class_number=%s and day=%s order by starts""",
        (section.class_number, first.day),
    ).fetchall() == [(first.campus, first.room, *FIRST_HALF), (None, None, *SECOND_HALF)]
    data.scope = "Another snapshot"
    assert import_catalog(db, data)["changes"] == {"added": 0, "removed": 0, "changed": 0}


def test_section_dates_are_stored_and_their_changes_counted(db):
    data = demo()
    import_catalog(db, data)
    dated = """select class_number, timing, starts, ends
        from section left join section_dates using (term_id, class_number)
        where term_id='demo' and (starts is not null or timing='arranged') order by 1"""
    assert db.execute(dated).fetchall() == []
    sections = {s.class_number: s for c in data.courses for s in c.sections}
    sections["11003"].starts, sections["11003"].ends = SECOND_HALF
    sections["13004"].timing = "arranged"
    assert import_catalog(db, data)["changes"] == {"added": 0, "removed": 0, "changed": 2}
    assert db.execute(dated).fetchall() == [
        ("11003", "async", *SECOND_HALF),
        ("13004", "arranged", None, None),
    ]


def test_a_term_keeps_its_scope_and_example(db):
    stored = "select scope, example_codes, example_pinned from term where id='demo'"
    data = demo()
    import_catalog(db, data)
    codes = ["CSCE 1030", "MATH 1710", "ENGL 1310", "HIST 2610"]
    assert db.execute(stored).fetchone() == (None, codes, ["11002", "13002"])
    data.scope = "Twelve courses"
    data.example.pinned = []
    report = import_catalog(db, data)
    assert not report["duplicate"]
    assert report["changes"] == {"added": 0, "removed": 0, "changed": 0}
    assert db.execute(stored).fetchone() == ("Twelve courses", codes, [])
    data.scope = data.example = None
    import_catalog(db, data)
    assert db.execute(stored).fetchone() == (None, None, None)


def test_credit_ranges_are_stored_and_their_changes_counted(db):
    data = demo()
    import_catalog(db, data)
    stored = """select course_code, credits, credits_max from offering
        where term_id='demo' and course_code in ('CSCE 1030', 'PHYS 1710') order by 1"""
    assert db.execute(stored).fetchall() == [
        ("CSCE 1030", Decimal("3.0"), None),
        ("PHYS 1710", Decimal("3.0"), Decimal("4.0")),
    ]
    courses = {c.code: c for c in data.courses}
    courses["PHYS 1710"].credits_max = Decimal(6)
    assert import_catalog(db, data)["changes"] == {"added": 0, "removed": 0, "changed": 2}
    courses["CSCE 1030"].credits = Decimal(4)
    courses["PHYS 1710"].credits_max = None
    assert import_catalog(db, data)["changes"] == {"added": 0, "removed": 0, "changed": 8}
    assert db.execute(stored).fetchall() == [
        ("CSCE 1030", Decimal("4.0"), None),
        ("PHYS 1710", Decimal("3.0"), None),
    ]


def test_full_term_dates_replay_as_the_same_snapshot(db):
    import_catalog(db, demo())
    data = demo().model_dump()
    meeting = data["courses"][0]["sections"][0]["meetings"][0]
    meeting.update(starts=data["starts"], ends=data["ends"])
    assert import_catalog(db, Catalog.model_validate(data))["duplicate"]


def test_source_metadata_is_kept(db):
    data = demo()
    import_catalog(db, data)
    data.label = "Renamed catalog"
    data.collected += timedelta(days=1)
    with pytest.raises(ValueError, match="source demo .* different label"):
        import_catalog(db, data)


CODE = "ZZGRADE 1010"
FALL = {"2017 Fall": "2017 Fall"}
SPRING = {"2018 Spring": "2018 Spring"}


def grade_lines(term, sections):
    for number, name, counts in sections:
        total = sum(counts.values())
        for g, n in counts.items():
            yield f'{term},1,ZZGRADE,1010,{number},"{name}",{total},{g},{n}'


def grade_file(*sections, term="2017 Fall"):
    return to_csv(*grade_lines(term, sections))


def to_csv(*lines):
    header = "Term,Session,Subject,Catalog,Section,Name,Tot Enrl,Grade,Actual Count"
    return "\n".join([header, *lines]).encode("mac_roman")


SECTIONS = (
    ("001", "Reed, Avery", {"A": 6, "B": 4}),
    ("002", "Chen, Mina", {"A": 2, "C": 3, "W": 1}),
)
LATER = (("004", "Park, Sam", {"B": 5}),)


def stored_grades(db):
    return db.execute(
        """select d.section_number, d.instructor_label, g.grade, g.count from distribution d
        join grade_count g on g.distribution_id=d.id where d.course_code=%s order by 1, 3""",
        (CODE,),
    ).fetchall()


def stored_batches(db):
    return db.execute(
        """select distinct b.id, b.checksum from distribution d
        join import_batch b on b.id=d.batch_id where d.course_code=%s""",
        (CODE,),
    ).fetchall()


def stored_periods(db):
    return dict(
        db.execute(
            """select period, count(*) from distribution where course_code=%s
            group by period order by period""",
            (CODE,),
        ).fetchall()
    )


def release_for(data, terms=FALL):
    source = replace(grades.ARCHIVE, id="test-grades")
    return Release("synthetic.csv", hashlib.sha256(data).hexdigest(), "Actual Count", terms, source)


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


def test_codes_outside_the_grading_list_are_stored_as_released(db):
    other = (("003", "Lee, Jordan", {"A": 4, "WA": 1, "WB": 1, "***": 1}),)
    data = grade_file(*SECTIONS, *other)
    report = import_release(db, release_for(data), data)
    assert report["imported"] == 3
    assert report["other_codes"] == {"***": 1, "WA": 1, "WB": 1}
    assert stored_grades(db)[-4:] == [
        ("003", "Jordan Lee", "***", 1),
        ("003", "Jordan Lee", "A", 4),
        ("003", "Jordan Lee", "WA", 1),
        ("003", "Jordan Lee", "WB", 1),
    ]


def stored_coverage(db, code=CODE):
    return db.execute(
        """select c.period, c.convention, c.status, c.sections, c.students, c.batch_id=d.batch_id
        from grade_coverage c join (select distinct batch_id from distribution
        where course_code=%s) d on true where c.course_code=%s order by 1, 3""",
        (CODE, code),
    ).fetchall()


# Two sections shown, then one whose counts exceed its enrollment, two under five students, of
# which one lists no grades, one of forty that lists no grades and, in another course, only a
# section under five.
EXCLUDED = (
    '2017 Fall,1,ZZGRADE,1010,003,"Lee, Jordan",7,A,9',
    '2017 Fall,1,ZZGRADE,1010,004,"Lee, Jordan",3,A,3',
    '2017 Fall,1,ZZGRADE,1010,302,"Lee, Jordan",4,,4',
    '2017 Fall,1,ZZGRADE,1010,301,"Lee, Jordan",40,,40',
    '2017 Fall,1,ZZGRADE,1011,001,"Park, Sam",4,B,4',
)


def test_coverage_counts_shown_and_excluded_sections_per_course(db):
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *EXCLUDED)
    report = import_release(db, release_for(data), data)
    # Only the report counts sections under five, for the whole file.
    assert report["excluded"] == {"no_grades": 1, "small_group": 3, "enrollment_mismatch": 1}
    convention = grades.ARCHIVE.convention
    assert stored_coverage(db) == [
        ("2017 Fall", convention, "enrollment_mismatch", 1, 7, True),
        ("2017 Fall", convention, "no_grades", 1, None, True),
        ("2017 Fall", convention, "shown", 2, 16, True),
    ]
    # A course known only from a section under five leaves no trace.
    assert stored_coverage(db, "ZZGRADE 1011") == []
    assert count(db, "select count(*) from course where code='ZZGRADE 1011'") == 0
    assert count(db, "select count(*) from grade_coverage where status='small_group'") == 0
    assert import_release(db, release_for(data), data)["imported"] == 0


def test_missing_coverage_makes_a_rerun_import_again(db):
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *EXCLUDED)
    release = release_for(data)
    import_release(db, release, data)
    expected = stored_coverage(db)
    db.execute("delete from grade_coverage where course_code=%s and status='no_grades'", (CODE,))
    again = import_release(db, release, data)
    assert (again["imported"], again["replaced"]) == (2, 2)
    assert stored_coverage(db) == expected
    assert import_release(db, release, data)["imported"] == 0


def test_records_from_another_batch_make_a_rerun_import_again(db):
    # An earlier importer, run while an earlier revision is deployed, replaces the records under
    # its own batch and leaves this batch's coverage in place.
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *EXCLUDED)
    release = release_for(data)
    import_release(db, release, data)
    expected = stored_coverage(db)
    earlier = db.execute(
        """insert into import_batch (source_id,checksum,collected_on,record_count)
        values (%s,%s,current_date,2) returning id""",
        (release.source.id, "e" * 64),
    ).fetchone()[0]
    db.execute("update distribution set batch_id=%s where course_code=%s", (earlier, CODE))
    assert {row[-1] for row in stored_coverage(db)} == {False}
    again = import_release(db, release, data)
    assert (again["imported"], again["replaced"]) == (2, 2)
    assert stored_coverage(db) == expected
    assert import_release(db, release, data)["imported"] == 0


def test_rule_change_replaces_coverage(db, monkeypatch):
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *EXCLUDED)
    release = release_for(data)
    import_release(db, release, data)
    expected = stored_coverage(db)
    monkeypatch.setattr(grades, "RULES", "test")
    import_release(db, release, data)
    assert stored_coverage(db) == expected
    assert (
        count(db, "select count(distinct batch_id) from grade_coverage where course_code=%s", CODE)
        == 1
    )


def test_team_taught_section_is_stored_once(db):
    team = (("003", "Lee, Jordan", {"A": 3, "B": 2}), ("003", "Park, Sam", {"A": 3, "B": 2}))
    data = grade_file(*SECTIONS, *team)
    report = import_release(db, release_for(data), data)
    assert (report["imported"], report["multiple_instructors"]) == (3, 1)
    assert report["periods"]["2017 Fall"] == {"sections": 3, "outcomes": 21}
    assert stored_grades(db)[-2:] == [
        ("003", "Jordan Lee; Sam Park", "A", 3),
        ("003", "Jordan Lee; Sam Park", "B", 2),
    ]


def test_rule_change_replaces_earlier_distributions(db, monkeypatch):
    data = grade_file(*SECTIONS)
    release = release_for(data)
    import_release(db, release, data)
    monkeypatch.setattr(grades, "RULES", "test")
    again = import_release(db, release, data)
    assert (again["imported"], again["replaced"]) == (2, 2)
    assert count(db, "select count(*) from distribution where course_code=%s", CODE) == 2
    assert len(stored_grades(db)) == 5


def test_reverting_rules_restores_the_earlier_batch(db, monkeypatch):
    rules = grades.RULES
    data = grade_file(*SECTIONS)
    release = release_for(data)
    import_release(db, release, data)
    original = stored_batches(db)
    assert [checksum for _, checksum in original] == [
        hashlib.sha256(f"{release.digest}:{rules}".encode()).hexdigest()
    ]
    monkeypatch.setattr(grades, "RULES", "test")
    import_release(db, release, data)
    assert stored_batches(db) != original
    monkeypatch.setattr(grades, "RULES", rules)
    restored = import_release(db, release, data)
    assert (restored["imported"], restored["replaced"]) == (2, 2)
    assert stored_batches(db) == original
    assert len(stored_grades(db)) == 5
    assert import_release(db, release, data)["imported"] == 0


def test_replacement_covers_every_semester_a_file_declares(db):
    terms = FALL | SPRING
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *grade_lines("2018 Spring", LATER))
    import_release(db, release_for(data, terms), data)
    assert stored_periods(db) == {"2017 Fall": 2, "2018 Spring": 1}
    fall_only = grade_file(*SECTIONS)
    again = import_release(db, release_for(fall_only, terms), fall_only)
    assert (again["imported"], again["replaced"]) == (2, 3)
    assert stored_periods(db) == {"2017 Fall": 2}


def test_rerun_keeps_semesters_of_other_files(db, monkeypatch, caplog):
    caplog.set_level(logging.INFO)
    fall = grade_file(*SECTIONS)
    spring = grade_file(*LATER, term="2018 Spring")
    files = [(release_for(fall), fall), (release_for(spring, SPRING), spring)]
    assert [r["imported"] for r in import_releases(db, files)] == [2, 1]
    assert caplog.messages[-2:] == [
        "synthetic.csv: imported 2 sections, replaced 0",
        "synthetic.csv: imported 1 sections, replaced 0",
    ]
    monkeypatch.setattr(grades, "RULES", "test")
    again = import_release(db, *files[1])
    assert (again["imported"], again["replaced"]) == (1, 1)
    assert stored_periods(db) == {"2017 Fall": 2, "2018 Spring": 1}


def test_failed_release_rolls_back_the_run(db, caplog):
    caplog.set_level(logging.INFO)
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *EXCLUDED)
    tiny = grade_file(("003", "Lee, Jordan", {"A": 2}))
    with pytest.raises(ValueError, match="no validated"):
        import_releases(db, [(release_for(data), data), (release_for(tiny), tiny)])
    assert not any("imported" in message for message in caplog.messages)
    assert stored_grades(db) == []
    assert count(db, "select count(*) from grade_coverage where course_code like 'ZZGRADE %%'") == 0
    assert count(db, "select count(*) from course where code=%s", CODE) == 0


def test_failed_coverage_copy_keeps_the_earlier_import(db, monkeypatch):
    data = to_csv(*grade_lines("2017 Fall", SECTIONS), *EXCLUDED)
    release = release_for(data)
    import_release(db, release, data)
    expected = stored_grades(db), stored_coverage(db), stored_batches(db)
    monkeypatch.setattr(grades, "RULES", "changed")
    tallies = grades.coverage
    monkeypatch.setattr(
        grades, "coverage", lambda *args: [(*row[:3], 0, row[4]) for row in tallies(*args)]
    )
    with pytest.raises(psycopg.errors.CheckViolation):
        import_release(db, release, data)
    assert (stored_grades(db), stored_coverage(db), stored_batches(db)) == expected


def test_grade_sources_with_overlapping_periods_are_replaced_separately(db, monkeypatch):
    data = grade_file(*SECTIONS)
    archive = release_for(data)
    recent = replace(archive, source=replace(grades.RECENT, id="test-recent"))
    import_releases(db, [(archive, data), (recent, data)])
    assert stored_periods(db) == {"2017 Fall": 4}
    assert import_release(db, recent, data)["imported"] == 0
    monkeypatch.setattr(grades, "RULES", "changed")
    assert import_release(db, recent, data)["replaced"] == 2
    assert stored_periods(db) == {"2017 Fall": 4}
    assert db.execute(
        """select distinct s.label, s.url, d.convention from distribution d
        join import_batch b on b.id=d.batch_id join source s on s.id=b.source_id
        where d.course_code=%s and s.id=%s""",
        (CODE, recent.source.id),
    ).fetchall() == [(grades.RECENT.label, grades.RECENT.url, grades.RECENT.convention)]
