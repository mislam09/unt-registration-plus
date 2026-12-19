import itertools
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Identifier = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
ClassNumber = Annotated[str, StringConstraints(pattern=r"^\d{1,8}$")]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def display_name(value: str) -> str:
    parts = [" ".join(part.split()) for part in value.split(",")]
    if len(parts) == 2 and all(parts):
        return f"{parts[1]} {parts[0]}"
    return " ".join(value.split())


class Instructor(Record):
    id: Identifier
    name: Text

    @field_validator("name")
    @classmethod
    def normalize(cls, value: str) -> str:
        return display_name(value)


class Meeting(Record):
    day: int = Field(ge=1, le=7, strict=True)
    start: int = Field(ge=0, lt=1440, strict=True)
    end: int = Field(gt=0, le=1440, strict=True)
    campus: Text | None = None
    room: Text | None = None

    @model_validator(mode="after")
    def check_interval(self) -> Self:
        if self.start >= self.end:
            raise ValueError("meeting must end after it starts")
        return self


class Section(Record):
    class_number: ClassNumber
    number: Text
    component: Text
    mode: Text
    status: Literal["Open", "Closed", "Waitlist", "Unknown"]
    seats: int | None = Field(default=None, ge=0, strict=True)
    capacity: int | None = Field(default=None, ge=0, strict=True)
    timing: Literal["scheduled", "async", "unknown"]
    meetings: list[Meeting] = Field(default_factory=list, max_length=32)
    instructors: list[Instructor] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def check_section(self) -> Self:
        if self.seats is not None and self.capacity is not None and self.seats > self.capacity:
            raise ValueError("seats exceed capacity")
        if self.status == "Open" and self.seats == 0:
            raise ValueError("open section reports zero seats")
        if bool(self.meetings) != (self.timing == "scheduled"):
            raise ValueError("timing disagrees with meeting list")
        if len({i.id for i in self.instructors}) != len(self.instructors):
            raise ValueError("duplicate instructor")
        meetings = sorted(self.meetings, key=lambda m: (m.day, m.start))
        for a, b in itertools.pairwise(meetings):
            if a.day == b.day and b.start < a.end:
                raise ValueError("section overlaps itself")
        return self


class Offering(Record):
    code: str = Field(pattern=r"^[A-Z]{2,8} [0-9]{1,6}[A-Z]?$")
    title: Text
    credits: Decimal = Field(ge=0, le=30, decimal_places=1)
    description: str = ""
    prerequisites: str = ""
    corequisites: str = ""
    sections: list[Section] = Field(min_length=1)
    options: list[list[ClassNumber]] = Field(min_length=1)

    @field_validator("code", mode="before")
    @classmethod
    def normalize(cls, value: str) -> str:
        return " ".join(value.upper().split()) if isinstance(value, str) else value

    @model_validator(mode="after")
    def check_options(self) -> Self:
        ids = {s.class_number for s in self.sections}
        if len(ids) != len(self.sections):
            raise ValueError("duplicate class number")
        seen = set()
        for option in self.options:
            members = frozenset(option)
            if not members or len(members) != len(option) or members in seen:
                raise ValueError("empty or duplicate option or member")
            seen.add(members)
        if set().union(*seen) != ids:
            raise ValueError("options and sections must reference the same classes")
        return self


class Catalog(Record):
    source: Identifier
    label: Text
    kind: Literal["official", "external", "synthetic", "benchmark"]
    url: str | None = Field(default=None, pattern=r"^https://")
    collected: date
    term: Identifier
    term_label: Text
    starts: date
    ends: date
    courses: list[Offering] = Field(min_length=1)

    @model_validator(mode="after")
    def check_snapshot(self) -> Self:
        if self.ends < self.starts:
            raise ValueError("invalid term bounds")
        if self.kind in ("official", "external") and not self.url:
            raise ValueError("provide the approved data source URL")
        names: dict[str, str] = {}
        classes = set()
        codes = set()
        for course in self.courses:
            if course.code in codes:
                raise ValueError(f"duplicate course {course.code}")
            codes.add(course.code)
            for s in course.sections:
                if s.class_number in classes:
                    raise ValueError(f"class number collision {s.class_number}")
                classes.add(s.class_number)
                for i in s.instructors:
                    if names.setdefault(i.id, i.name) != i.name:
                        raise ValueError(f"inconsistent instructor id {i.id}")
        return self
