# Historical grade data

After the API has applied migrations, choose a release in the activated ingestion environment.

| Command | Coverage | Files |
| --- | --- | --- |
| `python -m planner_etl grades` | Fall 2017, Spring and Fall 2018 | Two archive CSVs |
| `python -m planner_etl grades --release recent` | Spring, Summer and Fall 2023–25 | One workbook |
| `python -m planner_etl grades --release all` | Both releases | All three files |

The same options work with `docker compose run --rm ingest grades`. To reuse local
downloads, put the selected files in `raw/` and add `--directory PATH`. For example

```sh
docker compose run --rm -v "$PWD/raw:/data:ro" ingest grades --release all --directory /data
```

When Docker runs in a virtual machine, as with Colima or Docker Desktop, the checkout must
be in a directory that the machine shares. Colima shares only the home directory by
default, and from a checkout elsewhere `/data` is empty in the container, so the import
stops with `No such file or directory` for the first file.

[grades.py](../ingestion/planner_etl/grades.py) pins the filenames and SHA-256 hashes.
A checksum failure stops the import before parsing. All selected files load in one
transaction. Identical imports leave stored counts alone. A different file or rule version
replaces the covered semesters for that source only. The import stops if a source's stored
label or URL differs from the one in grades.py, so changing either takes a database
migration that updates the stored source. The command logs to stderr and writes a JSON
report to stdout with source links, section and outcome counts, exclusions and replacements.

## 2023–25 workbook

These are University of North Texas records, released under the Texas Public Information
Act in response to [a request by Grades LLC](https://foia.grades.llc/schools/unt/requests/2e79c251),
which hosts the published copy. The planner credits them as University of North Texas, via
Grades LLC. Without `--directory`, the importer downloads the one pinned file
`unt-2e79c251-2026-03-27-1.xlsx` from `https://files.grades.llc/unt/2e79c251/`. Keep a
local copy for repeated imports.

The request names Fall 2022 through Summer 2025. The worksheet itself contains nine codes
from 1231 through 1258.
The importer uses the codes in the file, following [UNT's term numbering](https://registrar.unt.edu/online-degree-audit/course-information/)
and published syllabi for [Spring 2023](https://class.unt.edu/anthropology/images/anthropology.unt.edu/files/anthropology/anth_4011_1231-1.pdf)
and [Fall 2025](https://class.unt.edu/anthropology/resources/anth-4011.pdf).
`Count ID` holds the count for each grade: in all 32,003 accepted sections, the counts
sum to `Tot Enrl`. Of the 289 sections excluded because they do not, 275 sum to between
two and nine times `Tot Enrl` and 14 differ from it by one. The importer excludes cohorts
with blank or unrecognized codes, including WA, WB and AU, without inferring their meaning.

## 2017–18 archive

- `UNT_Grade_Distribution_Request_2017-2018.csv`
- `UNT_Grade_Distributions-Fall2018.csv`

These are University of North Texas records that the
[UNT Grade Distributions](https://github.com/jeffw16/unt-grade-distributions/tree/83dfcbae8a8fd0810584264149ebf99a22f258a7/static)
project obtained through a public information request to the UNT Registrar and publishes
in its repository. The planner credits them as University of North Texas, via UNT Grade
Distributions. Without `--directory`, the importer downloads both files from that commit
at `https://raw.githubusercontent.com/jeffw16/unt-grade-distributions/83dfcbae8a8fd0810584264149ebf99a22f258a7/static/`.
The project [disclaims their accuracy](https://github.com/jeffw16/unt-grade-distributions/blob/83dfcbae8a8fd0810584264149ebf99a22f258a7/LICENSE.md).

The 2017–18 CSV reports both a count ID and an actual count, which differ on all 34,967
rows. The importer uses the latter. The Fall 2018 file uses Count. Both are decoded as Mac Roman.

## Grade codes

Codes are stored as released. [UNT's grading system](https://registrar.unt.edu/grades/understand-your-grade-report.html)
lists A, B, C, D, F, P, NP, I, PR, NPR, W and Z and notes that WF was discontinued in Fall
2018. The planner shows each of these codes with its own bar and groups every other code
under Other, listing each with its count. The 2023–25 workbook also uses WA, WB and AU, and
the 2017–18 CSV records one grade as `***`. UNT's 2026–27 catalog calls WA
[an administrative withdrawal](https://catalog.unt.edu/content.php?catoid=40&navoid=4645),
and its 2025–26 catalog says that [auditing a course](https://catalog.unt.edu/content.php?catoid=37&navoid=4280#auditing)
earns an AU. The planner shows those meanings. The grading system page does not define WB
or `***`, nor do those two catalog pages, so the planner shows them as not defined in the
release.

## Validation and coverage

Course, semester, session and section define a cohort within a source. Exclude a section
when any of its copies has a blank
or placeholder instructor (such as Staff or TBA), even if another copy names one, and
sections with unrecognized or zero-count codes, duplicate grades, discrepancies against
total enrollment or groups under five. Excluded sections are also missing from course
totals. Keep withdrawals and incomplete grades in the denominator.

Instructor names are source labels and do not establish identity across terms. `Last,First`
becomes `First Last`, a suffix such as PhD moves after the name (`Marlowe,PhD,Quentin D`
becomes `Quentin D Marlowe, PhD`) and all-caps or all-lowercase names are title-cased. Within
a file, names that differ only in case share the first spelling. Team-taught sections
repeat the full grade listing under each instructor. When every copy matches, the section
is kept once under a combined label such as `Avery Reed; Jordan Lee`, separate from each
instructor's own sections. Sections whose copies differ are excluded as ambiguous. Grades
are matched to the course code recorded at the time, so a renumbered course shows no
history from its earlier code.

The pinned files yield the following counts after validation.

| Term        | Accepted sections | Team-taught | Recorded outcomes |
| ----------- | ----------------: | ----------: | ----------------: |
| Fall 2017   |             4,116 |          68 |           152,300 |
| Spring 2018 |             4,088 |          83 |           140,664 |
| Fall 2018   |             4,236 |          70 |           153,774 |
| Spring 2023 |             4,643 |          71 |           165,770 |
| Summer 2023 |             1,121 |           7 |            34,988 |
| Fall 2023   |             4,921 |          63 |           187,201 |
| Spring 2024 |             4,774 |          58 |           171,777 |
| Summer 2024 |             1,088 |          12 |            35,204 |
| Fall 2024   |             4,960 |          67 |           182,599 |
| Spring 2025 |             4,774 |          74 |           167,622 |
| Summer 2025 |             1,019 |           9 |            34,794 |
| Fall 2025   |             4,703 |         116 |           171,354 |

All 6,702 Spring 2019 entries in the upstream combined JSON match the Fall 2018 entries
after dropping the term. Both semester CSVs use term code 1188. Spring 2019 is excluded
pending independent verification. These historical samples have incomplete coverage and
cannot predict performance or describe a current instructor assignment.
