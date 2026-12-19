"""Reproducible local workload, using a disposable Compose database."""

import http.client
import json
import math
import os
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote, urlencode

import psycopg
from pydantic import ValidationError

from planner_etl.catalog import Catalog
from planner_etl.database import import_catalog

CLIENTS = 50
REQUESTS = 100
WORKLOADS = ("code", "subject_day_status", "title", "instructor_mode")
TERM = "benchmark"
SUBJECTS = [f"ZX{chr(65 + i // 26)}{chr(65 + i % 26)}" for i in range(40)]
CODES = [f"{subject} {1000 + i}" for subject in SUBJECTS for i in range(25)]
API_PORT = int(os.environ["API_PORT"])


def generate():
    courses = []
    for i, code in enumerate(CODES):
        sections = []
        for j in range(8):
            number = str(10000 + i * 8 + j)
            staff = (i * 7 + j) % 200
            start = 480 + ((i + j) % 12) * 45
            sections.append(
                {
                    "class_number": number,
                    "number": f"{j + 1:03}",
                    "component": "Lecture",
                    "mode": "In person",
                    "status": "Closed" if j == 7 else "Open",
                    "seats": 0 if j == 7 else 1 + j,
                    "capacity": 35,
                    "timing": "scheduled",
                    "instructors": [{"id": f"p{staff}", "name": f"Example {staff}, Instructor"}],
                    "meetings": [
                        {
                            "day": day,
                            "start": start,
                            "end": start + 75,
                            "campus": "Discovery Park" if (i + j) % 4 == 0 else "Denton",
                            "room": f"Room {i % 50}",
                        }
                        for day in ((1, 3) if j % 2 else (2, 4))
                    ],
                }
            )
        courses.append(
            {
                "code": code,
                "title": f"Synthetic course {i}",
                "credits": 3,
                "sections": sections,
                "options": [[s["class_number"]] for s in sections],
            }
        )
    return {
        "source": "benchmark",
        "kind": "benchmark",
        "label": "Synthetic load test",
        "collected": "2026-12-19",
        "term": TERM,
        "term_label": "Benchmark",
        "starts": "2027-01-11",
        "ends": "2027-05-07",
        "courses": courses,
    }


def ingest(db):
    raw = generate()
    start = time.perf_counter()
    data = Catalog.model_validate(raw)
    first = import_catalog(db, data)
    elapsed = time.perf_counter() - start
    replay = import_catalog(db, data)
    assert first["imported"] == 8000 and replay["imported"] == 0
    bad = []
    for field, invalid in (
        ("capacity", -1),
        ("meetings", []),
        ("class_number", "10001"),
    ):
        section = raw["courses"][0]["sections"][0]
        previous = section[field]
        section[field] = invalid
        try:
            Catalog.model_validate(raw)
        except ValidationError:
            bad.append(field)
        finally:
            section[field] = previous
    assert len(bad) == 3
    with db.transaction():
        verified = db.execute("""
            SELECT count(*) FROM instructor
            WHERE name = 'Instructor Example ' || split_part(id,':p',2)
            AND id LIKE 'benchmark:%'
        """).fetchone()[0]
        assert verified == 200
        rows = db.execute("""
            SELECT (SELECT count(*) FROM offering), (SELECT count(*) FROM section),
                   (SELECT count(*) FROM meeting), (SELECT count(*) FROM option_member)
        """).fetchone()
        assert rows == (1000, 8000, 16000, 8000)
        for table in (
            "section",
            "meeting",
            "offering",
            "option_member",
            "section_instructor",
        ):
            db.execute(psycopg.sql.SQL("ANALYZE {}").format(psycopg.sql.Identifier(table)))
    return {
        "courses": rows[0],
        "sections": rows[1],
        "meetings": rows[2],
        "validation_and_import_s": round(elapsed, 4),
        "sections_per_second": round(8000 / elapsed),
        "replay_inserts": replay["imported"],
        "verified_names": verified,
        "invalid_snapshots_rejected": bad,
    }


def explain(db, sequential):
    with db.transaction():
        if sequential:
            for feature in ("indexscan", "indexonlyscan", "bitmapscan"):
                db.execute(psycopg.sql.SQL("SET LOCAL enable_" + feature + "=off"))
        values = []
        for i in range(25):
            code = CODES[i * 31]
            row = db.execute(
                """
                EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
                SELECT * FROM section WHERE term_id=%s AND course_code=%s
                ORDER BY section_number,class_number
            """,
                (TERM, code),
            ).fetchone()[0][0]
            assert row["Plan"]["Actual Rows"] == 8
            if i >= 5:
                values.append(row["Execution Time"])
        return {
            "median_execution_ms": statistics.median(values),
            "last_plan": row["Plan"],
        }


