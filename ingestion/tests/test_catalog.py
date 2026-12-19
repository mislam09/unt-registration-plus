import pytest
from pydantic import ValidationError

from planner_etl.catalog import Catalog, Instructor, Meeting, display_name
from planner_etl.demo import demo


def test_term_roundtrip():
    sample = demo()
    assert Catalog.model_validate_json(sample.model_dump_json()) == sample
    assert len(sample.courses) == 12


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Miller, Jane A.", "Jane A. Miller"),
        ("Jane   Miller", "Jane Miller"),
        ("García, María José", "María José García"),
        ("Smith, Jr., Pat", "Smith, Jr., Pat"),
    ],
)
def test_names(raw, expected):
    assert display_name(raw) == expected


def test_names_dont_determine_identity():
    assert Instructor(id="1", name="Smith, Lee") != Instructor(id="2", name="Lee Smith")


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
