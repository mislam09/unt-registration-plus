-- Both grade releases are University of North Texas records released under the Texas Public
-- Information Act. Each label credits UNT and names who requested and published the copy, and the
-- 2023–25 link is the request itself. The importer refuses a source whose stored label or URL differs.
UPDATE source SET label = 'University of North Texas, via UNT Grade Distributions'
WHERE id = 'unt-grade-distributions';
UPDATE source SET url = 'https://foia.grades.llc/schools/unt/requests/2e79c251'
WHERE id = 'unt-grades-2e79c251';
