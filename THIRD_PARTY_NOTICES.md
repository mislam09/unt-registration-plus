# Third-party notices

The original code in this repository is available under the [MIT License](LICENSE). This page
lists the data and software that come from others, with their credits and licenses.

## Grade records

All grade records are from the **University of North Texas**, released under the Texas Public
Information Act. They are public records and are outside the MIT License. The importer reads them
from two published copies:

| Semesters                            | Credit                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Spring 2023 through Fall 2025        | University of North Texas, via [Grades LLC](https://foia.grades.llc/schools/unt/requests/2e79c251)                       |
| Fall 2017, Spring 2018 and Fall 2018 | University of North Texas, via the [UNT Grade Distributions](https://github.com/jeffw16/unt-grade-distributions) project |

[Course and grade data](docs/data.md#grade-records) describes how the importer reads them.

## Class catalog

The classes in the planner on the website come from
[UNT class search](https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL), which is
public. They are outside the MIT License.

[Course and grade data](docs/data.md#catalog-snapshots) describes how the importer reads them.

## Building directory

Data from the University of North Texas was used in the preparation of this product.

The extension uses it to tell which campus a room is on.
[docs/extension.md](docs/extension.md#building-directory) lists each source.

## Software in the planner and the extension

| Component                      | License                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| React, React DOM and Scheduler | MIT, copyright Meta Platforms, Inc. and affiliates                                             |
| Lucide icons                   | ISC, copyright Lucide Icons and Contributors. Some are from Feather, MIT, copyright Cole Bemis |
| Inter font                     | SIL Open Font License 1.1, copyright The Inter Project Authors                                 |

The full texts are in [THIRD-PARTY-NOTICES.txt](frontend/public/THIRD-PARTY-NOTICES.txt), which
ships with the website and the extension.

## Software in this repository

`backend/mvnw` and `backend/mvnw.cmd` are the Apache Maven Wrapper, under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), as their headers state.

The backend and the importer use open-source libraries that Maven and pip download when you build
them, such as Spring Boot (Apache-2.0), the PostgreSQL JDBC driver (BSD-2-Clause) and psycopg
(LGPL-3.0). `backend/pom.xml` and `ingestion/requirements.txt` list them, and each keeps its own
license.

## Names and marks

"University of North Texas", "UNT" and "myUNT" are names of the University of North Texas. The MIT
License covers code, not names or marks.
