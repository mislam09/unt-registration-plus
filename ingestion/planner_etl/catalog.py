import calendar
import itertools
import re
from collections import Counter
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
# Omitted when unset so snapshots without meeting dates keep their checksums.
MeetingDate = Annotated[date | None, Field(strict=True, exclude_if=lambda v: v is None)]
Credits = Annotated[Decimal, Field(ge=0, le=30, decimal_places=1)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


SUFFIXES = {"jr": "Jr", "sr": "Sr", "ii": "II", "iii": "III", "iv": "IV", "phd": "PhD"}
PLACEHOLDERS = {"staff", "tba", "tbd", "to be announced"}


def display_name(value: str) -> str:
    if value.isupper() or value.islower():
        value = re.sub(r"\b(?:Ii|Iii|Iv|Phd)\b", lambda m: SUFFIXES[m[0].casefold()], value.title())
    last, *rest = [" ".join(part.split()) for part in value.split(",")]
    suffixes = [part for part in rest if part.replace(".", "").casefold() in SUFFIXES]
    rest = [part for part in rest if part not in suffixes]
    if not rest:
        return ", ".join([last, *suffixes])
    if len(rest) == 1 and last and rest[0]:
        return ", ".join([f"{rest[0]} {last}", *suffixes])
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
    starts: MeetingDate = None
    ends: MeetingDate = None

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

    @field_validator("instructors")
    @classmethod
    def drop_placeholders(cls, value: list[Instructor]) -> list[Instructor]:
        return [i for i in value if i.name.casefold() not in PLACEHOLDERS]

    @model_validator(mode="after")
    def check_section(self) -> Self:
        number = self.class_number
        if self.seats is not None and self.capacity is not None and self.seats > self.capacity:
            raise ValueError(f"class {number}: seats exceed capacity")
        if self.status == "Open" and self.seats == 0:
            raise ValueError(f"class {number}: open section reports zero seats")
        if bool(self.meetings) != (self.timing == "scheduled"):
            raise ValueError(f"class {number}: timing disagrees with meeting list")
        if len({i.id for i in self.instructors}) != len(self.instructors):
            raise ValueError(f"class {number}: duplicate instructor")
        for m in self.meetings:
            if (m.starts is None) != (m.ends is None):
                raise ValueError(f"class {number}: meeting needs both dates or neither")
            if m.starts and m.starts > m.ends:
                raise ValueError(f"class {number}: meeting dates are reversed")
            # Comparing day counts instead of adding them cannot overflow near date.max.
            if m.starts and (m.ends - m.starts).days < (m.day - m.starts.isoweekday()) % 7:
                day = calendar.day_name[m.day - 1]
                raise ValueError(f"class {number}: meeting dates include no {day}")
        meetings = sorted(self.meetings, key=lambda m: (m.day, m.start))
        for a, b in itertools.pairwise(meetings):
            if a.day == b.day and b.start < a.end:
                raise ValueError(f"class {number}: section overlaps itself")
        return self


class Offering(Record):
    code: str = Field(pattern=r"^[A-Z]{2,8} [0-9]{1,6}[A-Z]?$")
    title: Text
    credits: Credits
    # The highest count for variable credits, whose lowest is credits. Omitted when fixed, like
    # meeting dates, so earlier snapshots keep their checksums.
    credits_max: Annotated[Credits | None, Field(exclude_if=lambda v: v is None)] = None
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
    def check_credits(self) -> Self:
        if self.credits_max == self.credits:
            self.credits_max = None
        elif self.credits_max is not None and self.credits_max < self.credits:
            raise ValueError(f"{self.code}: maximum credits must not be below the minimum")
        return self

    @model_validator(mode="after")
    def check_options(self) -> Self:
        numbers = Counter(s.class_number for s in self.sections)
        if repeated := sorted(n for n, k in numbers.items() if k > 1):
            raise ValueError(f"{self.code}: duplicate class number {', '.join(repeated)}")
        seen = set()
        for option in self.options:
            members = frozenset(option)
            if not members or len(members) != len(option) or members in seen:
                raise ValueError(f"{self.code}: empty or duplicate option or member {option}")
            seen.add(members)
        if unmatched := sorted(set().union(*seen) ^ numbers.keys()):
            raise ValueError(
                f"{self.code}: options and sections must reference the same classes, "
                f"unmatched {', '.join(unmatched)}"
            )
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
                    if names.setdefault(i.id, i.name).casefold() != i.name.casefold():
                        raise ValueError(f"inconsistent instructor id {i.id}")
                for m in s.meetings:
                    if m.starts and (m.starts < self.starts or m.ends > self.ends):
                        raise ValueError(f"class {s.class_number}: meeting runs outside the term")
                    if (m.starts, m.ends) == (self.starts, self.ends):
                        m.starts = m.ends = None
        return self

    def summary(self) -> dict:
        sections = [s for c in self.courses for s in c.sections]
        meetings = [m for s in sections for m in s.meetings]
        return {
            "term": self.term,
            "courses": len(self.courses),
            "sections": len(sections),
            "meetings": len(meetings),
            "instructors": len({i.id for s in sections for i in s.instructors}),
            "quality": {
                "sections_without_instructor": sum(not s.instructors for s in sections),
                "sections_without_seats": sum(s.seats is None for s in sections),
                "sections_with_unknown_timing": sum(s.timing == "unknown" for s in sections),
                "meetings_without_location": sum(not (m.campus or m.room) for m in meetings),
            },
        }
