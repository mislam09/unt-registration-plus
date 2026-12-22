import json
import os
import re
import subprocess
import sys
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import psycopg
import pytest
from pydantic import ValidationError

import planner_etl.__main__
from planner_etl.__main__ import CATALOGS, reason, snapshot
from planner_etl.catalog import Catalog, Instructor, Meeting, Section, display_name
from planner_etl.demo import FIRST_HALF, SECOND_HALF, demo


def test_term_roundtrip():
    sample = demo()
    assert Catalog.model_validate_json(sample.model_dump_json()) == sample
    assert len(sample.courses) == 12
    assert sample.summary() == {
        "term": "demo",
        "courses": 12,
        "sections": 37,
        "meetings": 64,
        "instructors": 9,
        "quality": {
            "sections_without_instructor": 1,
            "sections_without_seats": 0,
            "sections_with_unknown_timing": 1,
            "meetings_without_location": 0,
        },
    }
    ranges = {(m.starts, m.ends) for c in sample.courses for s in c.sections for m in s.meetings}
    assert ranges == {
        (None, None),
        (date(3000, 7, 7), date(3000, 8, 29)),
        (date(3000, 9, 8), date(3000, 10, 31)),
    }


def test_the_demo_has_an_example_schedule():
    assert demo().example.model_dump() == {
        "courses": ["CSCE 1030", "MATH 1710", "ENGL 1310", "HIST 2610"],
        "pinned": ["11002", "13002"],
    }


def test_demo_term_cannot_pass_for_a_semester():
    sample = demo()
    assert (sample.term, sample.term_label) == ("demo", "Demo term (fictional classes)")
    assert (sample.starts, sample.ends) == (date(3000, 7, 7), date(3000, 10, 31))
    assert (sample.source, sample.kind) == ("demo", "synthetic")


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Miller, Jane A.", "Jane A. Miller"),
        ("Jane   Miller", "Jane Miller"),
        ("García, María José", "María José García"),
        ("Smith, Jr., Pat", "Pat Smith, Jr."),
        ("Marlowe,PhD,Quentin D", "Quentin D Marlowe, PhD"),
        ("Miller, Jane, PhD", "Jane Miller, PhD"),
        ("Smith, Pat, Lee", "Smith, Pat, Lee"),
        ("Jane Miller, PhD", "Jane Miller, PhD"),
        ("Jane Miller, Ph.D.", "Jane Miller, Ph.D."),
        ("Miller Jr., Jane", "Jane Miller Jr."),
        ("MILLER, JANE", "Jane Miller"),
        ("SMITH III, JOHN", "John Smith III"),
        ("o'neil, mary-kate", "Mary-Kate O'Neil"),
        ("McDonald, Ian", "Ian McDonald"),
        ("Marlowe, Md", "Md Marlowe"),
    ],
)
def test_names(raw, expected):
    assert display_name(raw) == expected


def test_names_dont_determine_identity():
    assert Instructor(id="1", name="Marlowe, Lee") != Instructor(id="2", name="Lee Marlowe")


def test_placeholder_instructors_are_dropped():
    staff = [
        {"id": "s", "name": "Staff"},
        {"id": "t", "name": "TBA"},
        {"id": "r", "name": "Reed, Avery"},
    ]
    section = Section(
        class_number="1",
        number="001",
        component="Lecture",
        mode="Online",
        status="Unknown",
        timing="unknown",
        instructors=staff,
    )
    assert [i.id for i in section.instructors] == ["r"]


def test_instructor_case_variants_are_consistent():
    data = demo().model_dump()
    data["courses"][0]["sections"][0]["instructors"] = [{"id": "ar", "name": "Avery REED"}]
    data["courses"][1]["sections"][0]["instructors"] = [{"id": "ar", "name": "avery reed"}]
    Catalog.model_validate(data)


