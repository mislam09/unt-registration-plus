"""A term of fictional classes for local development and browser tests."""

import logging
from datetime import date

from psycopg import Connection

from .catalog import Catalog
from .database import import_catalog, remove_term

log = logging.getLogger(__name__)

# The year and the months match no semester, so no date reads as one of a real class.
STARTS, ENDS = date(3000, 7, 7), date(3000, 10, 31)

MAIN = "Denton"
PARK = "Discovery Park"
# Eight-week sessions with a week between them.
FIRST_HALF = (STARTS, date(3000, 8, 29))
SECOND_HALF = (date(3000, 9, 8), ENDS)
# The id of this term while it was named after a real semester and had that semester's dates.
EARLIER_TERM = "demo-2027"
PEOPLE = {
    "ar": "Avery Reed",
    "mc": "Mina Chen",
    "js": "Jordan Silva",
    "kn": "Kai Nguyen",
    "nb": "Noor Bennett",
    "ep": "Elliot Park",
    "ms": "Maya Shah",
    "tk": "Theo Kim",
    "al": "Alex Lin",
}


def section(
    number,
    section_no,
    staff,
    days="",
    start=0,
    duration=80,
    room=None,
    campus=MAIN,
    seats=12,
    component="Lecture",
    timing="scheduled",
    mode=None,
    dates=(None, None),
):
    minutes = start // 100 * 60 + start % 100
    starts, ends = dates
    return {
        "class_number": str(number),
        "number": section_no,
        "component": component,
        "mode": mode or ("Online" if timing == "async" else "In person"),
        "status": "Open" if seats else "Closed",
        "seats": seats,
        "capacity": 40,
        "timing": timing,
        "instructors": [{"id": key, "name": PEOPLE[key]} for key in staff.split()],
        "meetings": [
            {
                "day": int(day),
                "start": minutes,
                "end": minutes + duration,
                "room": room,
                "campus": campus,
                "starts": starts,
                "ends": ends,
            }
            for day in days
        ],
    }


def course(
    code,
    title,
    sections,
    *,
    description="",
    prerequisites="",
    corequisites="",
    options=None,
    credits=3,
    credits_max=None,
):
    return {
        "code": code,
        "title": title,
        "sections": sections,
        "credits": credits,
        "credits_max": credits_max,
        "description": description,
        "prerequisites": prerequisites,
        "corequisites": corequisites,
        "options": options or [[s["class_number"]] for s in sections],
    }


