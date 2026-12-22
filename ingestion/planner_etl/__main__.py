import argparse
import json
import logging
import os
import sys
import time
from pathlib import Path

import psycopg
from pydantic import ValidationError

from .catalog import Catalog
from .database import CONNECT_SECONDS, connect, import_catalog, remove_catalog
from .demo import demo, import_demo
from .grades import SELECTIONS, import_releases

# The snapshots in the repository. The importer's image holds a copy.
CATALOGS = Path(__file__).parents[1] / "catalogs"


def snapshot(name: str) -> Path:
    """The snapshot file at this path, or else the published one with this name."""
    path = Path(name)
    if path.is_file():
        return path
    published = {file.stem: file for file in sorted(CATALOGS.glob("*.json"))}
    if name not in published:
        raise ValueError(
            f"{name} is neither a file nor a published catalog ({', '.join(published) or 'none'})"
        )
    return published[name]


def main():
    parser = argparse.ArgumentParser(description="Validate and import course data")
    command = parser.add_subparsers(dest="command", required=True)
    command.add_parser("demo")
    grades = command.add_parser("grades")
    grades.add_argument("--directory", type=Path, help="read the pinned files locally")
    grades.add_argument(
        "--release",
        choices=SELECTIONS,
        default="archive",
        help="archive (2017–18, default), recent (2023–25) or all",
    )
    catalog = command.add_parser("catalog")
    catalog.add_argument("name", help="a snapshot file, or a published catalog such as spring-2027")
    catalog.add_argument("--validate-only", action="store_true")
    remove = command.add_parser("remove", help="delete a term with its snapshot")
    remove.add_argument("term", help="the term's id, such as demo")
    command.add_parser("example")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stderr)
    started = time.perf_counter()
    if args.command == "grades":
        files = [(release, release.fetch(args.directory)) for release in SELECTIONS[args.release]]
        with connect() as db:
            reports = import_releases(db, files)
        print(json.dumps({"releases": reports, "seconds": round(time.perf_counter() - started, 3)}))
        return
    if args.command == "example":
        print(demo().model_dump_json(indent=2))
        return
    if args.command == "catalog":
        data = Catalog.model_validate_json(snapshot(args.name).read_bytes())
        if args.validate_only:
            print(json.dumps({"valid": True, **data.summary()}))
            return
        with connect() as db:
            result = import_catalog(db, data)
    elif args.command == "remove":
        with connect() as db:
            result = remove_catalog(db, args.term)
    else:
        with connect() as db:
            result = import_demo(db)
    print(json.dumps({**result, "seconds": round(time.perf_counter() - started, 3)}))


def reason(error: psycopg.Error) -> str:
    """What the server, or the library that could not reach it, gave as the cause.

    The library quotes settings that it cannot use. From a malformed URL these can include the
    password, so such a message is replaced by one that quotes nothing.
    """
    if error.diag.message_primary:
        return error.diag.message_primary
    if isinstance(error, psycopg.errors.ConnectionTimeout):
        return f"the server did not answer within {CONNECT_SECONDS} seconds"
    message = str(error)
    from_url = os.getenv("DATABASE_URL") or "://" in message
    if message and (message.startswith("connection failed: ") or not from_url):
        first = message.splitlines()[0]
        return first.removeprefix("connection failed: ").removeprefix("connection is bad: ")
    if message.startswith("failed to resolve host "):
        return "the host name did not resolve"
    if isinstance(error, psycopg.ProgrammingError) or message.startswith(
        "connection is bad: invalid "
    ):
        return "the connection settings are invalid"
    return "check the database settings, the service and the schema"


if __name__ == "__main__":
    try:
        main()
    except ValidationError as error:
        issues = error.errors(include_input=False)
        for issue in issues[:10]:
            print(".".join(map(str, issue["loc"])), issue["msg"], file=sys.stderr)
        sys.exit(
            f"Validation failed: {len(issues)} total" + (", 10 shown" if len(issues) > 10 else "")
        )
    except psycopg.Error as error:
        sys.exit(f"Database import failed ({error.sqlstate or 'connection'}): {reason(error)}")
    except (ValueError, OSError) as error:
        sys.exit(str(error))
