# Dependency maintenance

## Policy

Libraries, build tools, container base images and the Caddy proxy image are pinned to exact
versions, most of them with checksums. The PostgreSQL service image follows a release tag
instead.

| Dependency            | Where it is pinned                                                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Java libraries        | The Spring Boot parent in [backend/pom.xml](../backend/pom.xml) manages the versions. A version property in the same file overrides one when needed.                                                                                     |
| Maven                 | Version and SHA-256 in [maven-wrapper.properties](../backend/.mvn/wrapper/maven-wrapper.properties).                                                                                                                                     |
| npm packages          | Exact versions in `package.json`, and resolved versions with integrity hashes in `package-lock.json`. Install with `npm ci`.                                                                                                             |
| Python packages       | Exact versions with the SHA-256 of every file PyPI publishes for them in `ingestion/requirements-runtime.txt` and `ingestion/requirements.txt`. The `dependencies` of `ingestion/pyproject.toml` repeat the runtime pins without hashes. |
| Container base images | Tag and digest in [Dockerfile](../Dockerfile), including its syntax image, and in [ingestion/Dockerfile](../ingestion/Dockerfile).                                                                                                       |
| Caddy                 | Tag and digest of `caddy:2.11-alpine` in [infrastructure/aws/compose.yaml](../infrastructure/aws/compose.yaml).                                                                                                                          |
| PostgreSQL            | Tag only: `postgres:17-alpine` in [compose.yaml](../compose.yaml) and [verify-local.sh](../infrastructure/aws/verify-local.sh).                                                                                                          |

Take security fixes as patch releases of the line already in use. Move the Spring Boot parent
to its newest patch release first. When the parent manages a library version with a published
advisory and no Spring Boot release on the current line manages a fixed version, set the
library's version property (for example `tomcat.version`) in `backend/pom.xml` to the newest
patch release of that line on Maven Central. If the line has no fixed release, use the nearest
later line that has one. Remove an override once the parent manages the same release or a newer
one. In Spring Boot 4, `jackson-bom.version` sets the Jackson 3 libraries (`tools.jackson`)
that the application uses. `jackson-2-bom.version` sets Jackson 2, of which the build resolves
only `jackson-annotations`, shared with Jackson 3.

The `patched-dependencies` rule of the Maven Enforcer plugin fails the build when one of the
libraries below resolves to a release with a published advisory that a later release of its
line fixes. They parse requests and JSON bodies, handle database connections or log, and the
ranges cover the advisories OSV listed when Spring Boot 4.2.1 was adopted.

| Library                                                  | Banned releases                      |
| -------------------------------------------------------- | ------------------------------------ |
| `org.apache.tomcat.embed:tomcat-embed-core`              | below 11.0.25                        |
| `org.springframework:spring-web` and `spring-webmvc`     | below 7.0.9                          |
| `tools.jackson.core:jackson-core` and `jackson-databind` | below 3.1.7, and 3.2.0 through 3.2.2 |
| `org.postgresql:postgresql`                              | below 42.7.12                        |
| `org.apache.logging.log4j:log4j-api`                     | below 2.25.5, and 2.26.0             |

When a new advisory affects one of them, add its affected range up to the first fixed release.
The rule only guards against regressions and is no substitute for checking advisories.

For npm, prefer `npm audit fix` without `--force`, which keeps to the declared versions, and
change an exact pin in `package.json` only when no such fix exists.

## Checking for advisories

