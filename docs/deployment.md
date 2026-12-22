# Deploying on AWS

One small EC2 instance runs the planner, its proxy (Caddy) and PostgreSQL in containers.
CloudFront gives it a public HTTPS address without a domain. Everything needed is in
[infrastructure/aws](../infrastructure/aws): three CloudFormation templates, three scripts that
you run on your own computer, and the scripts that they run on the instance.

```text
viewer ──HTTPS──▶ CloudFront ──HTTP, VPC origin──▶ instance :80
                  NAME.cloudfront.net              Caddy ──▶ planner ──▶ PostgreSQL
                                                                            │ nightly
your computer ──▶ S3 bucket (releases, backups) ◀───────────────────────────┘
              ──▶ Systems Manager ──▶ deploy.sh on the instance
```

Two checks came before the first deployment. The [local rehearsal](#local-rehearsal) runs the
scripts, the containers and a restore on one computer. A trial on December 21, 2026, with a
temporary instance and distribution confirmed what a local test cannot: a VPC origin reaches an
instance in a public subnet, requests to the instance's own address time out, and CloudFront puts
the viewer's address last in `X-Forwarded-For`.

## What it costs

Prices for us-east-2 (Ohio), before tax, read on December 21, 2026, for a month of 730 hours.

| Item                                            | A month                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| `t4g.small` instance                            | $12.26, or $0 in the trial below                                              |
| Public IPv4 address, for outbound connections   | $3.65                                                                         |
| 20 GB gp3 disk                                  | $1.60                                                                         |
| S3: backups and releases of the last 30 days    | about $0.05                                                                   |
| CloudFront: first 1 TB and 10 million requests  | $0, then $0.085 a GB and $0.01 per 10,000 requests, or $0.0075 for plain HTTP |
| CloudFront: request bodies sent to the instance | $0.02 a GB from the first, normally below a cent                              |
| Alarms, metrics, Systems Manager, email, budget | $0 within the free allowances                                                 |
| **Total**                                       | **about $5.30, or $17.56 without the trial**                                  |

CloudFront charges by where the viewer is, and the table has its prices for North America. In
Europe 10,000 requests cost $0.012, or $0.009 for plain HTTP.

AWS offers every account 750 free `t4g.small` hours a month until December 31, 2027, but its
pages disagree on whether the Free plan includes them. Check the first days in Billing.
The instance cannot buy extra CPU credits, so only CloudFront traffic can raise the bill. Two
[alarms](#floods) report a flood of requests.

## First deployment

You need an AWS account, and on your computer Docker with Buildx, `git`, `python3`, `openssl`,
`curl` and the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
version 2. On an Intel or AMD computer Docker must be able to run arm64 images, which Docker
Desktop can. Sign the CLI in as an administrator, for example with `aws login`. The scripts use
us-east-2 whatever the CLI's default is. Another region needs `PLANNER_REGION` set for every
command.

```sh
git clone https://github.com/mislam09/unt-registration-plus.git
cd unt-registration-plus/infrastructure/aws
```

1. **Guardrails** (free). A budget of $20 a month, counted before credits, that sends email at
   50, 80 and 100 percent, and the topic that alarms notify. Confirm the subscription in the
   message AWS sends. A budget named `unt-registration-plus-monthly` that already exists is kept.
   Without the free `t4g.small` hours, the emails at 50 and 80 percent come every month, around the
   18th and the 28th, and only those at 100 percent report unusual spending.

   ```sh
   ./provision.sh guardrails YOU@EXAMPLE.COM
   ```

2. **Host** (all the monthly cost above). Four generated secrets in Parameter Store, the
   bucket, the instance with its role and security group, and ten alarms. It takes about three
   minutes. The missing-backup alarm and the planner alarm report until the first release, and the
   CPU credit alarm for the first hours, because a new instance starts without credits.

   ```sh
   ./provision.sh host
   ```

3. **Public address** (free within the allowance). The CloudFront distribution, in about 15
   minutes. The script prints the address, which answers with an error until the next step.

   ```sh
   ./provision.sh edge
   ```

4. **Release** (storage only). Builds the images of the checked-out commit, uploads them,
   prepares the instance and starts the planner. The first release writes the instance's settings
   to `/opt/unt-registration-plus/.env`. One of them, `PLANNER_SITE_URL`, is the public address,
   which the website's canonical links and share previews contain. It must be an HTTPS origin
   without a path or a slash at the end, such as `https://NAME.cloudfront.net`. `deploy.sh`
   refuses anything else, because the planner would not start with it.

   ```sh
   ./release.sh
   ```

5. **Data.** Import the grade releases that the project uses and the classes that the website's
   planner shows. The second command names a catalog of
   [ingestion/catalogs](../ingestion/catalogs/README.md), which the release has brought along. Every
   import ends with a backup.

   ```sh
   ./remote.sh ./deploy.sh import grades --release all
   ./remote.sh ./deploy.sh import catalog spring-2027
   ```

   The term with fictional classes is for development. Do not import it here. If it is there,
   `./remote.sh ./deploy.sh import remove demo` deletes it.

6. **Extension.** Build the store package for that address. It is written to `dist` as a zip, with
   the folder that it was made from beside it.

   ```sh
   cd ../.. && npm ci
   VITE_API_BASE="$(infrastructure/aws/provision.sh show url)/api/v1" npm run release
   ```

7. **Check.** Test HTTPS, the website, its planner, the API and the package from outside, as a
   student's browser reaches them. A run takes less than a minute and changes nothing on the server.

   ```sh
   npx playwright install chromium
   scripts/check-production.sh "$(infrastructure/aws/provision.sh show url)"
   ```

An installed extension keeps calling this address, and AWS does not give a deleted name out
again. The stack therefore keeps the distribution even when the stack is deleted. Never delete
the distribution by hand.

If a stack fails while it is being created, read the reason in the CloudFormation console,
delete the failed stack and repeat the step.

## Updates and rollback

`./release.sh` deploys the checked-out commit. It can be repeated: an uploaded commit is not
built again. The last step of every update is the check from outside, run from the root of the
repository. Give it the zip of the published extension, so that it shows whether the new version
still works for students who have that one installed.

```sh
scripts/check-production.sh https://NAME.cloudfront.net PUBLISHED.zip
```

On the instance, `deploy.sh`

1. checks that containers cannot reach the instance metadata service, whose credentials could
   read every secret,
2. starts PostgreSQL and backs up the database,
3. applies pending migrations as the schema owner in a one-shot container, and stops if one
   fails, with the previous planner still running,
4. replaces the planner and the proxy, which interrupts service for some seconds, and waits
   until the planner is healthy, which includes reading every column that the term list, the course
   search and the grades use. If the new planner does not become healthy within six minutes, the
   release prints the end of its log, and **the service stays down until you run
   `./release.sh --rollback`**.

`./release.sh --rollback` returns to the last healthy revision after a release that failed on the
instance, and otherwise to the one before the current, which
`./remote.sh cat /var/lib/unt-registration-plus/previous` prints. A release that failed on your own
computer, while building or uploading, changed nothing and needs no rollback. The instance keeps
the images of two revisions, and the bucket those of the last 30 days:
`./remote.sh ./deploy.sh --revision SHORT_SHA`. Both change only the images. To go back with the
settings in `infrastructure/aws` too, check the older commit out and run `./release.sh`.

An older planner may not answer every request that the published extension sends, and `deploy.sh`
still reports it as healthy. So run the check from outside after a rollback too, with the zip of the
published extension. If its API or extension tests fail, `./release.sh --rollback` once more returns
to the newer planner.

A commit that changes `host.yaml` or `edge.yaml` also needs `./provision.sh host` before its release
or `./provision.sh edge` after it. Both update what exists and keep the instance, its database and
the address.

### Refreshing the classes

The planner shows the date on which its classes were read. To replace them, make and review the new
file as [Course and grade data](data.md#refreshing-a-term) describes. Then upload it and import it,
for which no release is needed:

```sh
aws s3 cp ../../ingestion/catalogs/spring-2027.json \
  "s3://$(./provision.sh show bucket)/imports/" --region us-east-2
./remote.sh ./deploy.sh import catalog spring-2027.json
```

A name that ends in `.json` is a file under `imports/` in the bucket. Without the ending it is a
catalog of the deployed revision. So after a release with the new file, `import catalog spring-2027`
does the same. Students keep planning during an import, because it replaces the term in one step. A
term that is over is removed with `./remote.sh ./deploy.sh import remove spring-2027`. Finish with
the [check](#updates-and-rollback) from outside, which builds the example schedule of every term.

A wrong import is undone with the [backup](#backups) from before it. An older file is refused while
the term holds a newer one.

### Going back across a migration

Migrations only move forward, so after a rollback the older planner runs on the newer schema. If
that schema lacks a table or column that it reads, the rollback fails after about six minutes, and its
output contains lines such as

```text
Schema "public" has a version (8) that is newer than the latest available migration (7) !
deploy: revision 1a2b3c4 does not become healthy, so the planner is down; ...
The database check failed: ... column "timing" does not exist
```

`./release.sh --rollback` once more then returns to the newer planner. To go on with the older one
instead, restore the newest backup whose name has the older version, here `schema-7`, and name the
older revision after it. The release that ran the migration made that backup just before it. Data
imported since then must be imported again. The backup named `before-rollback` already has the
newer schema.

```sh
aws s3 ls "s3://$(./provision.sh show bucket)/backups/" --region us-east-2 | grep schema-7- | tail -n 1
./remote.sh ./restore.sh 20261221T083000Z-schema-7-before-migration.tar 1a2b3c4
```

Both the planner and the importer from before migration 7 work on its schema. They leave out what it
added: the scope and example of a term and the dates of a section.

If the instance no longer has the images of that revision, `restore.sh` takes them from the bucket,
which keeps them for 30 days after their upload. After that, check the older commit out and run
`./release.sh` before the restore. It uploads the images again and then fails on the newer schema,
and the planner stays down until the restore.

### Updating Caddy and PostgreSQL

`compose.yaml` pins both by digest, so they receive fixes only when the digests change. Dependabot
proposes new ones every month, as it does for the [other pins](development.md#dependencies). Run the
[rehearsal](#local-rehearsal) before you merge them, then release. To look the current ones up
yourself:

```sh
docker buildx imagetools inspect caddy:2.11-alpine
docker buildx imagetools inspect postgres:17-alpine
```

A new major version of PostgreSQL cannot read the old one's files. Change the image and the
volume's name in `compose.yaml` and `deploy.sh` together, release, and restore the latest backup.
From version 18 on, the volume's mount in `compose.yaml` must be `/var/lib/postgresql` instead of
`/var/lib/postgresql/data`, or PostgreSQL does not start.

## Operations

`./remote.sh COMMAND` runs a command as root on the instance and prints the first 24,000
characters of its output and the first 8,000 of its error output. Systems Manager keeps both for
30 days. For a shell, install the
[Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html)
and run `aws ssm start-session --region us-east-2 --target "$(./provision.sh show instance)"`.
The SSH server is switched off.

```sh
./remote.sh ./deploy.sh compose ps
./remote.sh ./deploy.sh compose logs --tail 100 app proxy
./remote.sh systemctl list-timers 'unt-*'
```

| Alarm          | Meaning and first step                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| System check   | AWS hardware trouble. AWS moves the instance by itself; wait.                                                                      |
| Instance check | The system does not answer. The alarm restarts the instance, and everything starts again.                                          |
| Planner        | No answer for ten minutes, or the instance reports nothing. Read the log of `app`. After a release, run `./release.sh --rollback`. |
| CPU credits    | Heavy use has nearly used up the credits. Service continues at a fifth of the speed.                                               |
| Traffic        | A flood over HTTPS, or many visits, for two hours. See [Floods](#floods).                                                          |
| Requests       | More than 50,000 in an hour, plain HTTP ones included. See [Floods](#floods).                                                      |
| Memory, disk   | Above 90 or 80 percent. Look at `docker stats --no-stream` or `docker system df`.                                                  |
| Backup         | None for 26 hours, or the instance reports nothing. Read the backup unit's journal.                                                |
| Restore check  | The newest backup did not restore. Read the check's journal and make a new backup.                                                 |

The newest entries of a unit's journal:
`./remote.sh journalctl -u unt-registration-plus-backup -n 50 --no-pager`, or `-restore-check` or
`-metrics` in place of `-backup`.

No alarm notices trouble at CloudFront. As an optional step, let any outside uptime service request
`/api/v1/health` every five minutes and expect status 200.

Security updates install daily and restart the instance at 10:00 UTC when they need to. The
service returns by itself in a minute or two. Container logs are limited to 50 MB each and the
journal to 200 MB or 14 days. No access log is kept, and errors are logged without the request or its address.

### Floods

CloudFront charges for every request past the monthly allowance, also for the plain `http://` ones
that it answers itself with a redirect. A thousand of those a second cost about $65 a day, or $78 in
Europe. So when one of the two alarms below reports, look at the distribution's
requests under Monitoring in the CloudFront console. If they are above 50,000 an hour and not falling
again, switch the address off, which keeps its name:

```sh
./provision.sh edge off
```

`./provision.sh edge` switches it on again.

- The **requests** alarm sees both kinds. Every five minutes the instance copies CloudFront's count
  for the hour that ended ten minutes before, because the newest counts are still incomplete. More
  than 50,000 raise the alarm, which a thousand students sending fifty requests each would only just
  reach. It reports a thousand requests a second after about a quarter of an hour, when they
  have cost about $1 at most. Because the count covers a whole hour, the alarm can stay on for about
  70 minutes after `./provision.sh edge off`. It also sends a message when the instance is off or
  cannot read the count. In the second case the metrics unit's journal says why.
- The **traffic** alarm sees only HTTPS requests, by the packets the instance sends, and does not
  depend on CloudFront's count. More than 50,000 an hour for two hours raise it. A refused request
  takes one packet and a first visit to the home page about 300, so either 14 refused requests a
  second or 170 such visits an hour are enough. With fewer than 50,000 requests an hour, the cause is
  visits, which cost at most $0.06 an hour, and the address stays on. If ordinary hours keep raising
  the alarm, raise its `Threshold` in `host.yaml` and run `./provision.sh host`.

A flood that stays just below 50,000 an hour, or 14 a second, costs up to $32 a month. The budget's
email at 100 percent reports that, up to a day late.

### Backups

The instance dumps the database at 08:30 UTC every night, before each deployment, before each
restore and after each import. A run that it missed while it was off follows at the next start.
Dumps go to the private, versioned, encrypted bucket and expire after 30 days. The instance can
add dumps but not delete them. Every Sunday it restores the newest one into a scratch database
and compares the schema version and the row count of every table with those recorded when it was
made. A name such as `20261221T083000Z-schema-7-nightly.tar` holds the time in UTC, the schema
version and the reason.

```sh
./remote.sh ./backup.sh manual
aws s3 ls "s3://$(./provision.sh show bucket)/backups/" --region us-east-2
```

Download one to your home directory, because a release refuses a checkout with new files:

```sh
aws s3 cp "s3://$(./provision.sh show bucket)/backups/NAME.tar" ~/ --region us-east-2
```

Restore the latest, or give a name from the list in its place:

```sh
./remote.sh ./restore.sh latest
```

To undo an import, restore by name the backup listed just before the import's own, whose name ends
in `after-import`. `latest` would bring the import back.

`restore.sh` first restores beside the running database and compares, so a bad dump changes
nothing. `latest` is the newest dump that holds imported data. It ignores files whose name does
not have the form above or lies in the future. A restore also fails when the dump's schema lacks a
table or column that the planner reads. The planner is then down until you restore another one, such
as the newest named `before-restore`. Before switching the service off for longer than 30 days,
download a backup.

### Rotating secrets

A new value takes effect with a deployment. This deploys the running revision again, whatever is
checked out:

```sh
running=$(./remote.sh cat /var/lib/unt-registration-plus/deployed) &&
  ./provision.sh rotate app-password &&
  ./remote.sh ./deploy.sh --revision "$running"
```

`owner-password` and `ingest-password` work the same way. `origin-secret` interrupts service for a
few minutes, between the instance and CloudFront learning the new value:

```sh
running=$(./remote.sh cat /var/lib/unt-registration-plus/deployed) &&
  ./provision.sh rotate origin-secret &&
  ./remote.sh ./deploy.sh --revision "$running" &&
  ./provision.sh edge
```

## Rebuilding from nothing

To replace a broken instance, or to move to a newer Ubuntu image, run these in order. The
address stays the same. Leave the first command out if the instance no longer answers. The second
deletes the instance and its database, and service stops from then until the last one is done, about
half an hour.

```sh
./remote.sh ./backup.sh manual
./provision.sh host --replace-instance
./release.sh
./remote.sh ./restore.sh latest
./provision.sh edge
```

`release.sh` ends by saying that the address still leads to the old instance. The last command
moves it. Then run the check of [step 7](#first-deployment). Changes that were made only on the
instance, such as edits to `.env`, are gone.

If the stacks or the account are gone too, all you need is this repository and a
[downloaded backup](#backups):

1. Do steps 1 to 4 of the [first deployment](#first-deployment), without step 3 if the edge
   stack still exists.
2. Upload and restore the backup.

   ```sh
   aws s3 cp ~/NAME.tar "s3://$(./provision.sh show bucket)/backups/" --region us-east-2
   ./remote.sh ./restore.sh NAME.tar
   ```

3. If the edge stack still exists, run `./provision.sh edge`, which moves its address to the new
   instance. Otherwise the address is new, so do step 6 and publish an update of the extension.
4. Do step 7.

A backup is a tar archive of `manifest` and `planner.dump`, which `pg_restore` reads without
these scripts.

## After a break-in

Someone with root on the instance could read the secrets and add a backup that is newer than the
real ones, or overwrite one. The bucket keeps every version for 30 days, and the instance can
neither delete versions nor change releases. The database holds no personal data.

1. Stop the service and the instance.

   ```sh
   ./provision.sh edge off
   aws ec2 stop-instances --region us-east-2 --instance-ids "$(./provision.sh show instance)"
   ```

2. Credentials copied from the instance work for some more hours. In the IAM console, open the
   role whose name starts with `unt-registration-plus-host-Role`, and on its **Revoke sessions**
   tab choose **Revoke active sessions**. Do this before the next step, because it would lock a
   newer instance out too.
3. Change every secret and start a new instance.

   ```sh
   for name in owner-password app-password ingest-password origin-secret; do ./provision.sh rotate "$name"; done
   ./provision.sh host --replace-instance
   ./release.sh
   ```

4. List all versions of the backups. The first column is the time when S3 received each one, which
   the instance cannot forge, unlike the time in the name.

   ```sh
   bucket=$(./provision.sh show bucket)
   aws s3api list-object-versions --region us-east-2 --bucket "$bucket" --prefix backups/ \
     --query 'sort_by(Versions, &LastModified)[].[LastModified, Key, VersionId]' --output text
   ```

5. Copy one from before the break-in to a new name, with the second and third column of its line as
   `KEY` and `VERSION_ID`, and restore it by that name, not as `latest`. Then switch the address on
   again. Import anything newer again.

   ```sh
   aws s3api copy-object --region us-east-2 --bucket "$bucket" --key backups/clean.tar \
     --copy-source "$bucket/KEY?versionId=VERSION_ID"
   ./remote.sh ./restore.sh clean.tar
   ./provision.sh edge
   ```

A backup that was overwritten by mistake comes back in the same way, with steps 4 and 5.

## When the free plan ends

An AWS Free plan account closes six months after it was opened, or when its credits run out:
$100 lasts less than six months at $17.56. The Billing console shows the date and the balance.
AWS keeps the content for 90 days, but the planner and its address stop, and with them every
installed extension. So upgrade before you publish the extension, and at the latest before that
date:

1. [Download a backup](#backups).
2. Upgrade to the Paid plan at [settings.aws.com](https://settings.aws.com) under **Billing** >
   **Upgrade**, or in the Billing console if the account has no AWS Settings. This cannot be undone.
   Remaining credits still apply until they expire.
3. Set a spend limit there, if the account offers one. It stops everything in the account when
   it is reached, so choose one above the expected cost; the minimum is $20. Leave **Pause idle
   resources** and **Pause top cost drivers** off, because each can stop the instance before that.
   Once the limit is reached, raise it within 90 days, or AWS deletes the data. Then start the
   instance in the EC2 console if it is still stopped.
4. Expect about $17.56 a month before tax after the `t4g.small` trial ends, on December 31, 2027
   at the latest.

To stop paying instead, [download a backup](#backups), switch the address off and delete the host
stack.
This deletes the instance, its disk and its IP address. The bucket and the distribution stay and
cost almost nothing, but the backups in the bucket still expire after 30 days.

```sh
./provision.sh edge off
aws cloudformation update-termination-protection --region us-east-2 \
  --no-enable-termination-protection --stack-name unt-registration-plus-host
aws cloudformation delete-stack --region us-east-2 --stack-name unt-registration-plus-host
```

## Security

- **Entry.** The security group admits port 80 only from VPC origins of the same account. The
  proxy also refuses requests without a secret header that the distribution adds. Between
  CloudFront and the instance, requests are plain HTTP on a private connection inside AWS.
- **Viewer addresses.** The proxy passes on only the last `X-Forwarded-For` entry, the one that
  CloudFront adds. Rate limits therefore count the real viewer, whatever a request claims.
- **Floods.** The planner limits what each viewer can make it compute, and the proxy limits how
  large an upload is and how long it may take. Two alarms report a flood. See [Floods](#floods).
- **Containers.** They run read-only, with memory limits, and neither as root nor with other
  privileges. Only the proxy publishes ports. The planner and PostgreSQL have no way out to the
  internet, and the proxy has no way to PostgreSQL.
- **Database roles.** `planner_app` can only read and serves requests. `planner_ingest` writes
  rows but cannot change the schema. `planner_owner` runs migrations. The superuser has no
  password and is reachable only inside its container. PostgreSQL receives password hashes,
  never passwords.
- **Secrets.** They are generated, stored as SecureString parameters under
  `/unt-registration-plus/`, and never printed or put on a command line. `deploy.sh compose config`
  shows `hidden` in their place. Root on the instance can read them, as can AWS administrators, who
  also see the header secret in the distribution.
- **Instance role.** It reads those parameters, releases and backups, adds backups, publishes
  metrics and reads those of us-east-1, for CloudFront's request count. Containers cannot use it:
  the metadata service requires tokens that expire one network hop before them.

To change a planner setting from the [API reference](api.md), such as a rate limit, add it under
`environment` of the `app` service in `infrastructure/aws/compose.yaml`, commit and release.

## Local rehearsal

`infrastructure/aws/verify-local.sh` runs all of the above except AWS itself, in five to
ten minutes, and removes what it created. It needs Docker Engine 27 or later with 4 GB of free
memory, and a checkout inside a directory that Docker can share. A container with systemd, 2 GB
of memory and 1 GB of swap plays the instance. The real scripts install Docker in it, release,
back up, restore, roll back, also across an incompatible migration, rotate secrets, restart and
rebuild. A small program answers the AWS CLI's calls, a second proxy plays CloudFront, and three
containers with public addresses play viewers who try to spoof theirs. With the planner stopped, it
checks that the extension can read the proxy's own errors and that the logs hold nothing of a
request.

It does not cover the templates' effect, the role's permissions, the alarms, email, swap and the
AWS CLI's installation on the instance, the real metadata service, or how fast a `t4g.small` is.