@pytest.mark.parametrize(
    ("mutation", "message"),
    [
        (lambda data: data["courses"][0]["sections"][0].update(seats=50), "class 11001: seats"),
        (
            lambda data: data["courses"][0]["sections"].append(data["courses"][0]["sections"][0]),
            "CSCE 1030: duplicate class number 11001",
        ),
        (lambda data: data["courses"][0]["options"].append(["99999"]), "unmatched 99999"),
        (lambda data: dates(data, "3000-07-07", None), "class 11001: meeting needs both dates"),
        (lambda data: dates(data, None, "3000-08-29"), "class 11001: meeting needs both dates"),
        (lambda data: dates(data, "3000-08-29", "3000-07-07"), "class 11001: .* reversed"),
        (lambda data: dates(data, "3000-07-09", "3000-07-14"), "class 11001: .* no Tuesday"),
        (lambda data: dates(data, "9999-12-29", "9999-12-31"), "class 11001: .* no Tuesday"),
        (lambda data: dates(data, "3000-05-22", "3000-08-29"), "class 11001: .* outside the term"),
        (lambda data: dates(data, "9999-12-28", "9999-12-31"), "class 11001: .* outside the term"),
        (lambda data: dates(data, "3000-09-08", "3000-12-16"), "class 11001: .* outside the term"),
        (lambda data: part(data, "3000-07-07", None), "class 11001: section needs both dates"),
        (lambda data: part(data, "3000-08-29", "3000-07-07"), "class 11001: section .* reversed"),
        (lambda data: part(data, "3000-05-22", "3000-08-29"), "class 11001: .* outside the term"),
        (
            lambda data: (
                part(data, "3000-07-07", "3000-08-29"),
                dates(data, "3000-07-07", "3000-08-30"),
            ),
            "class 11001: meeting runs outside the section's dates",
        ),
        (lambda data: example(data, [], []), "example.courses"),
        (lambda data: example(data, ["CSCE 1030"] * 2, []), "example repeats a course"),
        (lambda data: example(data, ["CSCE 1030"], ["11001"] * 2), "example repeats a course"),
        (lambda data: example(data, ["CSCE 1030", "ZZ 1"], []), "example lists ZZ 1, not in this"),
        (
            lambda data: example(data, ["CSCE 1030"], ["11001", "11103"]),
            "example pins 11001, 11103, not together in an option of CSCE 1030",
        ),
        (
            lambda data: example(data, ["CSCE 1030"], ["11001", "12001"]),
            "example pins 12001, in none of its courses",
        ),
    ],
)
def test_errors_identify_the_record(mutation, message):
    data = demo().model_dump()
    mutation(data)
    with pytest.raises(ValidationError, match=message):
        Catalog.model_validate(data)


def part(data, *values, record=None):
    """Give class 11001, or another record, these ISO dates or None."""
    starts, ends = (value and date.fromisoformat(value) for value in values)
    (record or data["courses"][0]["sections"][0]).update(starts=starts, ends=ends)


def dates(data, *values):
    """Give the first meeting of class 11001, held on Tuesdays, these ISO dates or None."""
    part(data, *values, record=data["courses"][0]["sections"][0]["meetings"][0])


def example(data, courses, pinned):
    data["example"] = {"courses": courses, "pinned": pinned}


def cli(*arguments, **settings):
    """Run the importer as a command, with these settings in place of any for the database."""
    names = ("DATABASE_URL", "DB_HOST", "DB_PORT", "PGSSLMODE")
    kept = {name: value for name, value in os.environ.items() if name not in names}
    return subprocess.run(
        [sys.executable, "-m", "planner_etl", *arguments],
        capture_output=True,
        text=True,
        cwd=Path(__file__).parents[1],
        env=kept | settings,
        check=False,
    )


def test_cli_says_why_the_database_refused_a_connection():
    # Port 1 is reserved, so nothing listens on it.
    result = cli("demo", DB_HOST="127.0.0.1", DB_PORT="1")
    assert result.returncode == 1
    assert "Database import failed (connection): connection to server at " in result.stderr
    assert "port 1 failed: Connection refused" in result.stderr


@pytest.mark.parametrize(
    ("settings", "cause"),
    [
        ({"DB_HOST": "db.invalid"}, "failed to resolve host 'db.invalid': "),
        ({"DB_HOST": "127.0.0.1", "PGSSLMODE": ""}, 'invalid sslmode value: ""\n'),
        ({"DB_HOST": "127.0.0.1", "PGSSLMODE": "on"}, 'invalid sslmode value: "on"\n'),
        ({"DB_HOST": "127.0.0.1", "DB_PORT": "99999"}, 'invalid port number: "99999"\n'),
    ],
)
def test_cli_quotes_the_setting_that_prevents_a_connection(settings, cause):
    result = cli("demo", **settings)
    assert result.returncode == 1
    assert "Database import failed (connection): " + cause in result.stderr


INVALID = "the connection settings are invalid"
UNRESOLVED = "the host name did not resolve"


