-- Least-privilege roles for the planner database. Run once with psql 15 or later as the RDS
-- master user against the planner database, before the first deployment. The passwords come
-- from the environment, so they never appear in process listings:
--
--   PLANNER_OWNER_PASSWORD=... PLANNER_APP_PASSWORD=... PLANNER_INGEST_PASSWORD=... \
--     psql "host=$DB_HOST dbname=planner user=$MASTER_USER sslmode=verify-full \
--           sslrootcert=certs/rds-global-bundle.pem" -f roles.sql
--
-- planner_owner owns the schema objects and is used only by the one-shot migration.
-- planner_app serves requests and can only read. planner_ingest reads and writes rows to
-- import catalog and grade snapshots, but cannot change the schema. Default privileges would
-- also let it write Flyway's history table, so each migration revokes every privilege but
-- SELECT on that table from roles other than its owner.
\set ON_ERROR_STOP on
\set owner_password ''
\set app_password ''
\set ingest_password ''
\getenv owner_password PLANNER_OWNER_PASSWORD
\getenv app_password PLANNER_APP_PASSWORD
\getenv ingest_password PLANNER_INGEST_PASSWORD
SELECT :'owner_password' <> '' AND :'app_password' <> '' AND :'ingest_password' <> '' AS passwords_set \gset
\if :passwords_set
\else
DO $$ BEGIN RAISE EXCEPTION 'set PLANNER_OWNER_PASSWORD, PLANNER_APP_PASSWORD and PLANNER_INGEST_PASSWORD'; END $$;
\endif
-- PostgreSQL logs the text of a failing statement, so stop before a CREATE ROLE could fail.
SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN ('planner_owner', 'planner_app', 'planner_ingest'))
    AS roles_absent \gset
\if :roles_absent
\else
DO $$ BEGIN RAISE EXCEPTION 'the planner roles already exist'; END $$;
\endif

BEGIN;
CREATE ROLE planner_owner LOGIN PASSWORD :'owner_password';
CREATE ROLE planner_app LOGIN PASSWORD :'app_password' CONNECTION LIMIT 40;
CREATE ROLE planner_ingest LOGIN PASSWORD :'ingest_password' CONNECTION LIMIT 4;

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

-- Bound runaway statements per role, in addition to the application's query timeout.
ALTER ROLE planner_app SET statement_timeout = '5s';
ALTER ROLE planner_ingest SET statement_timeout = '10min';
COMMIT;
