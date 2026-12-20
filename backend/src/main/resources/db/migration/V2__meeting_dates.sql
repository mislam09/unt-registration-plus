-- Inclusive dates for meetings held during part of the term. NULL means the whole term.
ALTER TABLE meeting
    ADD COLUMN starts date,
    ADD COLUMN ends date,
    ADD CHECK ((starts IS NULL) = (ends IS NULL)),
    ADD CHECK (starts <= ends);
