-- A variable-credit offering keeps its lowest credit count in credits and its highest here.
-- NULL means fixed credits.
ALTER TABLE offering
    ADD COLUMN credits_max numeric(4,1),
    ADD CHECK (credits_max IS NULL OR credits_max > credits),
    ADD CHECK (credits_max BETWEEN 0 AND 30);
