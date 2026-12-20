-- Change the password of one role created by roles.sql. Run with psql 15 or later as the same
-- administrator, with the role's name and the SCRAM verifier of its new password from
-- scram-verifier.py in the environment (docs/deployment.md shows how):
--
--   PLANNER_ROLE=planner_app PLANNER_VERIFIER=... psql "host=$DB_HOST dbname=planner \
--     user=$MASTER_USER sslmode=verify-full sslrootcert=certs/rds-global-bundle.pem" -f rotate-role.sql
--
-- As in roles.sql, only the verifier reaches the server, its logs and pg_stat_statements.
\set ON_ERROR_STOP on
-- The client's shell checks the values, so a password set here by mistake is never sent.
\set valid `case "$PLANNER_ROLE" in planner_owner|planner_app|planner_ingest) ;; *) echo false; exit;; esac; case "$PLANNER_VERIFIER" in 'SCRAM-SHA-256$'[0-9]*:*'$'*:*) echo true;; *) echo false;; esac`
\if :valid
\else
DO $$ BEGIN RAISE EXCEPTION 'set PLANNER_ROLE to planner_owner, planner_app or planner_ingest and PLANNER_VERIFIER to the output of scram-verifier.py'; END $$;
\endif
\getenv role PLANNER_ROLE
\getenv verifier PLANNER_VERIFIER
ALTER ROLE :"role" PASSWORD :'verifier';
