# UNT Registration Plus

A Chrome extension for planning a semester at the University of North Texas. It shows past grades
by instructor in myUNT class search, saves the sections you choose and builds weekly schedules that
fit together. You then register in myUNT with the class numbers it lists.

![A sample class page with the extension's panel above the class options. A table lists the instructors and the whole course with their average GPA, a bar of the grades, the number of students, the latest semester and the options each one teaches. Below it, each option has a Save button, its instructors' averages and how it fits other saved courses.](docs/images/extension-panel.png)

_The extension on a sample class page. The classes, instructors and grades are fictional._

You can [try the planner](https://d5xzg1k689gdh.cloudfront.net/demo) with fictional classes first.

## Install

The extension is not in the Chrome Web Store yet. Until it is, add it to Chrome yourself:

1. Open the [latest release](https://github.com/mislam09/unt-registration-plus/releases/latest).
   Under **Assets**, download the extension's zip file, not the ones named "Source code".
2. Unzip it and keep the folder. Chrome runs the extension from there.
3. In Chrome, go to `chrome://extensions` and turn on **Developer mode**.
4. Select **Load unpacked** and choose the folder.

## What it does

- **Shows past grades.** Course results show the average GPA, the grades and who taught the course
  last.
- **Compares instructors.** A course's page lists its instructors with their options, average GPA,
  grades, number of students, latest semester and a link to reviews.
- **Saves class options.** **Save** beside an option keeps its sections, times, rooms, instructors
  and seats. Each option shows whether it fits the courses you saved before.
- **Builds schedules.** The planner finds up to five schedules without time conflicts and shows the
  instructors of each with their averages. It keeps a lecture with its lab and leaves time to travel
  between campuses.
- **Ranks them your way.** Set the hours and instructors you prefer, block times you are busy,
  require a section or make a course optional.
- **Exports your choice.** Copy the class numbers for myUNT or download a calendar file.

## How to use it

1. Select the extension's button to open its popup, then **Public class search**, and find a course.
2. Open the course and select **Save** beside each option you want. Repeat for your other courses.
3. Select **Open planner**, compare the schedules and register in myUNT with the class numbers.

![The planner's week view with one of several schedules for four courses. The classes name their instructors with their average GPA, and a bar above them gives the average of all instructors.](docs/images/planner-week.png)

_A schedule in the planner. The classes, instructors and grades are fictional._

The [user guide](docs/user-guide.md) covers each step.

## Good to know

- Each saved course shows the date of its seats and times. Opening it in myUNT brings the saved
  options up to date.
- An average GPA counts an A as 4, B as 3, C as 2, D as 1 and F as 0, from the grades of Spring 2023
  through Fall 2025, or of the older release for a course without newer ones.
- Grades cover Fall 2017, Spring and Fall 2018, and every semester from Spring 2023 through Fall
  2025, for sections of five or more students.
- Schedules use classes with a set time and online classes without meetings. Classes listed as TBA
  are left out.
- The extension needs Chrome 120 or later on a computer.

## Privacy

There is no account, and the extension never asks for your myUNT password. It first shows what it
reads, keeps and sends, and stays off until you agree. Saved classes and plans stay in your
browser. To look up grades, the planner's server receives the codes of the courses you search, open
or save, and the names of instructors without recent grades in a course. To build schedules it
receives meeting times and your schedule preferences, without course names.
[Privacy policy](https://d5xzg1k689gdh.cloudfront.net/privacy) ·
[More about the data](docs/privacy.md)

## Help

Report a problem or suggest an idea in
[GitHub issues](https://github.com/mislam09/unt-registration-plus/issues), which needs a free
GitHub account, or write to [mohammadislam5@my.unt.edu](mailto:mohammadislam5@my.unt.edu). For
questions about registration itself, contact the [UNT Registrar](https://registrar.unt.edu).

## For developers

The extension and planner are written in TypeScript with React, the API in Java with Spring Boot,
and the data importer in Python. PostgreSQL holds the data. With Docker running, these commands
start the planner with fictional classes at <http://127.0.0.1:8080/demo>:

```sh
docker compose build app ingest
docker compose up -d --wait app
docker compose run --rm ingest demo
```

- [Contributing](CONTRIBUTING.md) and [development](docs/development.md)
- [Design](docs/design.md), [API](docs/api.md), [extension](docs/extension.md) and
  [course and grade data](docs/data.md)
- [Deployment](docs/deployment.md) and [benchmarks](benchmarks/README.md)

## License

The original code is available under the [MIT License](LICENSE). Third-party components, the
Apache-2.0 Maven wrapper scripts, UNT's names and marks and the UNT grade records are outside it.
The [third-party notices](THIRD_PARTY_NOTICES.md) list them and their terms.
