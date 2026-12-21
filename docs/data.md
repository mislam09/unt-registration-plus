# Historical grade data

After the API has applied migrations, choose a release in the activated ingestion environment.

| Command                                         | Coverage                        | Files            |
| ----------------------------------------------- | ------------------------------- | ---------------- |
| `python -m planner_etl grades`                  | Fall 2017, Spring and Fall 2018 | Two archive CSVs |
| `python -m planner_etl grades --release recent` | Spring, Summer and Fall 2023–25 | One workbook     |
| `python -m planner_etl grades --release all`    | Both releases                   | All three files  |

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
report to stdout with source links, section and outcome counts, exclusions, codes outside
UNT's grading list and replacements.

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
`Count ID` holds the count for each grade: in all 32,342 accepted sections, the counts
sum to `Tot Enrl`. Of the 293 sections excluded because they do not, 279 sum to two to
nine times `Tot Enrl` and 14 differ from it by one. The workbook's WA, WB and AU codes are
kept as released, as [Grade codes](#grade-codes) describes.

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
lists A, B, C, D, F, P, NP, I, PR, NPR, W and Z and notes that WF was discontinued in Fall 2018. The planner shows each of these codes with its own bar and groups every other code
under Other, listing each with its count. In accepted sections, the 2023–25 workbook
records 228 WA, 108 WB and 8 AU outcomes, and the 2017–18 CSV records one outcome as
`***`. The Registration and Schedule Adjustment page of UNT's
[2026–2027 Undergraduate Catalog](https://catalog.unt.edu/content.php?catoid=40&navoid=4645)
says that when a [non-academic administrative withdrawal](https://catalog.unt.edu/content.php?catoid=40&navoid=4645#non-academic-administrative-withdrawal)
is approved and the effective date of the unforeseen circumstance occurred after the census
date, the classes stay on the transcript "with a grade of WA, an administrative withdrawal",
and that students who [audit a course](https://catalog.unt.edu/content.php?catoid=40&navoid=4645#auditing)
are assigned a grade of AU. The planner shows WA as an administrative withdrawal and AU as
an audit. Neither the grading system page nor that catalog defines WB or `***`, and the
release defines no code, so the planner shows them as not defined in UNT's catalog.

Rule versions before 4 left out every section with such a code, and large sections carry
them more often. Of the workbook's sections that enroll 5–29 students, 0.4% list WA, WB or
AU, against 1.5% of those with 30–99, 3.3% of those with 100–199 and 7.0% of those with 200
or more. In HIST 2610 in Fall 2025, 4 of 14 sections, with 1,088 of 2,732 students, list
WA, and one instructor's only section is among them.

## Validation and coverage

Course, semester, session and section define a cohort within a source. A section is left
out for the first of these reasons that applies.

| Reason                 | The section                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| `small_group`          | enrolls fewer than five students                                                                        |
| `no_grades`            | lists no grade: every grade cell is blank                                                               |
| `missing_instructor`   | has a copy with a blank or placeholder instructor, such as Staff or TBA, even if another copy names one |
| `ambiguous_instructor` | repeats a different grade listing under each instructor                                                 |
| `blank_grade`          | lists some grades and leaves other grade cells blank                                                    |
| `zero_count`           | gives a grade a count below one                                                                         |
| `duplicate_grade`      | lists one grade twice                                                                                   |
| `enrollment_mismatch`  | has counts that do not sum to its total enrollment                                                      |

Sections under five are checked first, so no other reason counts them. Left-out sections
are missing from course totals. Withdrawals, incomplete grades and codes outside the grading
list stay in the denominator.

UNT's releases already omit small sections. Counting distinct sections by `Tot Enrl`, the
Fall 2018 file and the 2023–25 workbook have none under five, and the 2017–18 file has none
under four and 427 of exactly four, which the importer leaves out. Coverage counts therefore
describe sections of five or more, and the planner and the extension say so beside them.

Sections that list no grades are mostly components whose students are graded in another
section of the same course. Of the 1,479 course-semesters that have such sections of five
or more, 1,437 also have sections of five or more with grades, and in 1,189 the sections
without grades enroll exactly as many students as those with grades. The planner counts
them apart from sections with grades that are not shown.

For each course and semester, the import records how many sections are shown and how many
are left out for each reason other than size, with the total enrollment that the release
gives for the left-out sections. It records no enrollment for sections that list no grades,
and nothing about sections under five: only the import report counts those, for each file.
The grade API returns the recorded counts, so it neither shows nor counts sections under
five, as [privacy.md](privacy.md#grade-data) explains. Semesters imported under an earlier
rule version have none until the import runs again.

Instructor names are source labels and do not establish identity across terms. `Last,First`
becomes `First Last`, a suffix such as PhD moves after the name (`Marlowe,PhD,Quentin D`
becomes `Quentin D Marlowe, PhD`) and all-caps or all-lowercase names are title-cased. Within
a file, names that differ only in case share the first spelling. Team-taught sections
repeat the full grade listing under each instructor. When every copy matches, the section
is kept once under a combined label such as `Avery Reed; Jordan Lee`, separate from each
instructor's own sections. Grades are matched to the course code recorded at the time, so a
renumbered course shows no history from its earlier code.

The pinned files yield the following counts after validation. Left out with grades counts
the sections and students left out for every reason except sections under five and
sections that list no grades, which the last two columns count. Hidden under five counts
the sections of four that the 2017–18 file lists for each term and the importer leaves out,
storing nothing about them. Its report counts them only for the whole file. The other files
list no section under five, so their 0 does not mean that no such section existed.

| Term        | Shown sections | Team-taught | Recorded outcomes | Left out with grades | Their students | Hidden under five | No grades |
| ----------- | -------------: | ----------: | ----------------: | -------------------: | -------------: | ----------------: | --------: |
| Fall 2017   |          4,117 |          68 |           152,325 |                  124 |          1,606 |               230 |       799 |
| Spring 2018 |          4,088 |          83 |           140,664 |                   22 |            427 |               197 |       659 |
| Fall 2018   |          4,236 |          70 |           153,774 |                  122 |          1,066 |                 0 |       797 |
| Spring 2023 |          4,650 |          71 |           166,255 |                   43 |          1,497 |                 0 |       591 |
| Summer 2023 |          1,121 |           7 |            34,988 |                    6 |            185 |                 0 |        69 |
| Fall 2023   |          4,928 |          63 |           187,692 |                   42 |          1,440 |                 0 |       640 |
| Spring 2024 |          4,789 |          59 |           172,767 |                   71 |          2,223 |                 0 |       595 |
| Summer 2024 |          1,091 |          12 |            35,310 |                    3 |             65 |                 0 |        88 |
| Fall 2024   |          5,034 |          69 |           188,656 |                   52 |          1,288 |                 0 |       688 |
| Spring 2025 |          4,845 |          76 |           172,380 |                   58 |          1,491 |                 0 |       621 |
| Summer 2025 |          1,048 |           9 |            36,354 |                   22 |            390 |                 0 |        90 |
| Fall 2025   |          4,836 |         117 |           183,050 |                   53 |          1,245 |                 0 |       673 |

All 6,702 Spring 2019 entries in the upstream combined JSON match the Fall 2018 entries
after dropping the term. Both semester CSVs use term code 1188. Spring 2019 is excluded
pending independent verification. These historical samples have incomplete coverage and
cannot predict performance or describe a current instructor assignment.
