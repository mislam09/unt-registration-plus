<div align="center">

<img src="extension/icons/128.png" alt="" width="88">

# UNT Registration Plus

**See professors' past grades inside myUNT, and build a schedule that fits.**

<a href="https://chromewebstore.google.com/detail/cdadjcjfpbaajpdhpnjpolccbkmgnkna"><img src="docs/images/add-to-chrome.svg" alt="Add to Chrome" height="52"></a>

Free in the [Chrome Web Store](https://chromewebstore.google.com/detail/cdadjcjfpbaajpdhpnjpolccbkmgnkna), for Chrome on a computer

[Website](https://untregistrationplus.app) ·
[Try the planner](https://untregistrationplus.app/planner) ·
[User guide](docs/user-guide.md)

</div>

![A course's class options in myUNT with the extension's panel above them. The panel compares the instructors by average GPA, grades and number of students. Each option below has a Save button.](docs/images/extension-panel.png)

## What it does

- **Past grades where you search.** Every course in myUNT class search shows its average GPA, its grades
  and who taught it recently.
- **Professors side by side.** Compare average GPA, grades and number of students, with a link to
  reviews.
- **Schedules without conflicts.** Save the classes you like and compare up to five weeks that fit your
  hours, your professors and your time off.
- **Ready to register.** Copy the class numbers into myUNT, or download a calendar file.

![The planner's week with one of several schedules. The classes show their times, rooms and instructors with average GPAs.](docs/images/planner-week.png)

## Get started

1. **[Add it to Chrome](https://chromewebstore.google.com/detail/cdadjcjfpbaajpdhpnjpolccbkmgnkna)**
   and select **Agree and turn on**.
2. Search for a course in myUNT, open it and select **Save** beside each class you would take.
3. Select **Open planner**, pick a schedule and register in myUNT with its class numbers.

## Grades and privacy

The grades are UNT public records through Fall 2025, for sections of five or more students. The
[user guide](docs/user-guide.md) explains how the averages are counted.

There is no account, and your courses and plans stay in your browser. The
[privacy policy](https://untregistrationplus.app/privacy) says what is sent to look up grades and build
schedules.

## Help

Report a problem in [GitHub issues](https://github.com/mislam09/unt-registration-plus/issues), or write to
[mohammadislam5@my.unt.edu](mailto:mohammadislam5@my.unt.edu).

## For developers

The extension and planner use TypeScript and React, the API Java and Spring Boot, the importer Python,
and PostgreSQL holds the data. [Development](docs/development.md) has the commands to run it all.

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
