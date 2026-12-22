# Public search fixtures

These are reduced structural samples of the signed-out PeopleSoft pages reached through
[UNT Public Class Search](https://registrar.unt.edu/how-to-view-schedule-of-classes-online-with-myunt)
on December 19, 2026. The CSCE 1030 search yielded a title link and a table of linked options.
The samples preserve the nested visible field structure, component suffixes and repeated
section relationships. Names, class numbers and seat counts are synthetic. The “UNT
Internet Course” room label and the “None” schedule text are kept verbatim from the public
page. `class-states.html` repeats that row markup for closed, wait-listed and TBA sections,
with `<br />` line breaks where a field lists several instructors, rooms or meeting
patterns. As on the public page, each instructor but the last ends with a comma. Its rooms
and meeting times are synthetic as well. `class-sessions.html` repeats the single-component
row for a full-term section and two eight-week sections, with synthetic dates in the row's
date field.

Each row has the ten cells of myUNT's grid: option, status, session, class, meeting dates, days and
times, room, instructor, seats and an empty one for the arrow. `e2e/extension-pages.ts` builds larger
pages with the same cells and list rows at the sizes that myUNT gives them, for the parts of the
extension that depend on the layout. Its courses, people and grades are invented.

The Course Information group in `class-options.html` and the `class-detail-details.html` and
`class-detail-enrollment.html` fragments follow the visible public tabs checked December 20, 2026, and
`class-detail-meetings.html` the Meeting Information tab checked December 21, 2026. The description,
section requirement, units and meeting dates are examples. No scripts, navigation targets, form inputs,
cookies or session state are included.

Use only public, signed-out pages when refreshing these samples. Record the visible field
structure and replace listing values before adding a fixture. Never retain entire page dumps.
