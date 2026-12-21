import re
from collections import Counter
from dataclasses import replace
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.error import HTTPError

import pytest
from openpyxl import Workbook

from planner_etl.grades import (
    ARCHIVE,
    REASONS,
    RECENT,
    RELEASES,
    STATUSES,
    WITHHELD,
    WORKBOOK,
    Excluded,
    coverage,
    parse,
)

MIGRATIONS = Path(__file__).parents[2] / "backend/src/main/resources/db/migration"


def sample(rows, total=10):
    header = "Term,Session,Subject,Catalog,Section,Name,Tot Enrl,Grade,Actual Count\n"
    lines = [f'2017 Fall,1,ACCT,2010,001,"{name}",{total},{grade},{n}\n' for name, grade, n in rows]
    return (header + "".join(lines)).encode("mac_roman")


def reasons(excluded):
    return Counter(e.reason for e in excluded)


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
        ([("A", "", 10)], "no_grades"),
        ([("A", "", 4), ("A", "", 6)], "no_grades"),
        ([("A", "A", 9), ("A", "", 1)], "blank_grade"),
        ([("A", "A", 9), ("A", "WA", 2)], "enrollment_mismatch"),
        ([("A", "A", 9), ("B", "B", 1)], "ambiguous_instructor"),
        ([("A", "A", 5), ("A", "A", 5)], "duplicate_grade"),
        ([("A", "WB", 5), ("A", "WB", 5)], "duplicate_grade"),
        ([("A", "A", 10), ("A", "B", 0)], "zero_count"),
        ([("", "A", 10)], "missing_instructor"),
        ([("Staff", "A", 10)], "missing_instructor"),
        ([("Reed, Avery", "A", 10), ("", "A", 10)], "missing_instructor"),
        ([("Reed, Avery", "A", 10), ("Lee, Jordan", "A", 9)], "ambiguous_instructor"),
    ],
)
def test_excludes_whole_section(rows, reason):
    records, excluded = parse(RELEASES[0], sample(rows))
    assert not records
    assert excluded == [Excluded("2017 Fall", "ACCT 2010", reason, 10)]


@pytest.mark.parametrize("code", ["WA", "WB", "AU", "***"])
def test_keeps_sections_with_codes_outside_the_grading_list(code):
    # The release uses codes that UNT's grading list does not name, more often in large sections.
    # Dropping those sections would bias the distribution, so each code counts as released.
    records, errors = parse(RELEASES[0], sample([("A", "A", 8), ("A", "W", 1), ("A", code, 1)]))
    assert not errors
    assert records[0].counts == {"A": 8, "W": 1, code: 1}


@pytest.mark.parametrize("code", ["ABCDEF", "A B", "É", "A\tB"])
def test_rejects_grade_codes_that_cannot_be_stored_as_released(code):
    with pytest.raises(ValueError, match="invalid grade code on line 2"):
        parse(RELEASES[0], sample([("A", code, 10)]))


def test_excludes_small_groups():
    records, errors = parse(RELEASES[0], sample([("A", "A", 2), ("A", "B", 2)], total=4))
    assert not records
    assert reasons(errors) == {"small_group": 1}
    records, errors = parse(RELEASES[0], sample([("A", "A", 3), ("A", "B", 2)], total=5))
    assert records[0].counts == {"A": 3, "B": 2}
    assert not errors


@pytest.mark.parametrize(
    "rows",
    [
        [("", "A", 4)],
        [("Staff", "A", 4)],
        [("A", "A", 2), ("B", "B", 2)],
        [("A", "A", 2), ("A", "", 2)],
        [("A", "A", 2), ("A", "A", 2)],
        [("A", "A", 12)],
        [("A", "", 4)],
    ],
)
def test_any_other_fault_in_a_section_under_five_counts_as_a_small_group(rows):
    # The planner shows the other reasons, so a small section never counts under one of them.
    records, excluded = parse(RELEASES[0], sample(rows, total=4))
    assert not records
    assert reasons(excluded) == {"small_group": 1}


def test_a_left_out_section_reports_its_largest_released_enrollment():
    header = "Term,Session,Subject,Catalog,Section,Name,Tot Enrl,Grade,Actual Count\n"
    lines = [
        '2017 Fall,1,ACCT,2010,001,"Reed, Avery",10,A,6\n',
        '2017 Fall,1,ACCT,2010,001,"Reed, Avery",12,B,4\n',
    ]
    _, excluded = parse(RELEASES[0], (header + "".join(lines)).encode("mac_roman"))
    assert excluded == [Excluded("2017 Fall", "ACCT 2010", "enrollment_mismatch", 12)]


def test_coverage_counts_sections_and_withholds_enrollment_where_private():
    rows = [
        Excluded("2025 Fall", "HIST 2610", "enrollment_mismatch", 40),
        Excluded("2025 Fall", "HIST 2610", "enrollment_mismatch", 25),
        Excluded("2025 Fall", "HIST 2610", "small_group", 3),
        Excluded("2025 Fall", "HIST 2610", "no_grades", 30),
        Excluded("2025 Spring", "HIST 2610", "missing_instructor", 50),
        Excluded("2025 Summer", "HIST 2610", "small_group", 4),
    ]
    data = sample([("Reed, Avery", "A", 6), ("Reed, Avery", "WA", 4)])
    records, _ = parse(RELEASES[0], data)
    # Sections under five leave no entry, even for a semester that has no other section.
    assert coverage(records, rows) == [
        ("2017 Fall", "ACCT 2010", "shown", 1, 10),
        ("2025 Fall", "HIST 2610", "enrollment_mismatch", 2, 65),
        ("2025 Fall", "HIST 2610", "no_grades", 1, None),
        ("2025 Spring", "HIST 2610", "missing_instructor", 1, 50),
    ]


