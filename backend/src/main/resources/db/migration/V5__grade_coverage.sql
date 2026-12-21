-- Grade codes are stored as released, including codes outside UNT's published grading system and
-- one released code written without letters ('***').
ALTER TABLE grade_count DROP CONSTRAINT grade_count_grade_check,
    ADD CONSTRAINT grade_count_grade_check CHECK (grade ~ '^[!-~]{1,5}$');

-- For each course and semester of a grade release, how many sections the planner shows and, for
-- each reason the importer left sections out, how many it left out. students is the enrollment of
-- those sections. It is null for sections that list no grades at all, whose students are mostly
-- graded in another section. Sections under five students are hidden for privacy and have no
-- status here, so nothing stored depends on them. A course and semester without rows here was
-- imported before these counts were recorded. Like every table, it takes the owner's default
-- privileges (infrastructure/aws/roles.sql): the app reads, the importer writes.
CREATE TABLE grade_coverage (
    batch_id bigint NOT NULL REFERENCES import_batch,
    period text NOT NULL,
    course_code text NOT NULL REFERENCES course,
    convention text NOT NULL,
    status text NOT NULL CHECK (status IN ('shown', 'no_grades', 'missing_instructor',
        'ambiguous_instructor', 'blank_grade', 'zero_count', 'duplicate_grade', 'enrollment_mismatch')),
    sections integer NOT NULL CHECK (sections > 0),
    students integer CHECK (students >= 5),
    CHECK ((students IS NULL) = (status = 'no_grades')),
    PRIMARY KEY (batch_id, period, course_code, status)
);

CREATE INDEX grade_coverage_course_period ON grade_coverage (course_code, period);
