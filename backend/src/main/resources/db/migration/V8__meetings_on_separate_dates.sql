-- A class that meets on a few weekends has a meeting for each, at the same time on other dates. So
-- the weekday and the start no longer tell the meetings of a section apart.
ALTER TABLE meeting
    DROP CONSTRAINT meeting_pkey,
    ADD UNIQUE NULLS NOT DISTINCT (term_id, class_number, day, start_min, starts);
