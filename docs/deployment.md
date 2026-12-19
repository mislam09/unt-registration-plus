# Deploying on AWS

The production layout is one EC2 instance running the planner container behind Caddy,
with PostgreSQL on RDS. Files live in [infrastructure/aws](../infrastructure/aws). The
configuration is rehearsed locally by `verify-local.sh` (below). Creating the AWS
resources incurs charges and is a separate, manual step.

```text
browser / extension ──HTTPS──▶ EC2: Caddy :443 ──▶ planner :8080 ──TLS (verify-full)──▶ RDS PostgreSQL
                                     (Let's Encrypt)    (Flyway at startup)                 (private subnets)
```

## Resources

| Resource | Settings |
| --- | --- |
| EC2 | Ubuntu 24.04 LTS. Graviton (`t4g.small` or larger) or x86. 20 GiB gp3. Public subnet with an Elastic IP. |
| Security group `planner-web` | Inbound 80 and 443 from anywhere. No SSH; use Session Manager. |
| RDS | PostgreSQL 17, `db.t4g.micro` or larger, storage encrypted, automated backups, **not** publicly accessible, DB subnet group across two private subnets, initial database `planner`. Keep `rds.force_ssl=1` (the default for PostgreSQL 15 and later). |
| Security group `planner-db` | Inbound 5432 only from `planner-web`. |
| IAM instance profile | `AmazonSSMManagedInstanceCore` plus `ssm:GetParameter` on `arn:aws:ssm:REGION:ACCOUNT:parameter/unt-planner/*`. |
| DNS | An A record for the planner hostname pointing at the Elastic IP. Caddy needs it before it can obtain a certificate. |

## First deployment

1. Connect with Session Manager, clone the repository and prepare the host.

   ```sh
   git clone https://github.com/mislam09/unt-course-planner.git && cd unt-course-planner
   sudo infrastructure/aws/bootstrap-ubuntu.sh   # then log out and back in
   ```

2. Store three generated passwords as SecureString parameters, for example
   `aws ssm put-parameter --type SecureString --name /unt-planner/db/app-password --value "$(openssl rand -hex 24)"`,
   and likewise `owner-password` and `ingest-password`.

3. Create the least-privilege roles once, as the RDS master user. `planner_owner` owns the
   schema and runs Flyway, `planner_app` can only read, and `planner_ingest` imports data.

   ```sh
   cd infrastructure/aws && mkdir -p certs
   curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o certs/rds-global-bundle.pem
   get() { aws ssm get-parameter --with-decryption --name "/unt-planner/db/$1" --query Parameter.Value --output text; }
   psql "host=$DB_HOST dbname=planner user=$MASTER_USER sslmode=verify-full sslrootcert=certs/rds-global-bundle.pem" \
     -v owner_password="$(get owner-password)" -v app_password="$(get app-password)" \
     -v ingest_password="$(get ingest-password)" -f roles.sql
   ```

4. Copy `.env.example` to `.env`, set the hostname and RDS endpoint, and run `chmod 600 .env`.
   Leave the passwords blank to read them from the parameters named there.

5. Run `./deploy.sh`. It builds both images from the checkout, tags them with the commit,
   starts the stack, lets Flyway migrate as `planner_owner`, and waits for
   `https://HOST/api/v1/health` through Caddy.

6. Import data as `planner_ingest`. A catalog snapshot must be mounted into the container.

   ```sh
   docker compose --env-file .env --profile tools run --rm -v "$PWD/data:/data:ro" ingest catalog /data/term.json
   docker compose --env-file .env --profile tools run --rm ingest grades
   ```

7. Build the extension against the public API with
   `VITE_API_BASE=https://HOST/api/v1 npm run build` and load `dist/extension`.

## Updates and rollback

Run `git pull && infrastructure/aws/deploy.sh`. Earlier images stay on the host under their
commit tags. To roll back without rebuilding, run
`PLANNER_IMAGE=unt-planner-app:OLDSHA docker compose --env-file .env up -d --wait app proxy`.
Flyway migrations only move forward, so roll back across a schema change by restoring an RDS
snapshot taken before the deployment. To run images built elsewhere, push them to ECR, set
`PLANNER_IMAGE` and `INGEST_IMAGE` in `.env`, and use `./deploy.sh --pull`. Build both
architectures with `docker buildx build --platform linux/arm64,linux/amd64`.

## Operations

- Logs: `docker compose --env-file .env logs app proxy`. Container logs rotate at 5 × 10 MB.
  Caddy access logging is off, so client addresses are not recorded.
- Containers run read-only without Linux capabilities, except `NET_BIND_SERVICE` for Caddy.
  The application user cannot write to the database, and `planner_app` has a 5 s statement timeout.
- Backups come from RDS automated backups. Take a manual snapshot before migrations.
- Security updates for the host install through `unattended-upgrades`. Rebuild images
  periodically to pick up base image fixes.

## Local rehearsal

Run `infrastructure/aws/verify-local.sh` with Docker running. It creates a disposable
Compose project with a PostgreSQL 17 container that rejects connections without TLS and
presents a certificate from a throwaway CA. It applies `roles.sql` as a non-superuser
administrator, runs `deploy.sh` with `PLANNER_DOMAIN=localhost` (Caddy's local CA) on port
18443, imports the demo as `planner_ingest`, then checks HTTPS search and schedule
generation, the HSTS header, TLS on every application session, that `planner_app` cannot
insert, that `planner_ingest` cannot create tables, and that plaintext connections are
refused. It removes the project and its volumes on exit.