def test_coverage_statuses_match_the_migration():
    sql = (MIGRATIONS / "V5__grade_coverage.sql").read_text()
    listed = re.search(r"status IN \(([^)]*)\)", sql)[1]
    assert re.findall(r"'(\w+)'", listed) == list(STATUSES)
    assert STATUSES == ("shown", *REASONS[1:])
    withheld = re.search(r"\(students IS NULL\) = \(status = '(\w+)'\)", sql)[1]
    assert {withheld} == WITHHELD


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


class Stalled(BytesIO):
    def read(self, *_):
        raise TimeoutError("The read operation timed out")


@pytest.fixture
def downloads(monkeypatch):
    """Answers each download with the next item of the list, or raises it."""
    answers = []

    def answer(url, timeout):
        item = answers.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    monkeypatch.setattr("planner_etl.grades.urlopen", answer)
    return answers


def test_a_stalled_download_is_tried_again(downloads):
    release = replace(RELEASES[0], digest=sha256(b"grades").hexdigest())
    downloads += [Stalled(), TimeoutError("timed out"), BytesIO(b"grades")]
    assert release.fetch(None) == b"grades"


def test_a_download_that_keeps_failing_says_what_to_do(downloads):
    downloads += [Stalled(), Stalled(), Stalled(), BytesIO(b"grades")]
    with pytest.raises(OSError, match="read operation timed out.*again, or use --directory"):
        RELEASES[0].fetch(None)
    assert len(downloads) == 1


def test_a_missing_download_is_not_tried_again(downloads):
    downloads += [HTTPError("https://example.org", 404, "Not Found", None, None), BytesIO()]
    with pytest.raises(OSError, match="404.*--directory"):
        RELEASES[0].fetch(None)
    assert len(downloads) == 1


def test_rejects_unknown_term():
    with pytest.raises(ValueError, match="invalid term"):
        parse(RELEASES[0], sample([("A", "A", 10)]).replace(b"2017", b"2019"))


COLUMNS = (
    "Name",
    "Term",
    "Session",
    "Subject",
    "Catalog",
    "Section",
    "Descr",
    "Tot Enrl",
    "Grade",
    "Count ID",
)
ROW = ["Kim, Alex", "1258", "1", "ACCT", "2010", "001", "Accounting", 8, "A", 8]


def workbook(*rows, columns=COLUMNS, sheet="sheet1"):
    file = BytesIO()
    book = Workbook(write_only=True)
    page = book.create_sheet(sheet)
    page.append(columns)
    for row in rows:
        page.append(row)
    book.save(file)
    data = file.getvalue()
    return replace(WORKBOOK, digest=sha256(data).hexdigest()), data


def test_reads_workbook_terms_and_counts_once_per_section():
    first = ROW[:1] + ["1231"] + ROW[2:]
    team = ["Li, Lee", *ROW[1:]]
    summer = ROW[:1] + ["1243"] + ROW[2:]
    records, rejected = parse(*workbook(first, summer, ROW, team))
    assert not rejected
    assert [d.period for d in records] == ["2023 Spring", "2024 Summer", "2025 Fall"]
    assert all(d.counts == {"A": 8} and d.section == "001" for d in records)
    assert records[-1].instructor == "Alex Kim; Lee Li"


@pytest.mark.parametrize(
    ("index", "reason"),
    [(0, "missing_instructor"), (8, "blank_grade")],
)
def test_blank_workbook_cell_excludes_the_section(index, reason):
    partial = ROW[:-2] + ["P", 3]
    partial[index] = None
    records, rejected = parse(*workbook(ROW[:-1] + [5], partial))
    assert not records
    assert reasons(rejected) == {reason: 1}


@pytest.mark.parametrize(
    ("index", "value", "message"),
    [
        (1, "1228", "invalid term"),
        (7, 8.5, "invalid grade counts"),
        (9, True, "invalid grade counts"),
        (9, "=2+6", "invalid grade counts"),
    ],
)
def test_rejects_invalid_workbook_values(index, value, message):
    row = ROW.copy()
    row[index] = value
    with pytest.raises(ValueError, match=message):
        parse(*workbook(row))


def test_verifies_workbook_before_opening_and_checks_layout():
    with pytest.raises(ValueError, match="checksum"):
        parse(WORKBOOK, b"not a workbook")
    with pytest.raises(ValueError, match="unexpected grade worksheets"):
        parse(*workbook(ROW, sheet="Summary"))
    with pytest.raises(ValueError, match="unexpected grade columns"):
        parse(*workbook(ROW, columns=(*COLUMNS[:-1], "Count")))


def test_sources_credit_the_university_as_the_migration_stores_them():
    # The importer refuses a source whose stored label or URL differs, so the migration that
    # updated earlier imports must write exactly these values.
    for source in (ARCHIVE, RECENT):
        assert source.label.startswith("University of North Texas, via ")
    sql = (MIGRATIONS / "V4__grade_source_credits.sql").read_text()
    assert f"label = '{ARCHIVE.label}'\nWHERE id = '{ARCHIVE.id}'" in sql
    assert f"url = '{RECENT.url}'\nWHERE id = '{RECENT.id}'" in sql
    assert RECENT.url == "https://foia.grades.llc/schools/unt/requests/2e79c251"
