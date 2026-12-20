import pytest

from planner_etl.grades import RELEASES, parse


def sample(rows, total=10):
    header = "Term,Session,Subject,Catalog,Section,Name,Tot Enrl,Grade,Actual Count\n"
    lines = [f'2017 Fall,1,ACCT,2010,001,"{name}",{total},{grade},{n}\n' for name, grade, n in rows]
    return (header + "".join(lines)).encode("mac_roman")


def test_grade_codes_preserved():
    records, errors = parse(RELEASES[0], sample([("Pérez, Sam", "A", 9), ("Pérez, Sam", "WF", 1)]))
    assert not errors
    assert records[0].instructor == "Sam Pérez"
    assert records[0].section == "001"
    assert records[0].counts == {"A": 9, "WF": 1}


@pytest.mark.parametrize(
    ("rows", "reason"),
    [
        ([("A", "A", 9)], "enrollment_mismatch"),
        ([("A", "", 10)], "missing_or_unrecognized_grade"),
        ([("A", "***", 10)], "missing_or_unrecognized_grade"),
        ([("A", "A", 9), ("B", "B", 1)], "ambiguous_instructor"),
        ([("A", "A", 5), ("A", "A", 5)], "duplicate_grade"),
        ([("A", "A", 10), ("A", "B", 0)], "missing_or_unrecognized_grade"),
        ([("", "A", 10)], "missing_instructor"),
        ([("Staff", "A", 10)], "missing_instructor"),
        ([("Reed, Avery", "A", 10), ("", "A", 10)], "missing_instructor"),
        ([("Reed, Avery", "A", 10), ("Lee, Jordan", "A", 9)], "ambiguous_instructor"),
    ],
)
def test_excludes_whole_section(rows, reason):
    records, errors = parse(RELEASES[0], sample(rows))
    assert not records
    assert errors == {reason: 1}


def test_excludes_small_groups():
    records, errors = parse(RELEASES[0], sample([("A", "A", 2), ("A", "B", 2)], total=4))
    assert not records
    assert errors == {"small_group": 1}
    records, errors = parse(RELEASES[0], sample([("A", "A", 3), ("A", "B", 2)], total=5))
    assert records[0].counts == {"A": 3, "B": 2}
    assert not errors


def test_team_taught_listing_is_kept_once():
    rows = [("Reed, Avery", "A", 9), ("Reed, Avery", "B", 1)]
    rows += [("Lee, Jordan", "B", 1), ("Lee, Jordan", "A", 9)]
    records, errors = parse(RELEASES[0], sample(rows))
    assert not errors
    assert records[0].instructor == "Avery Reed; Jordan Lee"
    assert records[0].counts == {"A": 9, "B": 1}
    assert records[0].listed == 2


def test_case_variants_are_one_instructor():
    records, errors = parse(
        RELEASES[0], sample([("Miller, Jane", "A", 9), ("MILLER, Jane", "B", 1)])
    )
    assert not errors
    assert records[0].instructor == "Jane Miller"
    assert records[0].counts == {"A": 9, "B": 1}


def test_case_variants_share_a_label_across_sections():
    lines = sample([("Miller, Jane", "A", 10)]).decode("mac_roman").splitlines()
    second = lines[1].replace(",001,", ",002,").replace("Miller, Jane", "MILLER, Jane")
    records, errors = parse(RELEASES[0], "\n".join([*lines, second]).encode("mac_roman"))
    assert not errors
    assert [(r.section, r.instructor) for r in records] == [
        ("001", "Jane Miller"),
        ("002", "Jane Miller"),
    ]


def test_fall_2018_layout():
    header = "Name,Term,Session,Subject,Catalog,Section,Descr,Tot Enrl,Grade,Count\n"
    rows = [
        '"Chen,Mina",1188,1,csce,1030,001,Computer Science I,6,A,5\n',
        '"Chen,Mina",1188,1,csce,1030,001,Computer Science I,6,W,1\n',
    ]
    records, errors = parse(RELEASES[1], (header + "".join(rows)).encode("mac_roman"))
    assert not errors
    assert (records[0].period, records[0].course, records[0].instructor) == (
        "2018 Fall",
        "CSCE 1030",
        "Mina Chen",
    )
    assert records[0].counts == {"A": 5, "W": 1}


def test_rejects_unexpected_file(tmp_path):
    release = RELEASES[0]
    (tmp_path / release.filename).write_bytes(b"unverified")
    with pytest.raises(ValueError, match="checksum"):
        release.fetch(tmp_path)


def test_rejects_unknown_term():
    with pytest.raises(ValueError, match="invalid term"):
        parse(RELEASES[0], sample([("A", "A", 10)]).replace(b"2017", b"2019"))
