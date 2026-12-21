import csv
import hashlib
import io
import logging
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from urllib.request import urlopen

from openpyxl import load_workbook
from psycopg import Connection

from .catalog import PLACEHOLDERS, display_name
from .database import batch, copy_rows, ensure_courses

log = logging.getLogger(__name__)
# Hashed into each batch checksum. Bump it when the cohort or name rules change so that a
# rerun replaces the distributions built under the earlier rules.
RULES = "4"
REVISION = "83dfcbae8a8fd0810584264149ebf99a22f258a7"
REPOSITORY = "jeffw16/unt-grade-distributions"
# The codes UNT's grading system lists, and WF, which it discontinued in Fall 2018:
# https://registrar.unt.edu/grades/understand-your-grade-report.html. Sections with other codes
# are kept, and the import report counts those codes.
GRADES = {"A", "B", "C", "D", "F", "I", "W", "WF", "P", "NP", "PR", "NPR", "Z"}
# Any code is stored as released. A blank grade cell is not a code.
CODE = re.compile(r"[!-~]{1,5}")


@dataclass(frozen=True)
class Source:
    id: str
    label: str
    url: str
    download: str
    convention: str


ARCHIVE = Source(
    "unt-grade-distributions",
    "University of North Texas, via UNT Grade Distributions",
    f"https://github.com/{REPOSITORY}/tree/{REVISION}/static",
    f"https://raw.githubusercontent.com/{REPOSITORY}/{REVISION}/static",
    "UNT historical transcript codes",
)
RECENT = Source(
    "unt-grades-2e79c251",
    "University of North Texas, via Grades LLC",
    "https://foia.grades.llc/schools/unt/requests/2e79c251",
    "https://files.grades.llc/unt/2e79c251",
    "UNT 2023–25 grade codes",
)


@dataclass(frozen=True)
class Release:
    filename: str
    digest: str
    count_column: str
    terms: dict[str, str]
    source: Source = ARCHIVE

    def fetch(self, directory: Path | None) -> bytes:
        if directory:
            log.info("Reading %s from %s", self.filename, directory)
            stream = (directory / self.filename).open("rb")
        else:
            url = f"{self.source.download}/{self.filename}"
            log.info("Downloading %s", url)
            stream = urlopen(url, timeout=45)
        limit = 8_000_000
        with stream:
            data = stream.read(limit + 1)
        if len(data) > limit or hashlib.sha256(data).hexdigest() != self.digest:
            raise ValueError(f"checksum mismatch for {self.filename}")
        return data


RELEASES = (
    Release(
        "UNT_Grade_Distribution_Request_2017-2018.csv",
        "7d11843323060e102c1b6b9480a0ebb40bb451cd85ab330895537ce4cccf09f3",
        "Actual Count",
        {"2017 Fall": "2017 Fall", "2018 Spring": "2018 Spring"},
    ),
    Release(
        "UNT_Grade_Distributions-Fall2018.csv",
        "dab03d4b4c72c1f78e602b4922289158625b8f795c986330e5ca3b90bc5e6ad7",
        "Count",
        {"1188": "2018 Fall"},
    ),
)

WORKBOOK = Release(
    "unt-2e79c251-2026-03-27-1.xlsx",
    "2114ed4a2fe77f344e775f6e8d24aad8dcc6ac8a526189102ba832143b249897",
    "Count ID",
    {
        f"1{year % 100}{digit}": f"{year} {season}"
        for year in (2023, 2024, 2025)
        for digit, season in ((1, "Spring"), (3, "Summer"), (8, "Fall"))
    },
    RECENT,
)
SELECTIONS = {"archive": RELEASES, "recent": (WORKBOOK,), "all": (*RELEASES, WORKBOOK)}


@dataclass(frozen=True)
class Distribution:
    period: str
    course: str
    session: str
    section: str
    instructor: str
    counts: dict[str, int]
    listed: int


