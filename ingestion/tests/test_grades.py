import pytest

from planner_etl.grades import RELEASES, parse


def sample(rows):
    header = "Term,Session,Subject,Catalog,Section,Name,Tot Enrl,Grade,Actual Count\n"
    lines = [f'2017 Fall,1,ACCT,2010,001,"{name}",10,{grade},{n}\n' for name, grade, n in rows]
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
    ],
)
def test_excludes_whole_section(rows, reason):
    records, errors = parse(RELEASES[0], sample(rows))
    assert not records
    assert errors == {reason: 1}


def test_rejects_unexpected_file(tmp_path):
    release = RELEASES[0]
    (tmp_path / release.filename).write_bytes(b"unverified")
    with pytest.raises(ValueError, match="checksum"):
        release.fetch(tmp_path)


def test_rejects_unknown_term():
    with pytest.raises(ValueError, match="invalid term"):
        parse(RELEASES[0], sample([("A", "A", 10)]).replace(b"2017", b"2019"))
