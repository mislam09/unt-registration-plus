import pytest
from pydantic import ValidationError

from planner_etl.catalog import Catalog, Instructor, Meeting, Section, display_name
from planner_etl.demo import demo


def test_term_roundtrip():
    sample = demo()
    assert Catalog.model_validate_json(sample.model_dump_json()) == sample
    assert len(sample.courses) == 12
    assert sample.summary() == {
        "term": "demo-2027",
        "courses": 12,
        "sections": 35,
        "meetings": 60,
        "instructors": 9,
        "quality": {
            "sections_without_instructor": 1,
            "sections_without_seats": 0,
            "sections_with_unknown_timing": 1,
            "meetings_without_location": 0,
        },
    }


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Miller, Jane A.", "Jane A. Miller"),
        ("Jane   Miller", "Jane Miller"),
        ("García, María José", "María José García"),
        ("Smith, Jr., Pat", "Pat Smith, Jr."),
        ("Marlowe,PhD,Quentin D", "Quentin D Marlowe, PhD"),
        ("Miller, Jane, PhD", "Jane Miller, PhD"),
        ("Smith, Pat, Lee", "Smith, Pat, Lee"),
        ("Jane Miller, PhD", "Jane Miller, PhD"),
        ("Jane Miller, Ph.D.", "Jane Miller, Ph.D."),
        ("Miller Jr., Jane", "Jane Miller Jr."),
        ("MILLER, JANE", "Jane Miller"),
        ("SMITH III, JOHN", "John Smith III"),
        ("o'neil, mary-kate", "Mary-Kate O'Neil"),
        ("McDonald, Ian", "Ian McDonald"),
        ("Islam, Md", "Md Islam"),
    ],
)
def test_names(raw, expected):
    assert display_name(raw) == expected


def test_names_dont_determine_identity():
    assert Instructor(id="1", name="Smith, Lee") != Instructor(id="2", name="Lee Smith")


def test_placeholder_instructors_are_dropped():
    staff = [
        {"id": "s", "name": "Staff"},
        {"id": "t", "name": "TBA"},
        {"id": "r", "name": "Reed, Avery"},
    ]
    section = Section(
        class_number="1",
        number="001",
        component="Lecture",
        mode="Online",
        status="Unknown",
        timing="unknown",
        instructors=staff,
    )
    assert [i.id for i in section.instructors] == ["r"]


def test_instructor_case_variants_are_consistent():
    data = demo().model_dump()
    data["courses"][0]["sections"][0]["instructors"] = [{"id": "ar", "name": "Avery REED"}]
    data["courses"][1]["sections"][0]["instructors"] = [{"id": "ar", "name": "avery reed"}]
    Catalog.model_validate(data)


@pytest.mark.parametrize(
    ("mutation", "message"),
    [
        (lambda data: data["courses"][0]["sections"][0].update(seats=50), "class 11001: seats"),
        (
            lambda data: data["courses"][0]["sections"].append(data["courses"][0]["sections"][0]),
            "CSCE 1030: duplicate class number 11001",
        ),
        (lambda data: data["courses"][0]["options"].append(["99999"]), "unmatched 99999"),
    ],
)
def test_errors_identify_the_record(mutation, message):
    data = demo().model_dump()
    mutation(data)
    with pytest.raises(ValidationError, match=message):
        Catalog.model_validate(data)


@pytest.mark.parametrize("start,end", [(540, 540), (600, 540), (-5, 10), (1400, 1450)])
def test_invalid_intervals(start, end):
    with pytest.raises(ValidationError):
        Meeting(day=1, start=start, end=end)


@pytest.mark.parametrize(
    "mutation",
    [
        lambda data: data["courses"].append(data["courses"][0]),
        lambda data: data["courses"][0]["sections"].append(data["courses"][0]["sections"][0]),
        lambda data: data["courses"][0]["options"].append(["99999"]),
        lambda data: data["courses"][0]["options"].append(["11101", "11001"]),
        lambda data: data["courses"][0]["sections"][0].update(seats=50),
        lambda data: data["courses"][0]["sections"][0].update(meetings=[]),
        lambda data: data["courses"][0]["sections"][0].update(
            instructors=[{"id": "js", "name": "Mismatch"}]
        ),
    ],
)
def test_invalid_snapshot(mutation):
    data = demo().model_dump()
    mutation(data)
    with pytest.raises(ValidationError):
        Catalog.model_validate(data)