def connection():
    return http.client.HTTPConnection("127.0.0.1", API_PORT, timeout=15)


def get(client, path):
    client.request("GET", "/api/v1/" + path)
    response = client.getresponse()
    body = response.read()
    if response.status != 200:
        raise RuntimeError(f"Unexpected HTTP status {response.status}")
    return json.loads(body)


def summarize(values):
    ordered = sorted(values)
    return {
        "samples": len(values),
        "median_ms": round(statistics.median(ordered), 3),
        "p95_ms": round(ordered[math.ceil(0.95 * len(ordered)) - 1], 3),
    }


def batch_comparison():
    client = connection()
    values = {"four_reads": [], "batch": []}
    try:
        for i in range(35):
            codes = CODES[i * 15 : i * 15 + 4]
            batch = "courses/batch?" + urlencode({"term": TERM, "codes": ",".join(codes)})
            paths = ["courses/" + quote(code) + "?term=" + TERM for code in codes]
            result = {}
            for mode in list(values) if i % 2 else list(reversed(values)):
                start = time.perf_counter()
                result[mode] = (
                    get(client, batch) if mode == "batch" else [get(client, p) for p in paths]
                )
                if i >= 5:
                    values[mode].append(1000 * (time.perf_counter() - start))
            assert result["batch"] == result["four_reads"]
    finally:
        client.close()
    return {k: summarize(v) for k, v in values.items()}


def workload():
    barrier = threading.Barrier(CLIENTS, timeout=30)

    def worker(n):
        client = connection()
        try:
            get(client, "health")
            elapsed = {name: [] for name in WORKLOADS}
            for j in range(-4, REQUESTS):
                if j == 0:
                    barrier.wait()
                    start = time.perf_counter()
                i = ((n * 20 + j % 20) * 17 + j // 20) % len(CODES)
                group = (n + j) % len(WORKLOADS)
                filters = [
                    {"q": CODES[i]},
                    {
                        "subject": SUBJECTS[i % len(SUBJECTS)],
                        "status": "Open",
                        "day": 2,
                    },
                    {"q": f"Synthetic course {i}"},
                    {"instructor": f"Example {i % 200}", "mode": "In person"},
                ][group]
                path = "courses?" + urlencode({"term": TERM, "limit": 12, **filters})
                begin = time.perf_counter()
                response = get(client, path)
                if j >= 0:
                    elapsed[WORKLOADS[group]].append(1000 * (time.perf_counter() - begin))
                assert 1 <= len(response["items"]) <= 12 and all(
                    c["matches"] for c in response["items"]
                )
            return start, time.perf_counter(), elapsed
        finally:
            client.close()

    with ThreadPoolExecutor(max_workers=CLIENTS) as pool:
        runs = list(pool.map(worker, range(CLIENTS)))
    seconds = max(r[1] for r in runs) - min(r[0] for r in runs)
    groups = {key: [v for _, _, samples in runs for v in samples[key]] for key in WORKLOADS}
    values = [v for group in groups.values() for v in group]
    assert len(values) == CLIENTS * REQUESTS
    return {
        "clients": CLIENTS,
        "by_filter": {key: summarize(samples) for key, samples in groups.items()},
        "requests_per_second": round(len(values) / seconds, 2),
        "duration_s": round(seconds, 3),
        **summarize(values),
    }


def main():
    if not __debug__:
        raise SystemExit("Benchmark assertions must be enabled")
    with psycopg.connect(
        host="127.0.0.1",
        port=os.environ["DB_PORT"],
        dbname="planner",
        user="planner",
        password=os.environ["POSTGRES_PASSWORD"],
        autocommit=True,
        prepare_threshold=None,
    ) as db:
        if db.execute("select count(*) from term").fetchone()[0]:
            raise SystemExit("Use the disposable benchmark stack")
        results = {
            "ingestion": ingest(db),
            "database": {
                "sequential": explain(db, True),
                "default": explain(db, False),
            },
        }
    results["detail"] = batch_comparison()
    results["search"] = workload()
    output = json.dumps(results, indent=2, sort_keys=True) + "\n"
    print(output)
    Path(__file__).with_name("catalog-results.json").write_text(output)


if __name__ == "__main__":
    main()