def workbook_rows(data: bytes):
    book = load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
    try:
        if book.sheetnames != ["sheet1"]:
            raise ValueError("unexpected grade worksheets")
        rows = book.active.values
        columns = next(rows, ())
        expected = (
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
        if columns != expected:
            raise ValueError("unexpected grade columns")
        for line, cells in enumerate(rows, 2):
            row = dict(zip(columns, cells, strict=True))
            if any(type(row[k]) is not int for k in ("Tot Enrl", "Count ID")):
                raise ValueError(f"invalid grade counts on line {line}")
            for key in ("Name", "Grade"):
                if row[key] is None:
                    row[key] = ""
            for key in ("Term", "Session", "Subject", "Catalog", "Section", "Name", "Grade"):
                if not isinstance(row[key], str):
                    raise TypeError(f"invalid {key} on line {line}")
            yield line, row
    finally:
        book.close()


def grade_rows(release: Release, data: bytes):
    if release.filename.endswith(".xlsx"):
        # Only open the pinned workbook, even when called outside the CLI.
        if hashlib.sha256(data).hexdigest() != release.digest:
            raise ValueError(f"checksum mismatch for {release.filename}")
        yield from workbook_rows(data)
        return
    reader = csv.DictReader(io.StringIO(data.decode("mac_roman"), newline=""))
    fields = {
        "Term",
        "Session",
        "Subject",
        "Catalog",
        "Section",
        "Name",
        "Tot Enrl",
        "Grade",
        release.count_column,
    }
    if not fields.issubset(reader.fieldnames or []):
        raise ValueError("unexpected grade columns")
    for row in reader:
        yield reader.line_num, row


def parse(release: Release, data: bytes) -> tuple[list[Distribution], Counter]:
    # Each section's grade listings by instructor, and the first spelling of each name in
    # the file so that case variants share one label.
    groups, labels = defaultdict(lambda: defaultdict(list)), {}
    for line, row in grade_rows(release, data):
        term = release.terms.get(row["Term"])
        code = row["Subject"].strip().upper() + " " + row["Catalog"].strip().upper()
        if not term or not re.fullmatch(r"[A-Z]{2,8} [0-9]{1,6}[A-Z]?", code):
            raise ValueError(f"invalid term or course on line {line}")
        key = (term, code, row["Session"].strip(), row["Section"].strip())
        grade = row["Grade"].strip()
        if grade and not CODE.fullmatch(grade):
            raise ValueError(f"invalid grade code on line {line}")
        name = display_name(row["Name"])
        labels.setdefault(name.casefold(), name)
        groups[key][name.casefold()].append(
            (grade, int(row[release.count_column]), int(row["Tot Enrl"]))
        )
    results = []
    rejected = Counter()
    for key, listings in groups.items():
        # Team-taught sections repeat the full grade listing under each instructor.
        unique = {tuple(sorted(listing)) for listing in listings.values()}
        listing = next(iter(unique))
        counts = {grade: n for grade, n, _ in listing}
        if "" in listings or listings.keys() & PLACEHOLDERS:
            rejected["missing_instructor"] += 1
        elif len(unique) != 1:
            rejected["ambiguous_instructor"] += 1
        elif "" in counts:
            rejected["blank_grade"] += 1
        elif min(counts.values()) < 1:
            rejected["zero_count"] += 1
        elif len(counts) != len(listing):
            rejected["duplicate_grade"] += 1
        elif {total for *_, total in listing} != {sum(counts.values())}:
            rejected["enrollment_mismatch"] += 1
        elif sum(counts.values()) < 5:
            rejected["small_group"] += 1
        else:
            label = "; ".join(sorted((labels[n] for n in listings), key=str.casefold))
            results.append(Distribution(*key, label, counts, len(listings)))
    return results, rejected


def import_release(db: Connection, release: Release, data: bytes) -> dict:
    source = release.source
    records, rejected = parse(release, data)
    if not records:
        raise ValueError("no validated grade distributions")
    periods = defaultdict(lambda: {"sections": 0, "outcomes": 0})
    other = Counter()
    for d in records:
        periods[d.period]["sections"] += 1
        periods[d.period]["outcomes"] += sum(d.counts.values())
        other.update({grade: n for grade, n in d.counts.items() if grade not in GRADES})
    report = {
        "file": release.filename,
        "source": source.label,
        "url": source.url,
        "validated": len(records),
        "multiple_instructors": sum(d.listed > 1 for d in records),
        "excluded": dict(rejected),
        "other_codes": dict(sorted(other.items())),
        "periods": dict(periods),
    }
    log.info(
        "%s: %d sections accepted, %d excluded", release.filename, len(records), rejected.total()
    )
    semesters = sorted(set(release.terms.values()))
    with db.transaction():
        batch_id, _ = batch(
            db,
            source.id,
            source.label,
            "external",
            source.url,
            hashlib.sha256(f"{release.digest}:{RULES}".encode()).hexdigest(),
            date.today(),
            len(records),
        )
        # A batch from earlier rules may exist without rows after another batch replaced
        # it, so only stored rows that all came from this batch make the run a replay.
        own, other = db.execute(
            """SELECT count(*) FILTER (WHERE d.batch_id=%s), count(*) FILTER (WHERE d.batch_id<>%s)
            FROM distribution d JOIN import_batch b ON b.id=d.batch_id
            WHERE b.source_id=%s AND d.period=ANY(%s)""",
            (batch_id, batch_id, source.id, semesters),
        ).fetchone()
        if own == len(records) and not other:
            log.info("%s: already imported under the current rules", release.filename)
            return {**report, "imported": 0, "replaced": 0}
        replaced = db.execute(
            """DELETE FROM distribution d USING import_batch b
            WHERE b.id=d.batch_id AND b.source_id=%s AND d.period=ANY(%s)""",
            (source.id, semesters),
        ).rowcount
        ensure_courses(db, [d.course for d in records])
        copy_rows(
            db,
            """COPY distribution
          (batch_id,period,course_code,session,section_number,instructor_label,convention)
          FROM STDIN""",
            (
                (
                    batch_id,
                    d.period,
                    d.course,
                    d.session,
                    d.section,
                    d.instructor,
                    source.convention,
                )
                for d in records
            ),
        )
        ids = {
            tuple(row[1:]): row[0]
            for row in db.execute(
                """SELECT id,period,course_code,session,section_number FROM distribution
            WHERE batch_id=%s""",
                (batch_id,),
            )
        }
        copy_rows(
            db,
            "COPY grade_count FROM STDIN",
            (
                (ids[(r.period, r.course, r.session, r.section)], grade, count)
                for r in records
                for grade, count in r.counts.items()
            ),
        )
    log.info("%s: imported %d sections, replaced %d", release.filename, len(records), replaced)
    return {**report, "imported": len(records), "replaced": replaced}


def import_releases(db: Connection, files: list[tuple[Release, bytes]]) -> list[dict]:
    """Import every release in one transaction, so a failure keeps the earlier data."""
    with db.transaction():
        return [import_release(db, release, data) for release, data in files]
