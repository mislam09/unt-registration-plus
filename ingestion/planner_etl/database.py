import hashlib
import logging
import os
from collections import defaultdict
from collections.abc import Iterable

import psycopg
from psycopg import Connection

from .catalog import Catalog, Instructor, Section

log = logging.getLogger(__name__)

CONNECT_SECONDS = 5


def connect(**overrides) -> Connection:
    if url := os.getenv("DATABASE_URL"):
        return psycopg.connect(url, connect_timeout=CONNECT_SECONDS, **overrides)
    settings = {
        "host": os.getenv("DB_HOST", "127.0.0.1"),
        "port": int(os.getenv("DB_PORT", "5437")),
        "dbname": os.getenv("DB_NAME", "planner"),
        "user": os.getenv("DB_USER", "planner"),
        "password": os.getenv("POSTGRES_PASSWORD", "planner-local"),
        "connect_timeout": CONNECT_SECONDS,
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


def in_order(meetings: Iterable[tuple]) -> list[tuple]:
    """The meetings in one order. Two at the same time can have a room and none, which do not compare."""
    return sorted(meetings, key=repr)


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
        timing,starts,ends,credits,credits_max FROM section JOIN offering USING (term_id,course_code)
        LEFT JOIN section_dates USING (term_id,class_number) WHERE term_id=%s""",
        (term,),
    )
    return {n: (*row, in_order(meetings[n]), sorted(staff[n])) for n, *row in rows}


def compare(previous: dict[str, tuple], current: dict[str, tuple]) -> dict:
    kept = previous.keys() & current.keys()
    return {
        "added": len(current.keys() - kept),
        "removed": len(previous.keys() - kept),
        "changed": sum(previous[n] != current[n] for n in kept),
    }


Sections = list[tuple[str, Section]]


def import_catalog(db: Connection, catalog: Catalog) -> dict:
    """Replace the catalog's term with this snapshot in one transaction.

    A replay of the snapshot the term already holds changes nothing. The report counts the
    sections added, removed or changed since the term's previous snapshot.
    """
    checksum = hashlib.sha256(catalog.model_dump_json().encode()).hexdigest()
    sections = [(c.code, s) for c in catalog.courses for s in c.sections]
    report = catalog.summary()
    term = catalog.term
    with db.transaction():
        lock_term(db, term)
        if holds_snapshot(db, catalog, checksum):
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
        changes = compare(stored_sections(db, term), snapshot_sections(catalog, sections))
        replace_term(db, catalog, batch_id)
        write_offerings(db, catalog)
        write_sections(db, term, sections)
        write_instructors(db, catalog, sections)
        write_options(db, catalog)
    log.info(
        "Term %s: imported %d sections (%d added, %d removed, %d with changed section fields, "
        "credits, meetings or instructor assignments)",
        term,
        len(sections),
        *changes.values(),
    )
    return {**report, "imported": len(sections), "duplicate": False, "changes": changes}


def lock_term(db: Connection, term: str) -> None:
    """Hold the term's lock until the transaction ends, so imports of one term run in turn."""
    db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", ("term:" + term,))


def holds_snapshot(db: Connection, catalog: Catalog, checksum: str) -> bool:
    """Whether the term already holds this snapshot.

    Raises ValueError if the term belongs to another source or holds a snapshot collected
    after this one.
    """
    previous = db.execute(
        """SELECT b.source_id, b.collected_on, b.checksum FROM term t
        JOIN import_batch b ON b.id=t.batch_id WHERE t.id=%s""",
        (catalog.term,),
    ).fetchone()
    if previous and (previous[0] != catalog.source or previous[1] > catalog.collected):
        raise ValueError("term belongs to another source or a newer snapshot")
    return bool(previous) and previous[2] == checksum


def instructor_id(catalog: Catalog, instructor: Instructor) -> str:
    """Instructor IDs are scoped to their source."""
    return f"{catalog.source}:{instructor.id}"


def snapshot_sections(catalog: Catalog, sections: Sections) -> dict[str, tuple]:
    """The snapshot's sections in the form that stored_sections reads them back."""
    credits = {c.code: (c.credits, c.credits_max) for c in catalog.courses}
    return {
        s.class_number: (
            code,
            s.number,
            s.component,
            s.mode,
            s.status,
            s.seats,
            s.capacity,
            s.timing,
            s.starts,
            s.ends,
            *credits[code],
            in_order(
                (m.day, m.start, m.end, m.campus, m.room, m.starts, m.ends) for m in s.meetings
            ),
            sorted(instructor_id(catalog, i) for i in s.instructors),
        )
        for code, s in sections
    }


def replace_term(db: Connection, catalog: Catalog, batch_id: int) -> None:
    """Delete the term, and with it every row of its previous snapshot, and insert it anew."""
    db.execute("DELETE FROM term WHERE id=%s", (catalog.term,))
    example = catalog.example
    db.execute(
        """INSERT INTO term (id,label,starts,ends,batch_id,scope,example_codes,example_pinned)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            catalog.term,
            catalog.term_label,
            catalog.starts,
            catalog.ends,
            batch_id,
            catalog.scope,
            example and example.courses,
            example and example.pinned,
        ),
    )


def remove_term(db: Connection, term: str, source: str | None = None) -> bool:
    """Delete a term with every row of its snapshot, if this source published it when one is given.

    Say whether it was there.
    """
    lock_term(db, term)
    removed = db.execute(
        """DELETE FROM term t USING import_batch b
        WHERE b.id=t.batch_id AND t.id=%s AND b.source_id=coalesce(%s,b.source_id)""",
        (term, source),
    ).rowcount
    return bool(removed)


def remove_catalog(db: Connection, term: str) -> dict:
    """Delete a term with its snapshot, or raise ValueError when there is no such term."""
    with db.transaction():
        lock_term(db, term)
        query = "SELECT count(*) FROM section WHERE term_id=%s"
        sections = db.execute(query, (term,)).fetchone()[0]
        if not remove_term(db, term):
            terms = [row[0] for row in db.execute("SELECT id FROM term ORDER BY id")]
            raise ValueError(
                f"no term {term} in the database, which has {', '.join(terms) or 'none'}"
            )
    log.info("Term %s: removed with its %d sections", term, sections)
    return {"term": term, "sections": sections}


def write_offerings(db: Connection, catalog: Catalog) -> None:
    ensure_courses(db, [c.code for c in catalog.courses])
    copy_rows(
        db,
        """COPY offering (term_id,course_code,title,credits,credits_max,description,
        prerequisites,corequisites) FROM STDIN""",
        (
            (
                catalog.term,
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


def write_sections(db: Connection, term: str, sections: Sections) -> None:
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
        "COPY section_dates FROM STDIN",
        ((term, s.class_number, s.starts, s.ends) for _, s in sections if s.starts),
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


def write_instructors(db: Connection, catalog: Catalog, sections: Sections) -> None:
    """Upsert the instructors, whose latest name wins across terms, and assign them."""
    names = {instructor_id(catalog, i): i.name for _, s in sections for i in s.instructors}
    db.execute(
        """INSERT INTO instructor SELECT * FROM unnest(%s::text[], %s::text[])
        ON CONFLICT (id) DO UPDATE SET name = excluded.name""",
        (list(names), list(names.values())),
    )
    copy_rows(
        db,
        "COPY section_instructor FROM STDIN",
        (
            (catalog.term, s.class_number, instructor_id(catalog, i))
            for _, s in sections
            for i in s.instructors
        ),
    )


def write_options(db: Connection, catalog: Catalog) -> None:
    copy_rows(
        db,
        "COPY option_member FROM STDIN",
        (
            (catalog.term, c.code, n, number)
            for c in catalog.courses
            for n, option in enumerate(c.options, 1)
            for number in option
        ),
    )