@pytest.mark.parametrize(
    ("url", "cause"),
    [
        ("postgresql//planner:hidden@db/planner", INVALID),
        ("postgresql://planner:hid den@db/planner", INVALID),
        ("postgresql://planner:hidden@127.0.0.1/planner?sslmode=hidden", INVALID),
        ("postgresql://planner:x@hidden@db.invalid/planner", UNRESOLVED),
        ("postgresql://planner:hidden/x@db/planner", UNRESOLVED),
        ("postgresql://planner:hidden@db.invalid/planner", UNRESOLVED),
    ],
)
def test_cli_never_repeats_a_malformed_database_url(url, cause):
    result = cli("demo", DATABASE_URL=url)
    assert result.returncode == 1
    assert f"Database import failed (connection): {cause}\n" in result.stderr
    assert "hid" not in result.stderr
    assert "Traceback" not in result.stderr


def test_cli_never_repeats_a_url_given_as_the_host():
    result = cli("demo", DB_HOST="postgresql://planner:hidden@db.invalid/planner")
    assert result.returncode == 1
    assert f"Database import failed (connection): {UNRESOLVED}\n" in result.stderr
    assert "hid" not in result.stderr


def test_a_server_that_does_not_answer_is_named_as_the_cause():
    timeout = psycopg.errors.ConnectionTimeout("connection timeout expired")
    assert reason(timeout) == "the server did not answer within 5 seconds"


def test_cli_rejects_dates_at_the_calendar_limit(tmp_path):
    data = json.loads(demo().model_dump_json())
    data["courses"][0]["sections"][0]["meetings"][0].update(starts="9999-12-31", ends="9999-12-31")
    path = tmp_path / "term.json"
    path.write_text(json.dumps(data))
    result = cli("catalog", str(path), "--validate-only")
    assert result.returncode == 1
    assert "class 11001: meeting dates include no Tuesday" in result.stderr
    assert "Validation failed: 1 total" in result.stderr
    assert "Traceback" not in result.stderr


@pytest.mark.parametrize(
    ("first", "second"),
    [((None, None), (None, None)), ((None, None), SECOND_HALF), (FIRST_HALF, FIRST_HALF)],
    ids=["whole-term", "whole-and-second-half", "same-half"],
)
@pytest.mark.parametrize(("start", "end"), [(500, 571), (600, 620), (649, 700), (570, 650)])
def test_meetings_on_one_weekday_overlap_when_they_share_a_date(first, second, start, end):
    data = demo().model_dump()
    meetings = data["courses"][0]["sections"][0]["meetings"]
    tuesday = meetings[0]
    assert (tuesday["day"], tuesday["start"], tuesday["end"]) == (2, 570, 650)
    tuesday.update(starts=first[0], ends=first[1])
    meetings.append({**tuesday, "start": start, "end": end, "starts": second[0], "ends": second[1]})
    with pytest.raises(ValidationError, match="class 11001: section overlaps itself"):
        Catalog.model_validate(data)


def test_meetings_at_the_same_time_can_be_on_separate_dates():
    data = demo().model_dump()
    section = data["courses"][0]["sections"][0]
    first = section["meetings"][0]
    days = [date(3000, 7, 22), date(3000, 8, 19), date(3000, 9, 16)]
    assert {day.isoweekday() for day in days} == {first["day"]}
    section["meetings"] = [{**first, "starts": day, "ends": day} for day in days]
    assert len(Catalog.model_validate(data).courses[0].sections[0].meetings) == 3

    # The first two ranges overlap from Wednesday to Saturday. The third meeting is in the first.
    week = [(days[0], days[0] + timedelta(4)), (days[0] + timedelta(1), days[0] + timedelta(9))]
    section["meetings"] = [{**first, "starts": a, "ends": b} for a, b in week]
    Catalog.model_validate(data)
    section["meetings"].append({**first, "starts": days[0], "ends": days[0]})
    with pytest.raises(ValidationError, match="class 11001: section overlaps itself"):
        Catalog.model_validate(data)


@pytest.mark.parametrize(("day", "start", "end"), [(2, 500, 570), (2, 650, 700), (3, 570, 650)])
def test_adjacent_meetings_and_other_weekdays_do_not_overlap(day, start, end):
    data = demo().model_dump()
    meetings = data["courses"][0]["sections"][0]["meetings"]
    meetings.append({**meetings[0], "day": day, "start": start, "end": end})
    assert len(Catalog.model_validate(data).courses[0].sections[0].meetings) == 3


