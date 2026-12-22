-- scope says in a short phrase what the snapshot of a term covers. The example schedule of the term
-- is a list of its courses and one of the classes pinned in them. NULL where the snapshot gives none.
ALTER TABLE term
    ADD COLUMN scope text,
    ADD COLUMN example_codes text[],
    ADD COLUMN example_pinned text[],
    ADD CHECK ((example_codes IS NULL) = (example_pinned IS NULL));

-- An 'arranged' section has no set times, by arrangement with its instructor.
ALTER TABLE section
    DROP CONSTRAINT section_timing_check,
    ADD CONSTRAINT section_timing_check CHECK (timing IN ('scheduled', 'async', 'arranged', 'unknown'));

-- Inclusive dates of the sections held during part of the term, also of those without meetings. They
-- and the dates of meetings may lie outside the term's own: UNT lists its winter session under the
-- spring term, whose regular session starts later. As columns of section they would break the
-- previous planner and importer, which have to work on this schema after a rollback.
CREATE TABLE section_dates (
    term_id text NOT NULL,
    class_number text NOT NULL,
    starts date NOT NULL,
    ends date NOT NULL,
    CHECK (starts <= ends),
    PRIMARY KEY (term_id, class_number),
    FOREIGN KEY (term_id, class_number) REFERENCES section ON DELETE CASCADE
);
