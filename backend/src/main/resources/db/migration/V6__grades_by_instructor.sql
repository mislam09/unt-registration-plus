-- GET /api/v1/instructors finds an instructor's sections by name, whatever its letter case. Without
-- the index every request reads the whole table.
CREATE INDEX distribution_instructor ON distribution (lower(instructor_label));

-- The index holds an expression, which has no statistics until the table is analyzed. PostgreSQL
-- expects far more rows without them and may pass over the index. Imports are analyzed by autovacuum.
ANALYZE distribution;