def test_part_of_term_dates_are_kept_and_full_term_dates_dropped():
    data = demo().model_dump()
    dates(data, "3000-07-08", "3000-07-08")
    assert Catalog.model_validate(data).courses[0].sections[0].meetings[0].ends == date(3000, 7, 8)
    dates(data, "3000-07-07", "3000-10-31")
    assert Catalog.model_validate(data).model_dump_json() == demo().model_dump_json()


def test_classes_may_lie_a_few_weeks_outside_the_term():
    # As UNT's winter session does, which it lists under the spring term.
    data = demo().model_dump()
    dates(data, "3000-05-23", "3000-06-20")
    part(data, "3000-11-01", "3000-12-15", record=data["courses"][1]["sections"][0])
    first, second = (c.sections[0] for c in Catalog.model_validate(data).courses[:2])
    assert first.meetings[0].ends == date(3000, 6, 20)
    assert (second.starts, second.ends) == (date(3000, 11, 1), date(3000, 12, 15))


def test_a_class_whose_meetings_are_all_outside_the_term_gets_their_dates():
    data = demo().model_dump()
    section = data["courses"][0]["sections"][0]
    first, second = section["meetings"]
    held = {}
    for name, values in {
        "before": [("3000-05-23", "3000-06-13"), ("3000-05-30", "3000-06-20")],
        "after": [("3000-11-03", "3000-11-14"), ("3000-11-03", "3000-11-21")],
        "both": [("3000-05-23", "3000-06-13"), ("3000-11-03", "3000-11-21")],
        "within": [("3000-05-23", "3000-06-13"), ("3000-07-14", "3000-07-28")],
        "undated": [("3000-05-23", "3000-06-13"), (None, None)],
    }.items():
        part(data, *values[0], record=first)
        part(data, *values[1], record=second)
        parsed = Catalog.model_validate(data).courses[0].sections[0]
        held[name] = parsed.starts and (str(parsed.starts), str(parsed.ends))
    assert held == {
        "before": ("3000-05-23", "3000-06-20"),
        "after": ("3000-11-03", "3000-11-21"),
        "both": None,
        "within": None,
        "undated": None,
    }


def test_meetings_without_dates_run_on_those_of_their_section():
    data = demo().model_dump()
    dates(data, "3000-07-14", "3000-07-28")
    part(data, *map(str, FIRST_HALF))
    section = Catalog.model_validate(data).courses[0].sections[0]
    assert (section.starts, section.ends) == FIRST_HALF
    assert [(m.starts, m.ends) for m in section.meetings] == [
        (date(3000, 7, 14), date(3000, 7, 28)),
        FIRST_HALF,
    ]
    dates(data, None, None)
    part(data, "3000-07-07", "3000-10-31")
    assert Catalog.model_validate(data).model_dump_json() == demo().model_dump_json()


@pytest.mark.parametrize("timing", ["async", "arranged", "unknown"])
def test_sections_without_set_times_can_have_dates(timing):
    data = demo().model_dump()
    online = data["courses"][0]["sections"][2]
    assert online["meetings"] == []
    part(data, *map(str, SECOND_HALF), record=online)
    online["timing"] = timing
    section = Catalog.model_validate(data).courses[0].sections[2]
    assert (section.timing, section.starts, section.ends) == (timing, *SECOND_HALF)
    text = f'"timing":"{timing}","starts":"3000-09-08","ends":"3000-10-31","meetings":[]'
    assert text in section.model_dump_json()


def test_fields_added_later_are_left_out_while_unset():
    meeting = Meeting(day=1, start=600, end=650)
    assert meeting.model_dump_json() == '{"day":1,"start":600,"end":650,"campus":null,"room":null}'
    data = demo().model_dump()
    del data["example"]
    text = Catalog.model_validate(data).model_dump_json()
    assert '"starts":"3000-07-07","ends":"3000-10-31","courses":[{"code":"CSCE 1030"' in text
    assert '"timing":"async","meetings":[]' in text


def test_a_snapshot_can_name_its_scope_and_an_example():
    data = demo().model_dump()
    data["scope"] = " UNT's 12 courses "
    example(data, [" csce  1030", "MATH 1710"], ["11101", "11001", "12001"])
    catalog = Catalog.model_validate(data)
    assert catalog.scope == "UNT's 12 courses"
    assert catalog.example.courses == ["CSCE 1030", "MATH 1710"]
    assert catalog.example.pinned == ["11101", "11001", "12001"]


@pytest.mark.parametrize("path", sorted(CATALOGS.glob("*.json")), ids=lambda path: path.stem)
def test_published_catalogs_are_valid_and_named_after_their_term(path):
    catalog = Catalog.model_validate_json(path.read_bytes())
    assert catalog.term == path.stem
    assert catalog.kind == "official"
    assert catalog.scope and catalog.example


