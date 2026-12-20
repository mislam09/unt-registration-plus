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

from psycopg import Connection

from .catalog import PLACEHOLDERS, display_name
from .database import batch, copy_rows, ensure_courses

log = logging.getLogger(__name__)
# Hashed into each batch checksum. Bump it when the cohort or name rules change so that a
# rerun replaces the distributions built under the earlier rules.
RULES = "3"
REVISION = "83dfcbae8a8fd0810584264149ebf99a22f258a7"
REPOSITORY = "jeffw16/unt-grade-distributions"
SOURCE = "unt-grade-distributions"
GRADES = {"A", "B", "C", "D", "F", "I", "W", "WF", "P", "NP", "PR", "NPR", "Z"}


@dataclass(frozen=True)
class Release:
    filename: str
    digest: str
    count_column: str
    terms: dict[str, str]

    def fetch(self, directory: Path | None) -> bytes:
        if directory:
            log.info("Reading %s from %s", self.filename, directory)
            data = (directory / self.filename).read_bytes()
        else:
            url = (
                f"https://raw.githubusercontent.com/{REPOSITORY}/{REVISION}/static/{self.filename}"
            )
            log.info("Downloading %s", url)
            with urlopen(url, timeout=45) as response:
                data = response.read(5_000_000)
        if hashlib.sha256(data).hexdigest() != self.digest:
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


@dataclass(frozen=True)
class Distribution:
    period: str
    course: str
    session: str
    section: str
    instructor: str
    counts: dict[str, int]
    listed: int


def parse(release: Release, data: bytes) -> tuple[list[Distribution], Counter]:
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
    # Each section's grade listings by instructor, and the first spelling of each name in
    # the file so that case variants share one label.
    groups, labels = defaultdict(lambda: defaultdict(list)), {}
    for row in reader:
        term = release.terms.get(row["Term"])
        code = row["Subject"].strip().upper() + " " + row["Catalog"].strip().upper()
        if not term or not re.fullmatch(r"[A-Z]{2,8} [0-9]{1,6}[A-Z]?", code):
            raise ValueError(f"invalid term or course on line {reader.line_num}")
        key = (term, code, row["Session"].strip(), row["Section"].strip())
        name = display_name(row["Name"])
        labels.setdefault(name.casefold(), name)
        groups[key][name.casefold()].append(
            (row["Grade"].strip(), int(row[release.count_column]), int(row["Tot Enrl"]))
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
        elif not counts.keys() <= GRADES or min(counts.values()) < 1:
            rejected["missing_or_unrecognized_grade"] += 1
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
    records, rejected = parse(release, data)
    if not records:
        raise ValueError("no validated grade distributions")
    periods = defaultdict(lambda: {"sections": 0, "outcomes": 0})
    for d in records:
        periods[d.period]["sections"] += 1
        periods[d.period]["outcomes"] += sum(d.counts.values())
    report = {
        "file": release.filename,
        "validated": len(records),
        "multiple_instructors": sum(d.listed > 1 for d in records),
        "excluded": dict(rejected),
        "periods": dict(periods),
    }
    log.info(
        "%s: %d sections accepted, %d excluded", release.filename, len(records), rejected.total()
    )
    semesters = sorted(set(release.terms.values()))
    with db.transaction():
        batch_id, _ = batch(
            db,
            SOURCE,
            "UNT Grade Distributions",
            "external",
            f"https://github.com/{REPOSITORY}/tree/{REVISION}/static",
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
            (batch_id, batch_id, SOURCE, semesters),
        ).fetchone()
        if own == len(records) and not other:
            log.info("%s: already imported under the current rules", release.filename)
            return {**report, "imported": 0, "replaced": 0}
        replaced = db.execute(
            """DELETE FROM distribution d USING import_batch b
            WHERE b.id=d.batch_id AND b.source_id=%s AND d.period=ANY(%s)""",
            (SOURCE, semesters),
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
                    "UNT historical transcript codes",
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
