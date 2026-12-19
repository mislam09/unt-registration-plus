import hashlib
import os

import psycopg
from psycopg import Connection

from .catalog import Catalog


def connect() -> Connection:
    if url := os.getenv("DATABASE_URL"):
        return psycopg.connect(url, connect_timeout=5)
    return psycopg.connect(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "5437")),
        dbname=os.getenv("DB_NAME", "planner"),
        user=os.getenv("DB_USER", "planner"),
        password=os.getenv("POSTGRES_PASSWORD", "planner-local"),
        connect_timeout=5,
    )


def copy_rows(db, statement, rows):
    with db.cursor().copy(statement) as writer:
        for row in rows:
            writer.write_row(row)


def batch(db, source, label, kind, url, checksum, collected, count):
    db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (source,))
    db.execute(
        "INSERT INTO source VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
        (source, label, kind, url),
    )
    existing = db.execute("SELECT label,kind,url FROM source WHERE id=%s", (source,)).fetchone()
    if existing != (label, kind, url):
        raise ValueError("source metadata conflict")
    result = db.execute(
        """INSERT INTO import_batch (source_id,checksum,collected_on,record_count)
        VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
        (source, checksum, collected, count),
    ).fetchone()
    return result[0] if result else None


def ensure_courses(db: Connection, codes) -> None:
    db.execute(
        """INSERT INTO course
        SELECT code, split_part(code, ' ', 1), split_part(code, ' ', 2)
        FROM unnest(%s::text[]) code ORDER BY code ON CONFLICT DO NOTHING""",
        (sorted(set(codes)),),
    )


def import_catalog(db: Connection, catalog: Catalog) -> dict:
    checksum = hashlib.sha256(catalog.model_dump_json().encode()).hexdigest()
    sections = [(c.code, s) for c in catalog.courses for s in c.sections]
    report = {"term": catalog.term, "courses": len(catalog.courses), "sections": len(sections)}
    term = catalog.term
    with db.transaction():
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", ("term:" + term,))
        previous = db.execute(
            """SELECT b.source_id, b.collected_on FROM term t
            JOIN import_batch b ON b.id=t.batch_id WHERE t.id=%s""",
            (term,),
        ).fetchone()
        if previous and (previous[0] != catalog.source or previous[1] > catalog.collected):
            raise ValueError("term belongs to another source or a newer snapshot")
        batch_id = batch(
            db,
            catalog.source,
            catalog.label,
            catalog.kind,
            catalog.url,
            checksum,
            catalog.collected,
            len(sections),
        )
        if batch_id is None:
            return {**report, "imported": 0, "duplicate": True}

        db.execute("DELETE FROM term WHERE id=%s", (term,))
        db.execute(
            "INSERT INTO term VALUES (%s,%s,%s,%s,%s)",
            (term, catalog.term_label, catalog.starts, catalog.ends, batch_id),
        )
        ensure_courses(db, [c.code for c in catalog.courses])
        copy_rows(
            db,
            "COPY offering FROM STDIN",
            (
                (term, c.code, c.title, c.credits, c.description, c.prerequisites, c.corequisites)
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
                (term, s.class_number, m.day, m.start, m.end, m.campus, m.room)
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
    return {**report, "imported": len(sections), "duplicate": False}
