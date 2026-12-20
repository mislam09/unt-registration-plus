# Historical grade data

Run `python -m planner_etl grades` from the activated ingestion environment after
the API has applied migrations. Alternatively, pass `--directory PATH` containing
both original CSV files. SHA-256 checksums and the release commit are pinned in
[grades.py](../ingestion/planner_etl/grades.py). The command writes both files in
one transaction. Each batch checksum includes a rules version. A rerun changes nothing
while the stored distributions come from the current rules. Otherwise, including after a
return to earlier rules, it replaces every distribution stored for the semesters a file
covers instead of adding to them. The source URL names the pinned release commit and a
source keeps the URL of its first import, so the importer refuses another commit under the
same source id. A new id would not replace the distributions stored under the old one.
Progress goes to stderr. The JSON summary on stdout reports accepted sections and outcomes
per semester, team-taught sections, exclusions by reason and replaced rows.

For the Compose setup, run `docker compose run --rm ingest grades`. If downloads from
the container are unavailable, put the original CSVs in a local `raw` directory and run

```sh
docker compose run --rm -v "$PWD/raw:/data:ro" ingest grades --directory /data
```

Use these exact files from the release tree linked below.

- `UNT_Grade_Distribution_Request_2017-2018.csv`
- `UNT_Grade_Distributions-Fall2018.csv`

The [UNT Grade Distributions team](https://github.com/jeffw16/unt-grade-distributions/tree/83dfcbae8a8fd0810584264149ebf99a22f258a7/static)
released these data separately from its code. See the
[license and liability notice](https://github.com/jeffw16/unt-grade-distributions/blob/83dfcbae8a8fd0810584264149ebf99a22f258a7/LICENSE.md).
The team credits a public information request to the UNT Registrar and disclaims accuracy
and liability. Only the data are used here.

The 2017–18 CSV reports both a count ID and an actual count. The importer uses the
latter. The Fall 2018 file uses Count. Both are decoded as Mac Roman. Course, semester,
session and section define a cohort. Exclude a section when any of its copies has a blank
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

Counts from importing the pinned files into an empty database:

| Term        | Accepted sections | Team-taught | Recorded outcomes |
| ----------- | ----------------: | ----------: | ----------------: |
| Fall 2017   |             4,116 |          68 |           152,300 |
| Spring 2018 |             4,088 |          83 |           140,664 |
| Fall 2018   |             4,236 |          70 |           153,774 |

All 6,702 Spring 2019 entries in the upstream combined JSON match the Fall 2018 entries
after dropping the term. Both semester CSVs use term code 1188. Spring 2019 is excluded
pending independent verification. These historical samples have incomplete coverage and
cannot predict performance or describe a current instructor assignment.
