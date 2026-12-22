import calendar
import itertools
import re
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Identifier = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
ClassNumber = Annotated[str, StringConstraints(pattern=r"^\d{1,8}$")]
CourseCode = Annotated[
    str,
    BeforeValidator(lambda v: " ".join(v.upper().split()) if isinstance(v, str) else v),
    StringConstraints(pattern=r"^[A-Z]{2,8} [0-9]{1,6}[A-Z]?$"),
]
# Fields added since the first snapshots are omitted when unset, so that those keep their checksums.
OMITTED = Field(exclude_if=lambda v: v is None)
PartDate = Annotated[date | None, Field(strict=True), OMITTED]
Credits = Annotated[Decimal, Field(ge=0, le=30, decimal_places=1)]
# How far a class may lie outside its term's dates. UNT lists its winter session, which starts four
# weeks before the regular session, under the spring term.
MARGIN = timedelta(days=45)


def holds_weekday(day: int, starts: date, ends: date) -> bool:
    """Whether the ISO weekday falls within these inclusive dates."""
    # Comparing day counts instead of adding them cannot overflow near date.max.
    return (ends - starts).days >= (day - starts.isoweekday()) % 7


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
    starts: PartDate = None
    ends: PartDate = None

    @model_validator(mode="after")
    def check_interval(self) -> Self:
        if self.start >= self.end:
            raise ValueError("meeting must end after it starts")
        return self

    def shares_date(self, other: Self) -> bool:
        """Whether both are held on some date, for two meetings of one weekday."""
        if not (self.starts and other.starts):
            return True
        return holds_weekday(self.day, max(self.starts, other.starts), min(self.ends, other.ends))


class Section(Record):
    class_number: ClassNumber
    number: Text
    component: Text
    mode: Text
    status: Literal["Open", "Closed", "Waitlist", "Unknown"]
    seats: int | None = Field(default=None, ge=0, strict=True)
    capacity: int | None = Field(default=None, ge=0, strict=True)
    timing: Literal["scheduled", "async", "arranged", "unknown"]
    # The dates of a section held during part of the term, which one without meetings can have too.
    starts: PartDate = None
    ends: PartDate = None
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
        for name, part in [("section", self), *(("meeting", m) for m in self.meetings)]:
            if (part.starts is None) != (part.ends is None):
                raise ValueError(f"class {number}: {name} needs both dates or neither")
            if part.starts and part.starts > part.ends:
                raise ValueError(f"class {number}: {name} dates are reversed")
        for m in self.meetings:
            if self.starts and not m.starts:
                m.starts, m.ends = self.starts, self.ends
            if self.starts and (m.starts < self.starts or m.ends > self.ends):
                raise ValueError(f"class {number}: meeting runs outside the section's dates")
            if m.starts and not holds_weekday(m.day, m.starts, m.ends):
                day = calendar.day_name[m.day - 1]
                raise ValueError(f"class {number}: meeting dates include no {day}")
        for a, b in itertools.combinations(self.meetings, 2):
            if a.day == b.day and a.start < b.end and b.start < a.end and a.shares_date(b):
                raise ValueError(f"class {number}: section overlaps itself")
        return self


class Offering(Record):
    code: CourseCode
    title: Text
    credits: Credits
    # The highest count for variable credits, whose lowest is credits.
    credits_max: Annotated[Credits | None, OMITTED] = None
    description: str = ""
    prerequisites: str = ""
    corequisites: str = ""
    sections: list[Section] = Field(min_length=1)
    options: list[list[ClassNumber]] = Field(min_length=1)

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


class Example(Record):
    """The schedule that a planner shows to someone who has not chosen courses yet."""

    # The scheduler takes at most ten courses.
    courses: list[CourseCode] = Field(min_length=1, max_length=10)
    pinned: list[ClassNumber] = Field(default_factory=list)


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
    # What the snapshot covers, such as "UNT's 200 most-taken undergraduate courses".
    scope: Annotated[Text | None, OMITTED] = None
    example: Annotated[Example | None, OMITTED] = None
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
                for part in (s, *s.meetings):
                    # Comparing differences instead of moving the bounds cannot overflow.
                    if (
                        part.starts
                        and max(self.starts - part.starts, part.ends - self.ends) > MARGIN
                    ):
                        raise ValueError(
                            f"class {s.class_number}: dates more than {MARGIN.days} days outside the term"
                        )
                    if (part.starts, part.ends) == (self.starts, self.ends):
                        part.starts = part.ends = None
                # The planner tells a class outside the term by the dates of its section.
                if not s.starts and s.meetings and all(m.starts for m in s.meetings):
                    starts = min(m.starts for m in s.meetings)
                    ends = max(m.ends for m in s.meetings)
                    if ends < self.starts or starts > self.ends:
                        s.starts, s.ends = starts, ends
        return self

    @model_validator(mode="after")
    def check_example(self) -> Self:
        if self.example is None:
            return self
        codes, pinned = self.example.courses, self.example.pinned
        if len(set(codes)) != len(codes) or len(set(pinned)) != len(pinned):
            raise ValueError("example repeats a course or a pinned class")
        offered = {c.code: c for c in self.courses}
        if missing := [code for code in codes if code not in offered]:
            raise ValueError(f"example lists {', '.join(missing)}, not in this snapshot")
        left = set(pinned)
        for course in map(offered.get, codes):
            pins = left & {s.class_number for s in course.sections}
            if not any(pins <= set(option) for option in course.options):
                raise ValueError(
                    f"example pins {', '.join(sorted(pins))}, not together in an option of {course.code}"
                )
            left -= pins
        if left:
            raise ValueError(f"example pins {', '.join(sorted(left))}, in none of its courses")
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
