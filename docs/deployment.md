# Deploying on AWS

The production layout is one EC2 instance running the planner container behind Caddy,
with PostgreSQL on RDS. Files live in [infrastructure/aws](../infrastructure/aws). The
configuration is rehearsed locally by `verify-local.sh` (below). Creating the AWS
resources incurs charges and is a separate, manual step. None has been created yet, so
nothing below has run on AWS, and the [local rehearsal](#local-rehearsal) lists what the
rehearsal leaves untested.

```text
browser / extension ──HTTPS──▶ EC2: Caddy :443 ──▶ planner :8080 ──TLS (verify-full)──▶ RDS PostgreSQL
                                     (Let's Encrypt)    (planner_app,                       (private subnets)
                                                         read only)
                               deploy.sh ──▶ migrate (one-shot, planner_owner) ──TLS──▶ RDS PostgreSQL
```

## Resources

| Resource                     | Settings                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EC2                          | Ubuntu 24.04 LTS. Graviton (`t4g.small` or larger) or x86. 20 GiB gp3. Public subnet with an Elastic IP. IMDSv2 required with a hop limit of 1 (see [Instance metadata](#instance-metadata)). Docker Engine 27 or later (see [Client addresses and IPv6](#client-addresses-and-ipv6)).                                                       |
| Security group `planner-web` | Inbound 80 and 443 from anywhere. No SSH; use Session Manager.                                                                                                                                                                                                                                                                               |
| RDS                          | PostgreSQL 17, `db.t4g.micro` or larger, storage encrypted, automated backups, **not** publicly accessible, DB subnet group across two private subnets, initial database `planner`. Keep `rds.force_ssl=1` (the default for PostgreSQL 15 and later).                                                                                        |
| Security group `planner-db`  | Inbound 5432 only from `planner-web`.                                                                                                                                                                                                                                                                                                        |
| IAM instance profile         | `AmazonSSMManagedInstanceCore`, which covers Session Manager and already allows `ssm:GetParameter` on every parameter. To limit reads to `parameter/unt-planner/*`, attach a copy of that policy without the parameter actions plus a grant scoped to that path. Add `AmazonEC2ContainerRegistryReadOnly` only when pulling images from ECR. |
| DNS                          | An A record for the planner hostname pointing at the Elastic IP, and an AAAA record if the instance has an IPv6 address. Caddy needs them before it can obtain a certificate.                                                                                                                                                                |

The planner runs as many searches at once as the container has processors, and at least
two. Each client address may have fewer requests in flight than that, so a two-vCPU
`t4g.small` runs two searches and admits one request per address at a time. A second
request from the address, such as another student's behind the same campus address, waits up
to 200 ms for the first to finish and otherwise returns 429.

Each address pays rate-limit tokens for its search time, which holds it to about a fifth of
one slot over time, so about ten addresses sending costly searches could keep both slots
busy. A search of 50 ms or more also charges its address for a minute, as do shorter
searches sent faster than the address's tokens allow over time, once their time, less 100 ms
a second, adds up to 200 ms. Sixteen charged /64 networks in an IPv6 /48 charge the whole
/48, so moving to other /64 networks escapes the charge only for about sixteen searches a
minute, and once four are charged, those searches take the free slot only when no address
outside a flagged /48 is waiting for it (see [API](api.md#generate-schedules)). Searches
from charged addresses share one slot, which keeps the other for addresses that were not
charged. A campus address sending ordinary searches shorter than 50 ms, such as a 12 ms
search four times a second or a 19 ms one three times a second, is not charged, nor are IPv6
students in a /48 whose own /64 networks are not, however many there are. Its tokens still
limit such an address over time, after its burst of 60, to about 3.2 of those 12 ms searches
a second or 2.9 of the 19 ms ones. A search of 50 ms or more, which ordinary searches of
many courses can take, still charges its address. One /64 network that sends such searches,
such as a hostile neighbour's, charges only itself, and so do up to fifteen, but sixteen
that do so within a minute charge their whole /48, a campus network included, and its
students then share the charged slot until fewer than sixteen were charged within the last
minute. A single subscriber holding a /60 or more can reach sixteen alone, and so charge every
other subscriber in its provider's /48. From four, the campus students wait for the free slot
behind uncharged addresses outside a flagged /48, and in arrival order with other flagged
/48s. A search that only finds the free slot stops after 50 ms, so the slot soon frees
again whoever holds it, and requests waiting for a slot take one in the order they arrived.

In one-minute tests of a two-slot planner, attackers sent requests whenever allowed, most of
them searches crafted to run until the one-second time limit. Meanwhile ordinary clients
sent, each from one IPv4 address, a three-course preview every 0.5 s, a five-course preview
every second, answered in a median of 16 to 25 ms in most runs, and a six-course preview
with ten options a course three times a second, answered in 1 to 2 ms. Five /64 networks of
one IPv6 /48 sent that six-course preview three times a second between them, and one /64
sent the three-course preview every 0.5 s while another /64 of its /48 sent the five-course
preview every 5 s. The table gives how many of the 555 ordinary requests after the first
10 s got 429 in each run, before and after the changes to charges and waiting described
above. The runs shared a 12-core machine with other work, so their response times are upper
bounds, and the counts vary from run to run, most of all where searches near 50 ms decide
whether an address is charged.

| Attack                                                                                                                                                   | Before        | After         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------- |
| Ten /64 networks in different /48s, each with two requests at a time                                                                                     | 0             | 0             |
| Eight requests at a time, rotating through 64 /64 networks of one /56                                                                                    | 283           | 0             |
| The same, rotating through 128 /64 networks                                                                                                              | 524           | 0             |
| The same, rotating through 256 /64 networks                                                                                                              | 554           | 0             |
| The same, rotating through 64, 128 or 256 /64 networks of one /48, each in a new /56                                                                     | 274, 508, 552 | 0, 0, 0       |
| Thirty /64 networks, one request at a time, each search 20 to 40 ms                                                                                      | 235, 279      | 77, 100       |
| Eight requests at a time from ten /48s, with a new /56 and /64 for each, while two addresses send costly searches                                        | 548, 555      | 0, 0          |
| The same from twenty /48s                                                                                                                                | 550, 555      | 0, 0          |
| Eight requests at a time, rotating through 256 IPv4 addresses of a /24                                                                                   | 555           | 11            |
| Eight requests at a time, rotating through 256 /48 networks                                                                                              | 555, 554      | 14, 12        |
| The same, rotating through 1,024 /48 networks                                                                                                            | 555, 555      | 276, 279      |
| The same, rotating through 1,024 IPv4 addresses in 256 /24s                                                                                              | 555           | 260           |
| The same, rotating through 4,096 /48 networks                                                                                                            | 555           | 370, 353, 346 |
| 48 connections sending valid 217 KB previews with short searches, rotating through 256 IPv4 addresses of a /24, while two addresses send costly searches | 8, 10         | 18, 15        |
| The same, rotating through 1,024 /48 networks                                                                                                            | 0             | 0             |
| 150 connections sending those previews, rotating through 4,096 IPv4 addresses, with the same two addresses                                               | 0             | 0             |

On a four-slot planner with twelve requests at a time, rotating through 256 /48 networks got
506 ordinary requests refused before and 9 after, rotating through 1,024 /48 networks 543
and 179, and rotating through 1,024 IPv4 addresses 549 and 195. Ten and twenty /48s with a
new /56 and /64 for each request, while four addresses sent costly searches, got 546 and 549
refused before and none after. In the runs with 48 connections from one /24, all refused
ordinary requests, before and after, were five-course previews refused as busy, whose
medians rose to 28 to 58 ms. A tenth of their answers took more than 90 ms, and since the
changes a search of 50 ms charges its address and leaves it the charged slot.

An attacker that rotates through IPv4 addresses or IPv6 /48s is charged by each search that
reaches 50 ms, so each address or network gets about one search in the free slot a minute.
Rotating through 256 of them had 11 to 22 of the 555 ordinary requests refused across repeat
runs, and through about 1,000, 260 to 279 on two slots and 179 to 195 on four. IPv4
addresses are not grouped, because many students can share a /24 behind campus or carrier
address pools. Spacing
searches does not escape a /48's charge, which counts its charged /64 networks rather than
its search time: ten /48s sending 15 costly searches a second between them, each from a new
/56 and /64, had 210 of them run in the minute, and twenty /48s sending 30 a second, 366,
about sixteen a minute in each /48 and the rest in the charged slot. No ordinary request was
refused in either run, because the /48s were flagged and their searches took the free slot
only when no ordinary request waited for it. Before the changes, 122 ran in each, and 532
and 555 ordinary requests were refused. The planner keeps search time, loads and charges for
the 4,096 most recently seen addresses, and the charged /64 networks of up to 4,096 recently
used /48 networks, so an attacker that rotates through more comes round again after its
charges are forgotten. Rotating through 4,096 /48s had somewhat more ordinary requests
refused than rotating through 1,024, 346 to 370.

Thirty addresses that each kept within their tokens with searches of 20 to 40 ms were not
charged, as a busy campus address is not, and had 77 and 100 ordinary requests refused in
two runs. A drain a quarter as fast charged them, and none were refused, but it also charged
a campus address sending a 12 ms search about 3.5 times a second at random intervals. In
one-minute runs while two addresses sent costly searches whenever allowed, that address had
51 of 168 requests refused with the slower drain and one, over its rate, with the current
one, as before the changes. In the same conditions, twenty /64 networks of one /48 sending
12 ms searches 14 times a second between them had none of 698 requests refused, against 80
when networks were charged by their summed search time. Five /64 networks of another /48
sending the six-course preview three times a second between them, and a sixth sending a
12 ms search every second, had none of 205 refused while a seventh /64 of their /48 sent
costly searches whenever allowed, against 103 of 192 when networks were charged by their
summed search time and none before the changes.

Five /64 networks of a campus /48 that each sent a search of about 100 ms every 30 s, such
as one for seven saved courses with five sections each, flagged the /48 but did not charge
it. While twenty other /64 networks of that /48 sent 12 ms searches 14 times a second
between them and two IPv4 addresses sent costly searches whenever allowed, none of 693 of
those 12 ms requests were refused in two runs, as before the changes, against 247 and 250
when four charged /64 networks charged their /48. With two campus IPv4 addresses also
sending 12 ms searches and six-course previews, 2 of 1,078 were refused, both over the rate
of the address sending 12 ms searches, against 235. Twelve such /64 networks, two in each of
six /56s, had none refused in two runs, against 296 and 297, and with no costly searches
from other addresses, the five had none refused, against 21 and 27. When an attacker also
sent eight requests at a time from twenty other /48s, each from a new /56 and /64, none of
about 1,080 campus requests were refused in two runs, against 1,028 before the changes and
601 when four charged /64 networks charged their /48. Twenty-four such /64 networks within a
minute charge the /48, and in the first conditions had 254 of 693 requests refused, against
none before the changes. Charging a /48 only at thirty-two charged /64 networks had none of
those refused, but 108 of 1,079 campus requests refused under the twenty-/48 attack, because
the attacker's /48s then stayed flagged for longer and the campus searches waited behind
theirs.

Under the 150-connection flood, ordinary requests waited longer before and after, with
medians of 74 to 126 ms before and 84 to 120 ms after, and the health check answered in a
median of 51 and 54 ms and at most 98 and 109 ms. Eighty connections from ten /24 networks,
each request a costly search from a new address, while two more connections kept the slots
busy with costly searches, kept every request thread waiting for a slot, and the health
check answered in a median of 101 ms and at most 222 ms. More processors add slots, and a
smaller `token-solver-time` lowers each address's share and how long a search may hold the
free slot.

Catalog and grade reads have a separate budget per address, by default a burst of 300 and
then one request per 50 ms, five times the scheduling budget. These defaults rest on local
measurements with the demo term. The planner's Playwright suite, running two tests at a
time against one API, sent it 170 catalog reads in 22.6 s from one address, at most 18 in
any second, and passes with the default limits. A scripted session at a brisk pace, which
typed two searches at 120 and 250 ms a key, turned the open-sections filter on and off,
opened each of twelve courses with its grade history, cleared the example plan, saved six
courses and reloaded three times, sent 43 reads and 10 scheduling requests in about 19 s,
at most 23 reads in any 10 s. Three runs sent the same requests in 18.9 to 19.1 s. Replayed
against each limit, those request times show the catalog limit admitting every request of
15 such sessions starting at the same moment, and of 8 sessions repeated back to back
without pause for an hour, against 8 and 7 for the scheduling limit, so students behind
one campus address with that mix of requests reach the scheduling limit first.

The API reference lists the [scheduling](api.md#generate-schedules) and
[catalog](api.md#catalog-request-limits) limits and the variables that change them, such as
`PLANNER_SCHEDULE_SOLVER_SLOTS` and `PLANNER_CATALOG_CLIENT_BURST`. The `.env` file only
fills in values in `compose.yaml` and does not reach the planner, so set them on the `app`
service in a `compose.override.yaml` beside `compose.yaml`. Docker Compose merges that file
into every command `deploy.sh` runs, Git ignores it, and `verify-local.sh` does not read it.

```yaml
services:
  app:
    environment:
      PLANNER_SCHEDULE_SOLVER_SLOTS: '4'
```

### Instance metadata

The instance role can read the database passwords in SSM, the schema owner's included, so
no container may obtain the role's credentials from the instance metadata service. Require
IMDSv2 with a hop limit of 1, when launching the instance or afterwards. Token responses
then expire one hop short of the containers, which sit behind Docker's bridge, and requests
without a token are refused. A hop limit of 2, the default for AMIs that require IMDSv2,
lets containers through.

```sh
aws ec2 modify-instance-metadata-options --instance-id INSTANCE_ID --http-tokens required \
  --http-put-response-hop-limit 1 --http-endpoint enabled
```

Before each deployment `deploy.sh` tries to obtain a token, and metadata without one, from a
container of the planner image on the planner's network, waiting up to 5 s for each answer,
and stops before migrating or replacing any container if either succeeds. Only a failed
connection, an HTTP error or no answer within 5 s counts as unreachable. If the image has no
`curl`, or `curl` fails in any other way, `deploy.sh` stops with `cannot run the instance
metadata check`.

`PLANNER_METADATA_URL` replaces the address that `deploy.sh` checks, so that the
[local rehearsal](#local-rehearsal) can point it at a stand-in service, and the real service
then goes unchecked. It is for rehearsals only; never set it on the instance. Whenever it is
not empty, `deploy.sh` prints a warning that names it to standard error.

## First deployment

1. From a workstation or AWS CloudShell with permission to write parameters, store three
   generated passwords as SecureString parameters. The instance role can only read them.
   The value travels through a pipe, not the `aws` command line.

   ```sh
   for name in owner app ingest; do
     openssl rand -hex 24 | tr -d '\n' | aws ssm put-parameter --type SecureString \
       --name "/unt-planner/db/$name-password" --value file:///dev/stdin
   done
   ```

2. Connect to the instance with Session Manager, clone the repository and prepare the host.
   The repository is private, so an anonymous clone fails. Give the instance read access in
   one of these two ways, and keep the credential off the command line, where the shell
   history and the process list would record it.

   - A deploy key reads only this repository and suits repeated `git pull`. Create it on the
     instance, add the public key under the repository's **Settings › Deploy keys** without
     write access, and clone over SSH. `git clone -c` stores the key's command in the clone's
     settings for later pulls. When `ssh` asks whether to trust `github.com`, compare the
     fingerprint with those GitHub publishes. Delete the deploy key on GitHub to revoke it.

     ```sh
     ssh-keygen -t ed25519 -N '' -C unt-planner-deploy -f ~/.ssh/unt-planner-deploy
     cat ~/.ssh/unt-planner-deploy.pub
     git clone -c core.sshCommand='ssh -i ~/.ssh/unt-planner-deploy -o IdentitiesOnly=yes' \
       git@github.com:mislam09/unt-course-planner.git && cd unt-course-planner
     ```

   - A fine-grained personal access token limited to this repository, with read-only
     **Contents** access and a short expiry, such as one day. Read it without echo and hand
     it to Git through a credential helper that reads the environment, so it reaches neither
     the history nor the clone's settings. A later `git pull` needs a new token passed the
     same way.

     ```sh
     printf 'Token: '; stty -echo; read -r GITHUB_TOKEN; stty echo; echo; export GITHUB_TOKEN
     git -c credential.helper= \
       -c credential.helper='!f() { echo username=x-access-token; echo "password=$GITHUB_TOKEN"; }; f' \
       clone https://github.com/mislam09/unt-course-planner.git && cd unt-course-planner
     unset GITHUB_TOKEN
     ```

   Then prepare the host.

   ```sh
   sudo infrastructure/aws/bootstrap-ubuntu.sh   # then log out and back in
   ```

   To keep the source and any repository credential off the instance, deploy images built
   elsewhere with `./deploy.sh --pull`, as described under [Registry images](#registry-images).
   That mode builds nothing and reads no Git metadata, so the instance needs only the files
   in `infrastructure/aws` and the image names in `.env`. One way to copy the files through
   Session Manager alone is to pack them on a workstation with a checkout, upload the
   archive to an S3 bucket and print a link that expires after ten minutes:

   ```sh
   git archive --format=tar.gz -o unt-planner-aws.tar.gz HEAD:infrastructure/aws
   aws s3 cp unt-planner-aws.tar.gz s3://BUCKET/unt-planner-aws.tar.gz
   aws s3 presign s3://BUCKET/unt-planner-aws.tar.gz --expires-in 600
   ```

   On the instance, unpack the archive into a new directory and prepare the host from
   there. Then delete the object with `aws s3 rm` from the workstation.

   ```sh
   mkdir unt-planner && cd unt-planner && curl -fsSL 'LINK' | tar -xz
   sudo ./bootstrap-ubuntu.sh   # then log out and back in
   ```

   The later steps run in that directory: `.env` goes beside `deploy.sh`, step 4 starts at
   `mkdir -p certs` without `cd infrastructure/aws`, and step 5 runs `./deploy.sh --pull`
   in place of `./deploy.sh` once both images are in the registry.

3. Copy `infrastructure/aws/.env.example` to `infrastructure/aws/.env`, set the hostname and
   RDS endpoint, and run `chmod 600 infrastructure/aws/.env` (in the archive layout,
   `chmod 600 .env`). `deploy.sh` refuses a settings file that its group or other users can
   access. Leave the passwords blank to read them from the parameters named there. `.env` is
   the source of truth for the settings it names. Docker Compose prefers variables exported
   in the shell, even empty ones, to the file, so `deploy.sh` stops when the environment
   gives one of those settings, or `PLANNER_DOMAIN`, `HTTPS_PORT`, `PGSSLMODE` or
   `DB_CA_FILE`, another value, such as a `DB_PORT` exported from the repository root's
   `.env` for local development. Only the passwords, the image names and `COMPOSE_PROFILES`,
   which `deploy.sh` resolves itself, are exempt.

4. Create the least-privilege roles once, as the RDS master user, with `psql` 15 or later
   (Ubuntu 24.04 installs 16). `planner_owner` owns the schema and is used only by the
   one-shot migration, `planner_app` can only read, and `planner_ingest` reads and writes
   rows but cannot change the schema or Flyway's history table. `scram-verifier.py` turns
   each password into a SCRAM-SHA-256 verifier on the instance, and `roles.sql` creates the
   roles from those verifiers, so no password reaches PostgreSQL (see [Secrets](#secrets)).
   `roles.sql` reads the verifiers from the environment and stops without changing anything
   if one is missing or is not a verifier, or if the roles already exist; change passwords
   later as described in [Rotating passwords](#rotating-passwords). Replace `postgres`
   with the master user name chosen when the database was created; `psql` prompts for its
   password.

   ```sh
   cd infrastructure/aws && mkdir -p certs
   curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o certs/rds-global-bundle.pem
   DB_HOST=$(sed -n 's/^DB_HOST=//p' .env) MASTER_USER=postgres
   verifier() {
     aws ssm get-parameter --with-decryption --name "/unt-planner/db/$1-password" \
       --query Parameter.Value --output text | python3 scram-verifier.py
   }
   PLANNER_OWNER_VERIFIER=$(verifier owner) PLANNER_APP_VERIFIER=$(verifier app) \
     PLANNER_INGEST_VERIFIER=$(verifier ingest) \
     psql "host=$DB_HOST dbname=planner user=$MASTER_USER sslmode=verify-full sslrootcert=certs/rds-global-bundle.pem" \
     -f roles.sql
   ```

5. Run `./deploy.sh`. It builds both images from the checkout and tags them with the
   commit. It then runs the `migrate` service, a one-shot container of the planner image
   that applies Flyway migrations as `planner_owner` and exits without starting the web
   server. Only then does it start the planner as `planner_app` with
   `PLANNER_FLYWAY_MODE=validate`, which refuses to start unless every migration in the image
   has been applied and never changes the schema, and it waits for
   `https://HOST/api/v1/health` through Caddy. It records the deployed image tags in
   `.deployed` beside the script.

6. Import data as `planner_ingest`. `./deploy.sh compose` runs Docker Compose with the same
   settings, SSM passwords and image tags as the deployment. Mount a catalog snapshot into
   the container to import it.

   ```sh
   ./deploy.sh compose --profile tools run --rm -v "$PWD/data:/data:ro" ingest catalog /data/term.json
   ./deploy.sh compose --profile tools run --rm ingest grades --release all
   ```

7. Build the extension against the public API with
   `VITE_API_BASE=https://HOST/api/v1 npm run build` and load `dist/extension`.

## Updates and rollback

On a host with a checkout, run `git pull && infrastructure/aws/deploy.sh`, passing a new
token to `git pull` as in step 2 of the [first deployment](#first-deployment) if the clone
used one. Each deployment runs the migration step before replacing the running planner. The
step applies all pending migrations in one transaction, so if one fails, none of them is
applied and the previous container keeps serving the schema it was built for. Earlier images
stay on the host, tagged with the short commit that `git rev-parse --short HEAD` printed
when they were built, so `./deploy.sh --revision SHORT_SHA` rolls back without rebuilding. A
full commit hash names no image. `docker image ls unt-planner-app` lists the tags on the
host, and `.deployed` beside `deploy.sh` names the images deployed last. A host that runs
registry images rolls back through `.env` instead, as described [below](#registry-images).
An older image validates against a schema with newer migrations, but Flyway migrations only
move forward, so roll back across an incompatible schema change by restoring an RDS snapshot
taken before the deployment.

The first deployment with migration V5, which adds grade coverage, needs two more steps.
Grades imported before it leave out every section with a code such as WA and have no
coverage counts, so run the grade import again with
`./deploy.sh compose --profile tools run --rm ingest grades --release all`. Until it runs,
the grade history says for each semester that no count of left-out sections was recorded.
`/api/v1/grades` now returns an object with `records` and `coverage` instead of the records
array, which earlier extension builds cannot read, so rebuild the extension as in step 7
and reload it, and reload any planner tab left open across the deployment. Rolling back
past this revision needs the matching earlier extension build. A grade import run with the
earlier ingest image while such a rollback is deployed replaces the grade records under its
own rules and leaves the coverage counts in place, so after rolling forward again the grade
history pairs those records with counts that describe the newer rules, such as sections with
WA counted as shown. Run the grade import again after rolling forward past such a rollback.
It finds the stored records under another import batch, so it does not treat the run as a
replay, and it replaces both the records and the coverage counts of the semesters it covers.

To apply an image's migrations without deploying it, name the image:
`PLANNER_IMAGE=unt-planner-app:SHORT_SHA ./deploy.sh compose --profile tools run --rm migrate`.
Without `PLANNER_IMAGE` the command uses the deployed image, whose migrations are already
applied. Only images labelled `dev.untplanner.migrate-command` have the command. An image
without the label would ignore it and start a web server that holds the owner's password and
never exits. While the image that `deploy.sh compose` would use, `PLANNER_IMAGE` or else the
deployed one, lacks the label, it refuses the commands that create a `migrate` container:
`run`, `up`, `create`, `scale` and `watch` with an argument `migrate` or `migrate=N` after
the command, and `up`, `create` and `watch` while the `tools` profile, or `*`, is enabled.
Like Compose, it takes the profiles from `--profile`, else `COMPOSE_PROFILES`, else the
settings file. It does not check `start` and `restart`, which only reuse existing
containers. The commands it checks stop with `is not on this host` until the image is on the
host, so pull one from a registry first with
`PLANNER_IMAGE=IMAGE ./deploy.sh compose --profile tools pull migrate`.

Images built before the planner had a `migrate` command ignore that argument and start the
web server, so the migration step would never finish, and the web server would run with the
owner's credentials. They lack the image label `dev.untplanner.migrate-command`, and
`deploy.sh` skips the step for them, with `--revision` and `--pull` alike, and says so.
Such an image is only fit as a rollback target: it ignores `PLANNER_FLYWAY_MODE` and
migrates at startup as `planner_app`, which succeeds only because the later image already
applied every migration it contains.

### Registry images

To run images built elsewhere, push both to ECR from a machine with Docker Buildx, set
`PLANNER_IMAGE` and `INGEST_IMAGE` in `.env`, and run `./deploy.sh --pull`, which logs in to
ECR with the instance role first.

```sh
registry=ACCOUNT.dkr.ecr.REGION.amazonaws.com tag=$(git rev-parse --short HEAD)
aws ecr get-login-password --region REGION | docker login --username AWS --password-stdin "$registry"
docker buildx build --platform linux/arm64,linux/amd64 -t "$registry/unt-planner-app:$tag" --push .
docker buildx build --platform linux/arm64,linux/amd64 -f ingestion/Dockerfile \
  -t "$registry/unt-planner-ingest:$tag" --push .
```

A host that runs registry images updates and rolls back through `.env`: set `PLANNER_IMAGE`
and `INGEST_IMAGE` to the new tags, or to earlier ones that the registry still holds, and
run `./deploy.sh --pull` again. `--pull` takes both names from `.env`, and `--revision`
finds only the `unt-planner-app:SHORT_SHA` and `unt-planner-ingest:SHORT_SHA` tags that
`./deploy.sh` builds on the host itself.

### Updating Caddy

`compose.yaml` pins the Caddy image by digest, so a deployment never picks up a changed
tag unnoticed, and deployments pull only that digest. The tag stays in the reference for
readers; Docker resolves the digest. Caddy therefore receives security fixes only when the
digest is refreshed, at least monthly along with the [base images](maintenance.md#updating-pins).
This command prints the digest of the tag's multi-platform index on its `Digest:` line. Look
up the current 2.11 tag, or a newer release's tag, and replace both the tag and the digest:

```sh
docker buildx imagetools inspect caddy:2.11-alpine
```

Then run `verify-local.sh` and deploy.

## Operations

- Logs: `./deploy.sh compose logs app proxy`. Container logs rotate at 5 × 10 MB.
  Caddy access logging is off, so client addresses are not recorded.
- Containers run read-only without Linux capabilities, except `NET_BIND_SERVICE` for Caddy.
  The serving container has only the read-only `planner_app` credentials. That role has a
  5 s statement timeout.
- The API waits at most 3 s to connect to the database and 10 s for each reply. If the
  database stalls, the API returns 503. Migration connections have the same login limit
  and allow longer reads for schema changes.
- Backups come from RDS automated backups. Take a manual snapshot before migrations.
- Security updates for the host install through `unattended-upgrades`. The images build from
  base images pinned by digest, so rebuilding alone picks up no fixes. At least monthly and
  after each Java or Python patch release, refresh the digests as described in
  [dependency maintenance](maintenance.md#updating-pins), commit, and run `deploy.sh`.
  Caddy stays on its pinned digest until it is refreshed as described in
  [Updating Caddy](#updating-caddy), on the same schedule.

### Database roles

| Role             | Used by                        | Privileges                                                                                                                                     |
| ---------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `planner_owner`  | `migrate`, during a deployment | Owns the schema objects; `CREATE` on schema `public`                                                                                           |
| `planner_app`    | `app`, always running          | `SELECT` on every table, including Flyway's history for validation; 40 connections; 5 s statement timeout                                      |
| `planner_ingest` | `ingest`, run by an operator   | `SELECT`, `INSERT`, `UPDATE`, `DELETE` on every table except Flyway's history, which it can only read; 4 connections; 10 min statement timeout |

New tables get these privileges through default privileges for `planner_owner`. Those
would also let `planner_ingest` rewrite Flyway's history table, so after every migration
run, including one that fails, the planner revokes every privilege except `SELECT` on that
table from roles other than its owner. If a revocation fails after a successful run, the
migration step fails. After a failed run, each revocation commits on its own, one that fails
is logged as an error, and the step reports the migration's own error. Generated keys are
identity columns, which need no grants on their sequences. PostgreSQL lets every role
execute new functions by default; `roles.sql` removes that default for functions that
`planner_owner` creates, so the other roles can run a function only after a migration
grants it explicitly.

### Secrets

No password appears on a command line: `deploy.sh` reads SSM parameters through command
substitution and passes them to Docker Compose in its environment, and `scram-verifier.py`
reads each one on standard input. No password appears in SQL either. PostgreSQL logs
statement text, for example with `log_statement`, `log_min_duration_statement` or pgaudit,
and `pg_stat_statements` keeps the text of `CREATE ROLE` statements where any role with
`pg_read_all_stats` can read it. `roles.sql` therefore sends SCRAM-SHA-256 verifiers, which
PostgreSQL stores as they are in place of the passwords and which do not reveal them. It
checks on the client that each value is a verifier, so a password given by mistake is
refused without being sent. What remains:

- Each container receives its own role's password in its environment. Anyone who can run
  `docker inspect` (root and members of the `docker` group) and processes inside that
  container can read it. The owner's password is given only to the one-shot `migrate`
  container, which is removed when it exits.
- The instance role can read every password parameter. Root, members of the `docker`
  group and any process on the host can use its credentials. With the
  [instance metadata](#instance-metadata) settings above, processes in containers cannot.
- Passwords set literally in `.env` stay on disk there; leaving them blank keeps them in SSM.
- A deploy key from step 2 of the [first deployment](#first-deployment) stays in `~/.ssh`
  without a passphrase. Its user, root and members of the `docker` group can read the
  repository with it until the key is deleted on GitHub. The token and `--pull` routes
  leave no repository credential on the host.
- Readers of the server logs or `pg_stat_statements` see the verifiers. A verifier lets them
  test password guesses offline, which the 192-bit random passwords above resist.

### Rotating passwords

Store a new value in the role's parameter, apply its verifier with `rotate-role.sql` as the
master user, then redeploy. `rotate-role.sql` checks on the client, as `roles.sql` does,
that the role is one of the three planner roles and that the value is a verifier, so no
password reaches PostgreSQL. For example, to rotate `planner_app`'s password, store a new
one from a workstation or AWS CloudShell, as in step 1 of the
[first deployment](#first-deployment):

```sh
openssl rand -hex 24 | tr -d '\n' | aws ssm put-parameter --overwrite --type SecureString \
  --name /unt-planner/db/app-password --value file:///dev/stdin
```

Then, on the instance in `infrastructure/aws`, define `DB_HOST`, `MASTER_USER` and `verifier`
as in step 4 and run:

```sh
PLANNER_ROLE=planner_app PLANNER_VERIFIER=$(verifier app) \
  psql "host=$DB_HOST dbname=planner user=$MASTER_USER sslmode=verify-full sslrootcert=certs/rds-global-bundle.pem" \
  -f rotate-role.sql
```

The running planner keeps its open connections but cannot open new ones until it receives
the new password, so redeploy at once with `./deploy.sh --revision SHORT_SHA`, naming the
tag of the image that `.deployed` lists, or `./deploy.sh --pull`. Compose recreates the
containers whose settings changed. New passwords for `planner_owner` and `planner_ingest`
apply from their next use.

### Browser headers

The planner sets `Content-Security-Policy` (no inline scripts or styles, no framing),
`Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy`,
`Referrer-Policy` and `X-Content-Type-Options` on every response, including errors that
Tomcat writes before the application runs, and `Cache-Control: no-store` on API responses.
Caddy adds `Strict-Transport-Security` and `X-Content-Type-Options` to every HTTPS
response. Its own error responses, such as 413 for a body over 512 KB or 502 while the
planner restarts, get strict defaults for the other headers, including a policy that allows
nothing. Requests too malformed for Caddy's HTTP server to parse receive a bare 400 without
these headers.

### Slow request bodies

Caddy reads each request body, up to the 512 KB limit, before it passes the request on
(`request_buffers` in the `Caddyfile`). A client that sends a body slowly then holds a
connection to Caddy but none of the planner's 64 request threads. When Caddy streams bodies
instead, its default, enough slow connections hold every thread, and even health checks
wait. Caddy keeps the bodies it reads in memory, so it also drops a request that has not
arrived in full, body included, within 30 s (`read_body` in the `Caddyfile`). A client that
stops sending a body then holds up to 512 KB of the proxy's memory for at most 30 s, and has
to send it again to hold it longer, while a body of 512 KB still arrives in time at 17 KB/s.
The [local rehearsal](#local-rehearsal) checks that the health check answers within 5 s
while 100 connections each send one byte of a 200,000-byte body every 2 s, and that Caddy
closes all of those connections 20 to 40 s after they started. With Caddy streaming bodies,
the rehearsal's health check got no answer within those 5 s.

### Client addresses and IPv6

Caddy has no trusted proxies, so it replaces any `X-Forwarded-For` header from a client
with the address of the connection, and the planner keys its rate limits on that
address. Docker forwards published IPv4 ports with NAT, which keeps client addresses. When
the Compose network has no IPv6, Docker's userland proxy (`docker-proxy`) accepts IPv6
connections instead and opens a new IPv4 connection from the bridge gateway, so every IPv6
client appears as one private address and all of them share the same limits.
`compose.yaml` therefore enables IPv6 on its network. Docker Engine 27 and later then
allocate a private IPv6 subnet and forward IPv6 with ip6tables NAT, which keeps client
addresses; `deploy.sh` refuses older engines. Do not turn off the daemon's `ip6tables`
option. Measured with Docker Engine 29.5 on Ubuntu 24.04 from a separate network namespace
on the Docker host: a client at `fd5e:d4::2` reached a published port as `172.20.0.1` on an
IPv4-only network and as `fd5e:d4::2` on an IPv6-enabled one, while an IPv4 client kept its
address on both. Connections to the host's own loopback address always pass through
`docker-proxy`, so local checks such as the health probe in `deploy.sh` appear to come from
the bridge gateway. To serve IPv6 clients, also give the instance an IPv6 address, allow 80
and 443 from `::/0` in `planner-web` and publish an AAAA record. The planner counts all
IPv6 addresses in one /64 network as one client (see [API](api.md)), so a client that
controls a larger prefix gets several limits, as a client with several IPv4 addresses does.

## Local rehearsal

Run `infrastructure/aws/verify-local.sh` with Docker Engine 27 or later, `python3`, `openssl`
and `curl`. When Docker runs in a virtual machine, as with Colima or Docker Desktop, run it
from a checkout in a directory that the machine shares. The script mounts certificates from
a temporary directory inside the checkout into its PostgreSQL container. Colima shares only
the home directory by default, and from a checkout elsewhere the mounts arrive empty and the
container exits at startup. It creates a disposable Compose project with a unique suffix on
`planner-deploy-verify` or `VERIFY_PROJECT`. It uses temporary image tags and starts a
PostgreSQL 17 container that rejects connections without TLS, presents a certificate from a
throwaway CA, logs every statement and loads `pg_stat_statements`. The settings file leaves
every password blank and quotes some values, and a stub `aws` command answers the SSM reads.
The script clears every setting that file names, and the other variables that `deploy.sh`
reads or that change which files Compose reads, from its own environment, so it tests its
own settings even from a shell that exported the repository root's `.env`. It checks that
`deploy.sh` refuses the settings file while it is group-readable and while the environment
gives `DB_PORT` another value or an empty one, and that the configuration Compose renders
through `deploy.sh compose` connects the `migrate` and `app` services with
`sslmode=verify-full` and the `ingest` service with `PGSSLMODE=verify-full`, each to the
settings file's host, port, database and CA bundle. It checks that `roles.sql` refuses a
blank verifier or a password in place of one, applies `roles.sql` as a non-superuser
administrator with verifiers from `scram-verifier.py`, and checks that a second run is
refused and keeps the passwords. It runs `deploy.sh` with
`PLANNER_DOMAIN=localhost` (Caddy’s local CA) on loopback ports 18443 and 18480
(`VERIFY_HTTPS_PORT` and `VERIFY_HTTP_PORT`) and imports the demo as `planner_ingest` through
`deploy.sh compose`. With `PLANNER_METADATA_URL` pointing at a stand-in metadata service on
the Compose network, it checks that `deploy.sh` stops when a container can obtain a token,
including one that arrives after 3 s, or metadata without one, and that it deploys when both
are refused and warns on standard error that `PLANNER_METADATA_URL` is set. It checks that
`deploy.sh` stops with `cannot run the instance metadata check` for a copy of the planner
image without `curl` and when the stand-in closes connections without answering, and that
the revision it built keeps running. It then redeploys with `--revision` a copy of the
planner image that lacks the migrate label, starts the web server for any argument and
selects migrate mode on its command line, as images from before the `migrate` command do,
requires `deploy.sh` to skip the migration step and finish within five minutes, and checks
that the image ran Flyway's migrate at startup as `planner_app`. While that image is
deployed, it checks that `deploy.sh compose` refuses, within a minute each, to run the
`migrate` service without `PLANNER_IMAGE` and dry runs of `up` with `-p` and
`--profile tools`, `create` with `--profile=*`, `scale migrate=1`, `watch` with
`COMPOSE_PROFILES=other, tools` and `up` with the profile set in a copy of the settings file.
It checks that `pull --policy missing migrate` succeeds for that image, which is on the host,
that with the copy it still runs `ingest` with `--profile tools` and a dry run of `up` with
`--profile other`, and that it refuses an image missing from the host with
`is not on this host`. It then applies the migrations of the revision it built through
`PLANNER_IMAGE` and the `migrate` service. It redeploys that revision, checks that
`rotate-role.sql` refuses a password or another role, rotates `planner_app`'s password,
checks that only the new one works, redeploys again and checks that the planner container
received the new password. For deterministic client limit checks, the rehearsal gives both
the scheduling and the catalog limits a 30-request burst and a one-hour refill interval.
Production defaults are listed in the [API reference](api.md).

It then checks that follow-up commands use the deployed images, HTTPS search and schedule
generation, that the planner container's configuration holds only `planner_app`'s
credentials and selects validate mode, that every migration was installed by
`planner_owner`, that `planner_app` can read meeting dates, credit ranges and grade
coverage, TLS on every application session, the table privileges of both roles against the
table above, that `planner_app` cannot insert, that neither role can execute a function
`planner_owner` creates, that `planner_ingest` can neither create tables nor update Flyway's
history, that no password, old or new, appears in the server log or `pg_stat_statements`
although both recorded `roles.sql` and the log recorded `rotate-role.sql`, that plaintext
connections are refused, that the Compose network has IPv6 enabled, that the planner
container publishes no port, that a client rotating `X-Forwarded-For` through Caddy still
gets 429 for scheduling after its burst of 30, that spoofed public and private
`X-Forwarded-For` values do not reset the limit, that a client in another container on the
Compose network, connecting to Caddy over IPv4, still gets 200 and so has its own limit,
that the browser headers appear once each on 200, 404, Tomcat's own 400, 429 and Caddy's own
413 responses, that a client whose scheduling burst is used up still gets 200 for a course
search, that the same client rotating `X-Forwarded-For` gets 429 for searches once it has
had 30 catalog reads and spoofed values do not reset that limit, that its health check still
succeeds, that the health check answers within 5 s while 100 connections each send a request
body one byte every 2 s and that Caddy closes those connections after about 30 s, that the
browser headers appear once each on the 429 for a search, and that the planner page keeps
the planner's policy. It removes the project, its volumes and the copied images on exit.

Nothing has run against AWS yet. The rehearsal does not cover `bootstrap-ubuntu.sh` on a
real instance, Let's Encrypt certificate issuance, the RDS CA bundle and `verify-full`
connections to real RDS, SSM Parameter Store and the instance role, ECR login, the real
instance metadata service or IPv6 client addresses.
