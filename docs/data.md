# Course and grade data

The database holds two kinds of data: catalog snapshots, one per term, and historical grade
records. `planner_etl` in [ingestion](../ingestion) validates and imports both. This page
describes the inputs, the rules and what the grade records contain. Commands assume the setup in
[development.md](development.md#importer).

## Catalog snapshots

[ingestion/catalogs](../ingestion/catalogs/README.md) has the classes that the website's planner
shows. The file for Spring 2027 covers UNT's 200 most-taken undergraduate courses. It leaves out
those that students cannot take in that term, and has every class of the others that they can still add.

| Command                                | Effect                                                             |
| -------------------------------------- | ------------------------------------------------------------------ |
| `python -m planner_etl catalog NAME`   | Imports a file, or a catalog of that folder, such as `spring-2027` |
| The same with `--validate-only`        | Only checks it, without a database                                 |
| `python -m planner_etl remove TERM_ID` | Deletes a term and its classes, and keeps all grade records        |
| `python -m planner_etl demo`           | Imports the term with fictional classes for development and tests  |
| `python -m planner_etl example`        | Prints that term as an example of the format                       |

A snapshot names its source, data kind (`official`, `external`, `synthetic` or `benchmark`),
collection date and term, and lists every offering with its sections, meetings, instructors and
options. The website's planner shows the term whose kind is `synthetic` only when there is no other.

- **Scope and example** are optional. `scope` says in a short phrase which courses the snapshot has,
  such as "UNT’s most-taken undergraduate courses". `example` is the schedule that a first visit
  to the planner shows. It gives up to 10 `courses` of the snapshot, and in `pinned` some of their
  classes. The classes pinned for one course must be in one of its options.
- **Options** list the class numbers that must be taken together, such as a lecture and its lab.
- **Meetings** use ISO weekdays (Monday is 1) and local minutes from midnight. Meetings of a section
  must not overlap on a date that they share. A class held on three Saturdays has three of them, each
  with its own date.
- **Timing** is `scheduled` for a section with meetings. One without is `async` when it is online,
  `arranged` when its times are up to the instructor, or `unknown`.
- **Part-of-term sections** give inclusive `starts` and `ends` dates, both or neither. Meetings can
  have dates of their own within those of their section, which must include the meeting's weekday.
  Otherwise they have the section's. No dates, or the term's own, mean the whole term. A section
  without dates whose meetings are all before the term, or all after it, takes its dates from them.
- **Dates outside the term** can be up to 45 days before its first or after its last day, because
  UNT lists its winter session, from December 14 to January 8, under the spring term.
- **Variable credits**, such as a 1–6 unit research course, give the lowest count in `credits` and
  the highest in `credits_max`. Both range from 0 to 30 with at most one decimal place. An equal
  or missing `credits_max` means fixed credits.
- **Placeholder instructors** such as Staff or TBA are dropped.

An import replaces the whole term in one transaction. Importing the snapshot a term already holds
changes nothing, and a snapshot collected before the current one is refused. A source keeps the
label, kind and URL of its first import, and a term keeps its first source, so give a source a URL
that stays valid across terms.

Each import prints a JSON summary on stdout and progress on stderr. The summary counts courses,
sections, meetings, instructors and gaps such as sections without seat counts, and how many
sections were added, removed or changed since the previous snapshot. A section counts as changed
when any of its own fields, meetings or instructors differ, or its course's credits do.

### Refreshing a term

Seats, instructors and times change until classes start, so read the classes again before and during
registration.

1. **Collect.** From the repository root, with a new folder outside it for the pages:

   ```sh
   node scripts/collect-catalog.mjs spring-2027 ../spring-2027-pages
   ```

   This takes a little over an hour, because the script reads one page at a time with pauses, and it
   replaces `ingestion/catalogs/spring-2027.json`. The [folder's
   guide](../ingestion/catalogs/README.md#reading-the-classes-again) explains how it goes on after a
   stop, and how to add another term.

2. **Review.** Each class is on a line of its own. A course that is missing, or many classes that
   changed in the same way, mean that a page was not read as it should be. From `ingestion`:

   ```sh
   git diff --stat -- catalogs
   git diff --word-diff -- catalogs
   python -m planner_etl catalog spring-2027 --validate-only
   ```

   The check fails when the example names a class that is no longer listed. Look at its classes on
   the planner after the import too, because a full class cannot be in a schedule with open classes
   only.

3. **Import.** `python -m planner_etl catalog spring-2027` replaces the term in one transaction and
   prints what changed. Commit the file. A [deployment](deployment.md#refreshing-the-classes) gets
   it with the next release.

## Grade records

All grade records are from the University of North Texas, which released them under the Texas
Public Information Act. They are grade counts per class section. They contain no student records.
[Third-party notices](../THIRD_PARTY_NOTICES.md#grade-records) carry the credits.

| Command                                         | Terms                                   | Files         |
| ----------------------------------------------- | --------------------------------------- | ------------- |
| `python -m planner_etl grades`                  | Fall 2017, Spring 2018 and Fall 2018    | Two CSV files |
| `python -m planner_etl grades --release recent` | Spring, Summer and Fall of 2023 to 2025 | One workbook  |
| `python -m planner_etl grades --release all`    | All of the above                        | Three files   |

Each command downloads its files from the copies that
[grades.py](../ingestion/planner_etl/grades.py) pins by address and SHA-256 hash. Keep a local
copy and reuse it, so that each file is downloaded once:

- `UNT_Grade_Distribution_Request_2017-2018.csv`
- `UNT_Grade_Distributions-Fall2018.csv`
- `unt-2e79c251-2026-03-27-1.xlsx`

Put them in the ignored `raw/` folder and add `--directory`. From `ingestion`, or with Docker from
the repository root:

```sh
python -m planner_etl grades --release all --directory ../raw
docker compose run --rm -v "$PWD/raw:/data:ro" ingest grades --release all --directory /data
```

A hash that does not match stops the import before parsing. All selected files load in one
transaction. Repeating an import changes nothing, and a new file or rule version replaces the
semesters it covers for that source. The import also stops when a source's stored label or URL
differs from the one in `grades.py`, so changing either needs a database migration. The JSON
report on stdout lists the sources, section and outcome counts, exclusions and codes outside UNT's
grading list.

### Reading the files

- **2017–18 CSV.** It gives a count ID and an actual count, which differ on every row. The
  importer uses the actual count. The Fall 2018 file has one `Count` column. Both decode as Mac
  Roman.
- **2023–25 workbook.** Its term codes run from 1231 (Spring 2023) to 1258 (Fall 2025), following
  [UNT's term numbering](https://registrar.unt.edu/online-degree-audit/course-information/).
  `Count ID` holds the count for each grade: in all 32,342 accepted sections the counts add up to
  the section's total enrollment.
- **Spring 2019.** An upstream combined file lists 6,702 entries for it that match Fall 2018 once
  the term is dropped, and both semester files carry the code for Fall 2018. The importer leaves
  Spring 2019 out.

### Grade codes

Codes are stored as released.
[UNT's grading system](https://registrar.unt.edu/grades/understand-your-grade-report.html) lists
A, B, C, D, F, P, NP, I, PR, NPR, W and Z, and notes that WF ended in Fall 2018. Each of these
gets its own bar. Every other code is grouped under Other, with its count:

| Code  | Meaning                                                                                                                                                                        | Where                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| WA    | [Administrative withdrawal](https://catalog.unt.edu/content.php?catoid=40&navoid=4645#non-academic-administrative-withdrawal) for a non-academic reason, after the census date | 228 outcomes in the workbook  |
| AU    | [Audit](https://catalog.unt.edu/content.php?catoid=40&navoid=4645#auditing)                                                                                                    | 8 outcomes in the workbook    |
| WB    | Not defined in UNT's catalog                                                                                                                                                   | 108 outcomes in the workbook  |
| `***` | Not defined in UNT's catalog                                                                                                                                                   | 1 outcome in the 2017–18 file |

Sections with these codes are kept because leaving them out would mostly remove large classes. Of
the workbook's sections with 5 to 29 students, 0.4% list WA, WB or AU, against 7.0% of those with
200 or more.

### Instructor names

Names are labels from the source files. `Last,First` becomes `First Last`, a suffix moves after
the name (`Marlowe,PhD,Quentin D` becomes `Quentin D Marlowe, PhD`), and names in all capitals or
all lowercase are title-cased. Within a file, names that differ only in case share the first
spelling.

Team-taught sections repeat the full grade listing under each instructor. When every copy matches,
the section is kept once under a combined label such as `Avery Reed; Jordan Lee`, apart from each
instructor's own sections.

A section's instructor is linked to grades recorded under the same name, ignoring letter case and
spacing. myUNT often has a middle name or a second last name that the records leave out, or the
other way around. When the course's newest release does not have the same name, the first and last
name decide when one of the two has no middle name and nobody else fits: no other label in the
course and no other instructor listed for it. Grades in other courses follow the same rule, and a
name without its middle name counts there only when one of these courses is in the same subject. A
combined label, another middle name or a different spelling does not match.

### Courses with a new code

The database keeps each grade under the course code of its time. Some courses have moved to
another subject since then, with the same number and title, such as `HMGT 2460` to `NUTR 2460`.
[renamed-courses.json](../backend/src/main/resources/renamed-courses.json) lists those among the
planner's courses. The API adds the grades under the old code to the new one, and the planner and the
extension say so beside the grades. Any other course with a new code starts a new history.

### Which sections are counted

Course, semester, session and section identify one section within a source. A section is left out
for the first of these reasons that applies:

| Reason                 | The section                                                             |
| ---------------------- | ----------------------------------------------------------------------- |
| `small_group`          | enrolls fewer than five students                                        |
| `no_grades`            | lists no grade at all                                                   |
| `missing_instructor`   | has a copy with a blank or placeholder instructor, such as Staff or TBA |
| `ambiguous_instructor` | repeats a different grade listing under each instructor                 |
| `blank_grade`          | lists some grades and leaves other grade cells blank                    |
| `zero_count`           | gives a grade a count below one                                         |
| `duplicate_grade`      | lists one grade twice                                                   |
| `enrollment_mismatch`  | has counts that do not add up to its total enrollment                   |

Withdrawals, incompletes and codes outside the grading list stay in the denominator of every
percentage. Sections without grades are mostly labs and recitations whose students are graded in
another section of the course, so they are counted apart from the rest and without their
enrollment.

The pinned files give these counts. "Left out" covers every reason except small sections and
sections without grades, which have their own columns.

| Term        | Sections shown | Team-taught | Outcomes shown | Left out | Their students | Under five | No grades |
| ----------- | -------------: | ----------: | -------------: | -------: | -------------: | ---------: | --------: |
| Fall 2017   |          4,117 |          68 |        152,325 |      124 |          1,606 |        230 |       799 |
| Spring 2018 |          4,088 |          83 |        140,664 |       22 |            427 |        197 |       659 |
| Fall 2018   |          4,236 |          70 |        153,774 |      122 |          1,066 |          0 |       797 |
| Spring 2023 |          4,650 |          71 |        166,255 |       43 |          1,497 |          0 |       591 |
| Summer 2023 |          1,121 |           7 |         34,988 |        6 |            185 |          0 |        69 |
| Fall 2023   |          4,928 |          63 |        187,692 |       42 |          1,440 |          0 |       640 |
| Spring 2024 |          4,789 |          59 |        172,767 |       71 |          2,223 |          0 |       595 |
| Summer 2024 |          1,091 |          12 |         35,310 |        3 |             65 |          0 |        88 |
| Fall 2024   |          5,034 |          69 |        188,656 |       52 |          1,288 |          0 |       688 |
| Spring 2025 |          4,845 |          76 |        172,380 |       58 |          1,491 |          0 |       621 |
| Summer 2025 |          1,048 |           9 |         36,354 |       22 |            390 |          0 |        90 |
| Fall 2025   |          4,836 |         117 |        183,050 |       53 |          1,245 |          0 |       673 |

UNT's releases already leave out most small sections. The Fall 2018 file and the workbook list
none under five students, and the 2017–18 file lists none under four. The "Under five" column is
that file's sections of exactly four, which the importer removes.

### Adding up grades

The API adds up the records of a [course](api.md#many-courses-at-once) or of an
[instructor](api.md#instructors) under these rules:

- **Newest release only.** The 2017–18 files and the 2023–25 workbook count grades in different
  ways, so their counts are never added together. A course or an instructor is answered from the
  newest release that has them, so a course last taught in 2018 is answered from the 2017–18 files.
- **Team-taught sections** count for the course. They belong to none of the instructors, because
  the files do not say who gave which grade. They are the only sections of 26 courses in the
  workbook, whose summaries name no instructor.
- **Every section shown counts,** and none of those left out. A sum therefore reveals nothing that
  the records do not.

### What the figures reveal

A distribution for a very small section can reveal one student's grade, so the project follows two
rules.

**Sections under five are neither shown nor counted.** Size is checked before any other reason, so
no other count includes such a section. The database, the API and the interface hold no count of
them for a course, and only the import report counts them, for a whole file. Every figure shown
for a course is therefore the same whether or not it had small sections. A per-course count would
give something away: where a small section was the only one left out, anyone who knew the course's
total enrollment could subtract the grades shown and learn that section's size.

**What is left out is stated.** For each course and semester the import records how many sections
of five or more are shown, how many are left out for each reason and the enrollment of those left
out. The [grade API](api.md#grades) returns these counts, and the planner shows them beside the
chart, so the sample behind a percentage is visible. For sections without grades the enrollment is
withheld, because those students are mostly counted in another section.

The rules cover the project's own figures. A total from another source can still be compared with
them: subtracting the grades shown and the stated enrollment from an outside enrollment total
leaves the students of the sections this project does not describe. The released files allow the
same subtraction.

Sections of five or more appear as UNT released them, including those where every student received
the same grade.
