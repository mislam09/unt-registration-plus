-- Least-privilege roles for the planner database. deploy.sh runs this as the superuser before
-- every migration, with each role's SCRAM verifier from scram-verifier.py in the environment.
-- It creates missing roles and sets every password and grant again, so a changed password and
-- a restored database take effect with the next deployment.
--
-- PostgreSQL stores a verifier given in place of a password as it is. The passwords therefore
-- never reach the server or its logs.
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

BEGIN;
SELECT format('CREATE ROLE %I LOGIN', name)
    FROM unnest(ARRAY['planner_owner', 'planner_app', 'planner_ingest']) AS name
    WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name) \gexec
ALTER ROLE planner_owner PASSWORD :'owner_verifier';
ALTER ROLE planner_app PASSWORD :'app_verifier' CONNECTION LIMIT 40;
ALTER ROLE planner_ingest PASSWORD :'ingest_verifier' CONNECTION LIMIT 4;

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

-- PostgreSQL also lets PUBLIC create large objects, so a role that can only read tables could
-- fill the disk with them.
REVOKE EXECUTE ON FUNCTION lo_creat(integer), lo_create(oid), lo_from_bytea(oid, bytea) FROM PUBLIC;

-- Bound runaway statements per role, in addition to the application's query timeout. A session
-- can lift the timeouts, but not the limit on the files that a large sort writes.
ALTER ROLE planner_app SET temp_file_limit = '64MB';
ALTER ROLE planner_app SET statement_timeout = '5s';
ALTER ROLE planner_ingest SET statement_timeout = '10min';
COMMIT;
-- Applies a pg_hba.conf that a release changed.
SELECT pg_reload_conf() \g /dev/null
