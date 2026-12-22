# Class catalogs

Each file holds the classes of one term as UNT's class search listed them on the date in `collected`.
[docs/data.md](../../docs/data.md#catalog-snapshots) describes the format and how to import a file.
A class is on a line of its own, so `git diff` shows what changed between two readings.

## What is in a file

- **Courses.** The 200 undergraduate courses, numbered 1000 to 4999, with the most students in the
  grade records of Spring 2023, Spring 2024 and Spring 2025.
  [collect-catalog-courses.sql](../../scripts/collect-catalog-courses.sql) makes
  [the list](../../scripts/collect-catalog-courses.txt). A course that has a new code since then is
  listed under the new one, with the grades of both. A course that is not offered in the term is left
  out, and so is one whose page could not be read completely.
- **Classes.** Every section of these courses, open or not, except those of two sessions that UNT also
  lists under the spring term. Dual credit classes are for high school students. A winter class is left
  out once it has started, because its first day is the
  [last to add it](https://registrar.unt.edu/registration/spring-academic-calendar.html). A class that
  does not run the whole regular session has its dates. For one that meets on a few Saturdays only,
  they are those of its class details.
- **Titles** are the full ones of the search results. Class pages shorten them.
- **Instruction mode.** A class page shows only that a class is online, by its room. The other modes
  come from the filters beside the search results. A mode that these leave open is `Unconfirmed`,
  and the planner then shows none.
- **Descriptions, prerequisites and corequisites** are empty. The class page on myUNT has them.
- **Instructor ids** are made from the name, so they stay the same in the next file. Two spellings are
  two people.

## Reading the classes again

[collect-catalog.mjs](../../scripts/collect-catalog.mjs) opens myUNT's public class search without
signing in and reads the pages with the extension's own parser. From the repository root, after
`npm ci` and `npx playwright install chromium`:

```sh
node scripts/collect-catalog.mjs spring-2027 ../spring-2027-pages
```

It asks for one page at a time, with three to five seconds before each request, and takes a little
over an hour. The folder keeps the pages, so after a stop the same command goes on where it was. Use a
new folder for a new reading. At the end the script writes `spring-2027.json`, says how many class options
it left out and names the missing courses. When UNT has moved one of them to another subject, add both
codes to [renamed-courses.json](../../backend/src/main/resources/renamed-courses.json), which gives the
course its earlier grades, and to
[collect-catalog-courses.sql](../../scripts/collect-catalog-courses.sql), and make the list again. A
test compares the two.

Seats move all day. Check the file, then import it:

```sh
cd ingestion
python -m planner_etl catalog spring-2027 --validate-only
```

For another term, add it to
[collect-catalog-terms.json](../../scripts/collect-catalog-terms.json) with its name on myUNT and the
dates of its regular session. `example` there names the courses and pinned classes that a first visit
to the planner shows. Choose classes that are open to every student, that fit together and that still
have seats.