Run these from the repository root. The Maven and Python checks query the
[OSV](https://osv.dev) database with `curl` and `jq`. They print one line per advisory and
nothing when they find none. The Maven check sends every Java library the build resolves,
tests included, in one batch query, which returns advisory IDs only.

```sh
npm audit
npm audit --omit=dev

(cd backend && ./mvnw -B -q dependency:list -DincludeScope=test -DoutputFile=target/dependencies.txt)
deps=$(grep -oE '[^ ]+:jar:[^ :]+' backend/target/dependencies.txt | sed 's/:jar:/:/')
printf '%s\n' "$deps" |
  jq -Rn '{queries: [inputs | split(":") | {version: .[2], package: {ecosystem: "Maven", name: "\(.[0]):\(.[1])"}}]}' |
  curl -fsS https://api.osv.dev/v1/querybatch -d @- |
  jq -r --arg deps "$deps" '($deps | split("\n")) as $d | .results | to_entries[] | "\($d[.key]) \(.value.vulns[]?.id)"'

grep -hoE '^[A-Za-z0-9_.-]+==[^ ;]+' ingestion/requirements*.txt | while IFS='=' read -r name _ version; do
  curl -fsS https://api.osv.dev/v1/query -d "{\"version\":\"$version\",
    \"package\":{\"ecosystem\":\"PyPI\",\"name\":\"$name\"}}" |
    jq -r --arg dep "$name==$version" '.vulns[]? | "\($dep) \(.id) \(.summary)"'
done
```

`curl -fsS https://api.osv.dev/v1/vulns/ID | jq` shows one advisory, whose `affected` ranges
name the fixed releases. `./mvnw dependency:tree` shows which dependency brings in a Java
library.

### Last review

On 20 December 2026 OSV listed no open advisory for any of the 92 Java libraries that Spring
Boot 4.2.1 and this build resolve, 59 of them at runtime, so `backend/pom.xml` overrides no
versions. Open-source support for Spring Boot 4.2 runs until 31 December 2027. Spring
Framework 7.1.1, which it manages, is not affected by the Spring Framework 6.2 advisories that
had no open-source 6.2 release.

## Updating pins

After changing a Java version property, run `./mvnw -B dependency:tree` and the backend
tests.

For a base image, `docker buildx imagetools inspect IMAGE:TAG` prints the tag's current digest
on its `Digest:` line. Replace the digest after the tag in the `FROM` or `# syntax` line, then
run `docker compose build app ingest`. A newer digest of the same tag usually carries the
distribution's security updates. Builds always use the pinned digests, so the images receive
those updates only through this refresh. Refresh every base image at least monthly and after
each Java or Python patch release, then deploy as described under
[updates and rollback](deployment.md#updates-and-rollback).

The Caddy proxy faces the internet and needs the same refresh. `deploy.sh` pulls only the
digest pinned in `infrastructure/aws/compose.yaml`, so the proxy stays on that build until the
digest changes. On the same monthly schedule, and after each Caddy security release, run
`docker buildx imagetools inspect caddy:2.11-alpine` and replace the digest after the tag in
`infrastructure/aws/compose.yaml`, or move to a newer release's tag and digest, then run
`infrastructure/aws/verify-local.sh` and deploy
([Updating Caddy](deployment.md#updating-caddy)).

Docker keeps using a pulled PostgreSQL image until its tag is pulled again, for example with
`docker compose pull db`.

For Python packages, edit the `name==version` pins, then regenerate the hashes from the PyPI
JSON API by running this from the repository root. It keeps environment markers, comments
and `-r` lines, and moves a comment that follows a pin to the line above it, because pip
would otherwise read the hashes on the following lines as part of the comment.

```sh
python3 - ingestion/requirements-runtime.txt ingestion/requirements.txt <<'EOF'
import json, re, sys, urllib.request

for path in sys.argv[1:]:
    out = []
    for line in open(path).read().replace("\\\n", " ").splitlines():
        pin = re.match(r"([A-Za-z0-9_.-]+)==([^\s;]+)", line)
        if not pin:
            out.append(line)
            continue
        requirement, _, comment = line.partition("#")
        if comment.strip():
            out.append("# " + comment.strip())
        requirement = re.sub(r"\s+--hash=\S+", "", requirement).rstrip()
        url = "https://pypi.org/pypi/{}/{}/json".format(*pin.groups())
        files = json.load(urllib.request.urlopen(url, timeout=30))["urls"]
        hashes = sorted(f["digests"]["sha256"] for f in files)
        out.append(" \\\n".join([requirement] + ["    --hash=sha256:" + h for h in hashes]))
    open(path, "w").write("\n".join(out) + "\n")
EOF
```

Then copy the new runtime pins, without their hashes, to the `dependencies` of
`ingestion/pyproject.toml`. `tests/test_project.py` fails while the two lists differ. Installs
always use the hashed files.

Once any requirement has a hash, pip requires hashes for all of them. A new transitive
dependency therefore needs its own hashed pin before `pip install -r` succeeds, including one
that applies only on some platforms. Such a pin keeps the dependency's environment marker, as
`colorama` (for pytest) and `tzdata` (for psycopg) do for Windows. The ingestion image
installs with `--require-hashes`.