def test_catalogs_are_found_by_path_or_published_name(tmp_path, monkeypatch):
    monkeypatch.setattr(planner_etl.__main__, "CATALOGS", tmp_path)
    for name in ("spring-2027.json", "fall-2027.json", "notes.txt"):
        (tmp_path / name).write_text("{}")
    assert snapshot("spring-2027") == tmp_path / "spring-2027.json"
    assert snapshot(str(tmp_path / "notes.txt")) == tmp_path / "notes.txt"
    published = r"neither a file nor a published catalog \(fall-2027, spring-2027\)"
    for name in ("notes", "spring-2027.json", "../spring-2027", ""):
        with pytest.raises(ValueError, match=f"^{re.escape(name)} is {published}$"):
            snapshot(name)


@pytest.mark.parametrize("value", ["01/11/2027", "2027-1-11", "2027-01-11T00:00:00", 1799625600])
def test_meeting_dates_must_be_iso(value):
    raw = {"day": 1, "start": 600, "end": 650, "starts": value, "ends": "2027-03-05"}
    with pytest.raises(ValidationError, match="valid date"):
        Meeting.model_validate_json(json.dumps(raw))


def variable(data, value):
    """Give CSCE 1030, which has 3 credits, this maximum."""
    data["courses"][0]["credits_max"] = value


def test_demo_titles_match_the_grade_history_of_their_codes():
    # The demo shows the grades of the real course with each code.
    titles = {c.code: c.title for c in demo().courses}
    assert titles["CSCE 2110"] == "Foundations of Data Structures"


def test_demo_lists_one_variable_credit_course():
    ranges = {c.code: (c.credits, c.credits_max) for c in demo().courses if c.credits_max}
    assert ranges == {"PHYS 1710": (Decimal(3), Decimal(4))}


@pytest.mark.parametrize("value", [4, "4.5", 30, Decimal("6.0")])
def test_variable_credits_keep_their_maximum(value):
    data = demo().model_dump()
    variable(data, value)
    course = Catalog.model_validate(data).courses[0]
    assert (course.credits, course.credits_max) == (3, Decimal(value))
    assert '"credits":"3","credits_max"' in course.model_dump_json()


@pytest.mark.parametrize("value", [3, "3.0", None])
def test_fixed_credits_serialize_as_before(value):
    data = demo().model_dump()
    variable(data, value)
    snapshot = Catalog.model_validate(data)
    assert snapshot.courses[0].credits_max is None
    assert snapshot.model_dump_json() == demo().model_dump_json()
    fixed = snapshot.courses[1].model_dump_json()
    assert fixed.startswith('{"code":"MATH 1710","title":"Calculus I","credits":"4","description":')


@pytest.mark.parametrize(
    ("value", "message"),
    [
        (2, "CSCE 1030: maximum credits must not be below the minimum"),
        (0, "CSCE 1030: maximum credits must not be below the minimum"),
        ("30.5", "less than or equal to 30"),
        (-1, "greater than or equal to 0"),
        ("4.25", "no more than 1 decimal place"),
        ("four", "valid decimal"),
    ],
)
def test_invalid_credit_maximum(value, message):
    data = demo().model_dump()
    variable(data, value)
    with pytest.raises(ValidationError, match=message):
        Catalog.model_validate(data)


@pytest.mark.parametrize("start,end", [(540, 540), (600, 540), (-5, 10), (1400, 1450)])
def test_invalid_intervals(start, end):
    with pytest.raises(ValidationError):
        Meeting(day=1, start=start, end=end)


@pytest.mark.parametrize(
    "mutation",
    [
        lambda data: data["courses"].append(data["courses"][0]),
        lambda data: data["courses"][0]["sections"].append(data["courses"][0]["sections"][0]),
        lambda data: data["courses"][0]["options"].append(["99999"]),
        lambda data: data["courses"][0]["options"].append(["11101", "11001"]),
        lambda data: data["courses"][0]["sections"][0].update(seats=50),
        lambda data: data["courses"][0]["sections"][0].update(meetings=[]),
        lambda data: data["courses"][0]["sections"][0].update(
            instructors=[{"id": "js", "name": "Mismatch"}]
        ),
    ],
)
def test_invalid_snapshot(mutation):
    data = demo().model_dump()
    mutation(data)
    with pytest.raises(ValidationError):
        Catalog.model_validate(data)
