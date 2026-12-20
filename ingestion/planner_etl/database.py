import hashlib
import logging
import os
from collections import defaultdict

import psycopg
from psycopg import Connection

from .catalog import Catalog

log = logging.getLogger(__name__)


def connect(**overrides) -> Connection:
    if url := os.getenv("DATABASE_URL"):
        return psycopg.connect(url, connect_timeout=5, **overrides)
    settings = {
        "host": os.getenv("DB_HOST", "127.0.0.1"),
        "port": int(os.getenv("DB_PORT", "5437")),
        "dbname": os.getenv("DB_NAME", "planner"),
        "user": os.getenv("DB_USER", "planner"),
        "password": os.getenv("POSTGRES_PASSWORD", "planner-local"),
        "connect_timeout": 5,
    }
    return psycopg.connect(**settings | overrides)


def copy_rows(db, statement, rows):
    with db.cursor().copy(statement) as writer:
        for row in rows:
            writer.write_row(row)


def batch(db, source, label, kind, url, checksum, collected, count) -> tuple[int, bool]:
    """Return the batch id for this source and checksum and whether it was just created."""
    db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (source,))
    db.execute(
        "INSERT INTO source VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
        (source, label, kind, url),
    )
    existing = db.execute("SELECT label,kind,url FROM source WHERE id=%s", (source,)).fetchone()
    given = {"label": label, "kind": kind, "url": url}
    if differ := [field for field, value in zip(given, existing) if value != given[field]]:
        raise ValueError(
            f"source {source} was first imported with a different {' and '.join(differ)}; "
            "keep its metadata or use a new source id"
        )
    result = db.execute(
        """INSERT INTO import_batch (source_id,checksum,collected_on,record_count)
        VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
        (source, checksum, collected, count),
    ).fetchone()
    if result:
        return result[0], True
    found = db.execute(
        "SELECT id FROM import_batch WHERE source_id=%s AND checksum=%s", (source, checksum)
    ).fetchone()
    return found[0], False


def ensure_courses(db: Connection, codes) -> None:
    db.execute(
        """INSERT INTO course
        SELECT code, split_part(code, ' ', 1), split_part(code, ' ', 2)
        FROM unnest(%s::text[]) code ORDER BY code ON CONFLICT DO NOTHING""",
        (sorted(set(codes)),),
    )


def stored_sections(db: Connection, term: str) -> dict[str, tuple]:
    meetings, staff = defaultdict(list), defaultdict(list)
    for number, *meeting in db.execute(
        """SELECT class_number,day,start_min,end_min,campus,room,starts,ends FROM meeting
        WHERE term_id=%s""",
        (term,),
    ):
        meetings[number].append(tuple(meeting))
    for number, instructor in db.execute(
        "SELECT class_number,instructor_id FROM section_instructor WHERE term_id=%s", (term,)
    ):
        staff[number].append(instructor)
    rows = db.execute(
        """SELECT class_number,course_code,section_number,component,mode,status,seats,capacity,
        timing,credits,credits_max FROM section JOIN offering USING (term_id,course_code)
        WHERE term_id=%s""",
        (term,),
    )
    return {n: (*row, sorted(meetings[n]), sorted(staff[n])) for n, *row in rows}


def compare(previous: dict[str, tuple], current: dict[str, tuple]) -> dict:
    kept = previous.keys() & current.keys()
    return {
        "added": len(current.keys() - kept),
        "removed": len(previous.keys() - kept),
        "changed": sum(previous[n] != current[n] for n in kept),
    }


def import_catalog(db: Connection, catalog: Catalog) -> dict:
    checksum = hashlib.sha256(catalog.model_dump_json().encode()).hexdigest()
    sections = [(c.code, s) for c in catalog.courses for s in c.sections]
    credits = {c.code: (c.credits, c.credits_max) for c in catalog.courses}
    report = catalog.summary()
    term = catalog.term
    with db.transaction():
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", ("term:" + term,))
        previous = db.execute(
            """SELECT b.source_id, b.collected_on, b.checksum FROM term t
            JOIN import_batch b ON b.id=t.batch_id WHERE t.id=%s""",
            (term,),
        ).fetchone()
        if previous and (previous[0] != catalog.source or previous[1] > catalog.collected):
            raise ValueError("term belongs to another source or a newer snapshot")
        if previous and previous[2] == checksum:
            log.info("Term %s already holds this snapshot", term)
            return {**report, "imported": 0, "duplicate": True}
        batch_id, _ = batch(
            db,
            catalog.source,
            catalog.label,
            catalog.kind,
            catalog.url,
            checksum,
            catalog.collected,
            len(sections),
        )
        changes = compare(
            stored_sections(db, term),
            {
                s.class_number: (
                    code,
                    s.number,
                    s.component,
                    s.mode,
                    s.status,
                    s.seats,
                    s.capacity,
                    s.timing,
                    *credits[code],
                    sorted(
                        (m.day, m.start, m.end, m.campus, m.room, m.starts, m.ends)
                        for m in s.meetings
                    ),
                    sorted(f"{catalog.source}:{i.id}" for i in s.instructors),
                )
                for code, s in sections
            },
        )

        db.execute("DELETE FROM term WHERE id=%s", (term,))
        db.execute(
            "INSERT INTO term VALUES (%s,%s,%s,%s,%s)",
            (term, catalog.term_label, catalog.starts, catalog.ends, batch_id),
        )
        ensure_courses(db, [c.code for c in catalog.courses])
        copy_rows(
            db,
            """COPY offering (term_id,course_code,title,credits,credits_max,description,
            prerequisites,corequisites) FROM STDIN""",
            (
                (
                    term,
                    c.code,
                    c.title,
                    c.credits,
                    c.credits_max,
                    c.description,
                    c.prerequisites,
                    c.corequisites,
                )
                for c in catalog.courses
            ),
        )
        copy_rows(
            db,
            "COPY section FROM STDIN",
            (
                (
                    term,
                    code,
                    s.class_number,
                    s.number,
                    s.component,
                    s.mode,
                    s.status,
                    s.seats,
                    s.capacity,
                    s.timing,
                )
                for code, s in sections
            ),
        )
        copy_rows(
            db,
            "COPY meeting FROM STDIN",
            (
                (term, s.class_number, m.day, m.start, m.end, m.campus, m.room, m.starts, m.ends)
                for _, s in sections
                for m in s.meetings
            ),
        )
        names = {f"{catalog.source}:{i.id}": i.name for _, s in sections for i in s.instructors}
        db.execute(
            """INSERT INTO instructor SELECT * FROM unnest(%s::text[], %s::text[])
            ON CONFLICT (id) DO UPDATE SET name = excluded.name""",
            (list(names), list(names.values())),
        )
        copy_rows(
            db,
            "COPY section_instructor FROM STDIN",
            (
                (term, s.class_number, f"{catalog.source}:{i.id}")
                for _, s in sections
                for i in s.instructors
            ),
        )
        copy_rows(
            db,
            "COPY option_member FROM STDIN",
            (
                (term, c.code, n, number)
                for c in catalog.courses
                for n, option in enumerate(c.options, 1)
                for number in option
            ),
        )
    log.info(
        "Term %s: imported %d sections (%d added, %d removed, %d with changed section fields, "
        "credits, meetings or instructor assignments)",
        term,
        len(sections),
        *changes.values(),
    )
    return {**report, "imported": len(sections), "duplicate": False, "changes": changes}
