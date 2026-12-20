-- Least-privilege roles for the planner database. Run once with psql 15 or later as the RDS
-- master user against the planner database, before the first deployment, with each role's
-- SCRAM verifier from scram-verifier.py in the environment (docs/deployment.md shows how):
--
--   PLANNER_OWNER_VERIFIER=... PLANNER_APP_VERIFIER=... PLANNER_INGEST_VERIFIER=... \
--     psql "host=$DB_HOST dbname=planner user=$MASTER_USER sslmode=verify-full \
--           sslrootcert=certs/rds-global-bundle.pem" -f roles.sql
--
-- PostgreSQL stores a verifier given in place of a password as it is. The passwords therefore
-- never reach the server, its logs or pg_stat_statements, which records CREATE ROLE text.
--
-- planner_owner owns the schema objects and is used only by the one-shot migration.
-- planner_app serves requests and can only read. planner_ingest reads and writes rows to
-- import catalog and grade snapshots, but cannot change the schema. Default privileges would
-- also let it write Flyway's history table, so each migration revokes every privilege but
-- SELECT on that table from roles other than its owner.
\set ON_ERROR_STOP on
-- The client's shell checks the values, so a password set here by mistake is never sent.
\set verifiers_set `for v in "$PLANNER_OWNER_VERIFIER" "$PLANNER_APP_VERIFIER" "$PLANNER_INGEST_VERIFIER"; do case $v in 'SCRAM-SHA-256$'[0-9]*:*'$'*:*) ;; *) echo false; exit;; esac; done; echo true`
\if :verifiers_set
\else
DO $$ BEGIN RAISE EXCEPTION 'set PLANNER_OWNER_VERIFIER, PLANNER_APP_VERIFIER and PLANNER_INGEST_VERIFIER to the output of scram-verifier.py'; END $$;
\endif
\getenv owner_verifier PLANNER_OWNER_VERIFIER
\getenv app_verifier PLANNER_APP_VERIFIER
\getenv ingest_verifier PLANNER_INGEST_VERIFIER
-- Refuse plainly instead of through a failing CREATE ROLE.
SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN ('planner_owner', 'planner_app', 'planner_ingest'))
    AS roles_absent \gset
\if :roles_absent
\else
DO $$ BEGIN RAISE EXCEPTION 'the planner roles already exist'; END $$;
\endif

BEGIN;
CREATE ROLE planner_owner LOGIN PASSWORD :'owner_verifier';
CREATE ROLE planner_app LOGIN PASSWORD :'app_verifier' CONNECTION LIMIT 40;
CREATE ROLE planner_ingest LOGIN PASSWORD :'ingest_verifier' CONNECTION LIMIT 4;

-- Membership lets this administrator define the owner's default privileges below.
GRANT planner_owner TO CURRENT_USER;

REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO planner_owner, planner_app, planner_ingest;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO planner_owner;
GRANT USAGE ON SCHEMA public TO planner_app, planner_ingest;

ALTER DEFAULT PRIVILEGES FOR ROLE planner_owner IN SCHEMA public
    GRANT SELECT ON TABLES TO planner_app;
-- Generated keys are identity columns, which need no privileges on their sequences.
ALTER DEFAULT PRIVILEGES FOR ROLE planner_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO planner_ingest;
-- PostgreSQL lets PUBLIC execute every new function unless its owner's defaults say otherwise.
-- That default applies in every schema, so this one does too.
ALTER DEFAULT PRIVILEGES FOR ROLE planner_owner REVOKE EXECUTE ON ROUTINES FROM PUBLIC;

-- Bound runaway statements per role, in addition to the application's query timeout.
ALTER ROLE planner_app SET statement_timeout = '5s';
ALTER ROLE planner_ingest SET statement_timeout = '10min';
COMMIT;
