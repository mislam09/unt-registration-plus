<img src="extension/icons/128.png" alt="" width="72">

# UNT Registration Plus

A Chrome extension for registration at the University of North Texas (UNT). It shows past grades by
instructor in myUNT class search, saves the class options you choose and builds weekly schedules that
fit together.

**[Install](#install)** · [Planner](https://d5xzg1k689gdh.cloudfront.net/planner) ·
[User guide](docs/user-guide.md) ·
[Privacy policy](https://d5xzg1k689gdh.cloudfront.net/privacy)

![A course's class options in myUNT with the extension's panel above them. The panel compares the instructors by average GPA, grades and number of students. Each option below has a Save button.](docs/images/extension-panel.png)

## Install

You need Chrome 120 or later on a computer.

1. [Download unt-registration-plus.zip](https://github.com/mislam09/unt-registration-plus/releases/latest/download/unt-registration-plus.zip).
2. Unzip it and move the folder to a place where it can stay. Chrome runs the extension from there.
3. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
4. Select **Load unpacked** and choose the folder.
5. Read the data notice that opens and select **Agree and turn on**. Then reload any open myUNT page.

This copy does not update by itself. [Update it](docs/user-guide.md#update-or-remove-the-extension)
when a new release is out.

To look around first, open the [planner on the website](https://d5xzg1k689gdh.cloudfront.net/planner).
It has UNT's most-taken undergraduate courses for Spring 2027 with their past grades and needs no
installation.

## What it does

In myUNT class search:

- **Shows past grades.** Each course has its average GPA, its grades and who taught it recently.
- **Compares instructors.** See each one's average GPA, grades, number of students and latest
  semester, with a link to reviews.
- **Saves class options.** Keep the ones you would take. Each option shows whether it fits the courses
  you saved before.

In the planner:

- **Builds schedules.** Compare up to five schedules without time conflicts. A lecture stays with its
  lab, and there is time to travel between campuses.
- **Follows your preferences.** Choose your hours and instructors, add busy times, pin a section or
  make a course optional.
- **Lists class numbers.** Copy them for myUNT or download a calendar file.

![The planner's week with one of several schedules. The classes show their times, rooms and instructors with average GPAs.](docs/images/planner-week.png)

## How to use it

1. Select the puzzle piece in Chrome's toolbar, then **UNT Registration Plus**, then **Open class
   search**, and find a course.
2. Open the course and select **Save** beside each option you want. Repeat for your other courses.
3. Select **Open planner**, compare the schedules and register in myUNT with the class numbers.

The [user guide](docs/user-guide.md) covers each step.

## About the grades and classes

- Grades are UNT public records for Fall 2017, Spring and Fall 2018, and every semester from Spring
  2023 through Fall 2025. They cover sections of five or more students.
- The average GPA counts an A as 4, B as 3, C as 2, D as 1 and F as 0. It uses the semesters since
  Spring 2023, or the older ones for a course without newer grades.
- Each saved course says when its seats and times were read. Open it in myUNT to update them.
- Online classes, lessons and research without set times fit every schedule. A class whose time is
  still to be announced is left out.

## Privacy

There is no account, and the extension never asks for your myUNT password. It stays off until you
agree to what it reads, keeps and sends. It saves your courses and plans in your browser. Our server
receives course codes and some instructor names to look up grades, and class times and your preferences
to build schedules. The [privacy policy](https://d5xzg1k689gdh.cloudfront.net/privacy) has the details.

## Help

Report a problem or suggest an idea in
[GitHub issues](https://github.com/mislam09/unt-registration-plus/issues), or write to
[mohammadislam5@my.unt.edu](mailto:mohammadislam5@my.unt.edu). For questions about registration,
contact the [UNT Registrar](https://registrar.unt.edu).

## For developers

The extension and planner use TypeScript and React, the API Java and Spring Boot, the importer Python,
and PostgreSQL holds the data. With Docker running, these commands start the planner at
<http://127.0.0.1:8080/planner> with a small sample term:

```sh
docker compose build app ingest
docker compose up -d --wait app
docker compose run --rm ingest demo
```

| Page                               | What it covers                                                |
| ---------------------------------- | ------------------------------------------------------------- |
| [Contributing](CONTRIBUTING.md)    | What a change needs                                           |
| [Development](docs/development.md) | Setup, commands and tests                                     |
| [Design](docs/design.md)           | How the parts fit together and how schedules are found        |
| [Extension](docs/extension.md)     | How myUNT pages are read and what is stored                   |
| [API](docs/api.md)                 | Routes, limits and errors                                     |
| [Data](docs/data.md)               | Class and grade data and how it is imported                   |
| [Privacy](docs/privacy.md)         | What each part stores and sends                               |
| [Deployment](docs/deployment.md)   | Running it on AWS                                             |
| [Benchmarks](benchmarks/README.md) | Measurements of the schedule search, the importer and the API |

## License

The code is available under the [MIT License](LICENSE). The
[third-party notices](THIRD_PARTY_NOTICES.md) list the data and software from others.
