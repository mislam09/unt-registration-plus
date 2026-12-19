-- Least-privilege roles for the planner database. Run once as the RDS master user against
-- the planner database, before the first deployment:
--
--   psql "host=$DB_HOST dbname=planner user=$MASTER_USER sslmode=verify-full \
--         sslrootcert=certs/rds-global-bundle.pem" \
--     -v owner_password="$OWNER" -v app_password="$APP" -v ingest_password="$INGEST" \
--     -f roles.sql
--
-- planner_owner owns the schema objects that Flyway creates. planner_app serves requests
-- and can only read. planner_ingest imports catalog and grade snapshots.
\set ON_ERROR_STOP on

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
ALTER DEFAULT PRIVILEGES FOR ROLE planner_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO planner_ingest;
ALTER DEFAULT PRIVILEGES FOR ROLE planner_owner IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO planner_ingest;

-- Bound runaway statements per role, in addition to the application's query timeout.
ALTER ROLE planner_app SET statement_timeout = '5s';
ALTER ROLE planner_ingest SET statement_timeout = '10min';