def demo() -> Catalog:
    courses = [
        course(
            "CSCE 1030",
            "Computer Science I",
            [
                section(11001, "001", "ar", "24", 930, 80, "E264", PARK),
                section(11002, "002", "mc", "135", 1000, 50, "B155", PARK, 5),
                section(11003, "003", "mc", timing="async"),
                section(11101, "301", "kn", "3", 1400, 110, "F218", PARK, 8, "Lab"),
                section(11102, "302", "js", "5", 1200, 110, "F243", PARK, 2, "Lab"),
                section(11103, "303", "kn", "2", 1400, 110, "F218", PARK, 0, "Lab"),
            ],
            options=[
                ["11001", "11101"],
                ["11001", "11102"],
                ["11002", "11102"],
                ["11002", "11103"],
                ["11003", "11101"],
            ],
            description="Design and test small programs using functions, control flow, arrays and files.",
            prerequisites="College algebra or equivalent preparation.",
            corequisites="Select one compatible lab with the lecture.",
        ),
        course(
            "MATH 1710",
            "Calculus I",
            [
                section(12001, "001", "ms", "135", 900, 50, "GAB 104"),
                section(12002, "002", "ep", "24", 1100, 80, "GAB 201"),
                section(12003, "003", "nb", "24", 1400, 80, "GAB 104"),
                section(12101, "201", "ms", "4", 1600, 50, "GAB 112", component="Recitation"),
                section(12102, "202", "ep", "3", 1200, 50, "GAB 112", component="Recitation"),
            ],
            credits=4,
            options=[["12001", "12101"], ["12002", "12102"], ["12003", "12102"]],
            description="Limits, derivatives, integrals and applications of single-variable calculus.",
            prerequisites="Precalculus or placement.",
            corequisites="One linked recitation.",
        ),
        course(
            "ENGL 1310",
            "College Writing I",
            [
                section(13001, "001", "js", "135", 1100, 50, "LANG 201"),
                section(13002, "002", "ar", "24", 1230, 80, "LANG 105"),
                section(13003, "003", "al", "13", 1530, 80, "LANG 209"),
                section(13004, "004", "nb", timing="async"),
            ],
            description="Practice academic writing, revision and source-based argument.",
        ),
        course(
            "HIST 2610",
            "United States History to 1865",
            [
                section(14001, "001", "tk", "24", 800, 80, "WH 121"),
                section(14002, "002", "nb", "13", 1400, 80, "WH 204"),
                section(14003, "003", "tk", "24", 1530, 80, "WH 121"),
            ],
        ),
        course(
            "BIOL 1710",
            "Biology for Science Majors I",
            [
                section(15001, "001", "ep ar", "135", 1300, 50, "LIFE A102"),
                section(15002, "002", "kn", "24", 930, 80, "LIFE A104"),
                section(15003, "003", "mc", "6", 900, 160, "LIFE A102"),
            ],
        ),
        course(
            "CSCE 1040",
            "Computer Science II",
            [
                section(16001, "001", "mc", "24", 1230, 80, "B155", PARK),
                section(16002, "002", "ar", "13", 1100, 80, "E264", PARK),
            ],
            prerequisites="Computer Science I.",
        ),
        course(
            "CSCE 2110",
            "Foundations of Data Structures",
            [
                section(17001, "001", "tk", "13", 1600, 80, "E264", PARK),
                section(17002, "002", "js", "24", 930, 80, "B155", PARK, 0),
            ],
        ),
        course(
            "ART 1300",
            "Art Appreciation",
            [
                section(18001, "001", "al", "13", 900, 80, "ART 201"),
                section(18002, "401", "", timing="unknown", mode="Online"),
            ],
        ),
        course(
            "PSYC 1630",
            "General Psychology",
            [
                section(19001, "001", "nb", "24", 1700, 80, "WH 101"),
                section(19002, "002", "ar", timing="async"),
                section(19003, "801", "ms", "13", 1300, 160, "WH 116", seats=6, dates=FIRST_HALF),
                section(19004, "802", "ms", "13", 1300, 160, "WH 116", seats=18, dates=SECOND_HALF),
            ],
        ),
        course(
            "ECON 1100",
            "Principles of Microeconomics",
            [
                section(20001, "001", "ms", "135", 1000, 50, "BLB 180"),
                section(20002, "002", "al", "24", 1400, 80, "BLB 115"),
            ],
        ),
        course(
            "PHYS 1710",
            "Mechanics",
            [
                section(21001, "001", "ep", "24", 1100, 80, "PHYS 101"),
                section(21002, "002", "kn", "13", 1230, 80, "PHYS 102"),
            ],
            credits_max=4,
        ),
        course(
            "TECM 2700",
            "Technical Writing",
            [
                section(22001, "001", "al", "2", 1800, 170, "AUD 112"),
                section(22002, "002", "js", "13", 1000, 80, None, mode="Hybrid"),
            ],
        ),
    ]
    return Catalog(
        source="demo",
        kind="synthetic",
        label="Synthetic catalog",
        collected="2026-12-19",
        term="demo",
        term_label="Demo term (fictional classes)",
        starts=STARTS,
        ends=ENDS,
        example={
            "courses": ["CSCE 1030", "MATH 1710", "ENGL 1310", "HIST 2610"],
            "pinned": ["11002", "13002"],
        },
        courses=courses,
    )


def import_demo(db: Connection) -> dict:
    """Import the demo and remove the term an earlier importer wrote for it, in one transaction.

    The report lists the removed term, so a database that never held one reports none.
    """
    data = demo()
    with db.transaction():
        removed = remove_term(db, EARLIER_TERM, data.source)
        report = import_catalog(db, data)
    if removed:
        log.info("Term %s: removed", EARLIER_TERM)
    return {**report, "removed_terms": [EARLIER_TERM] if removed else []}
