# Dependency maintenance

## Policy

Libraries, build tools and container base images are pinned to exact versions, most of them
with checksums. The PostgreSQL and Caddy service images follow a release tag instead.

| Dependency            | Where it is pinned                                                                                                                                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Java libraries        | The Spring Boot parent in [backend/pom.xml](../backend/pom.xml) manages the versions. Properties in the same file override some of them.                                                                                          |
| Maven                 | Version and SHA-256 in [maven-wrapper.properties](../backend/.mvn/wrapper/maven-wrapper.properties).                                                                                                                              |
| npm packages          | Exact versions in `package.json`, and resolved versions with integrity hashes in `package-lock.json`. Install with `npm ci`.                                                                                                      |
| Python packages       | Exact versions with the SHA-256 of every file PyPI publishes for them in `ingestion/requirements-runtime.txt` and `ingestion/requirements.txt`.                                                                                   |
| Container base images | Tag and digest in [Dockerfile](../Dockerfile), including its syntax image, and in [ingestion/Dockerfile](../ingestion/Dockerfile).                                                                                                |
| Service images        | Tag only: `postgres:17-alpine` in [compose.yaml](../compose.yaml) and [verify-local.sh](../infrastructure/aws/verify-local.sh), and `caddy:2.11-alpine` in [infrastructure/aws/compose.yaml](../infrastructure/aws/compose.yaml). |

Take security fixes as patch releases of the line already in use. When the Spring Boot parent
manages a library version with a published advisory and no Spring Boot release on the current
line manages a fixed version, set the library's version property (for example `tomcat.version`)
in `backend/pom.xml` to the newest patch release of that line on Maven Central. If the line has
no fixed release, use the nearest later line that has one. Log4j is on 2.25 for this reason,
since 2.24.3 is the last 2.24 release. Remove an override once the parent manages the same
release or a newer one. Spring Boot 3.5.16 is the last open-source 3.5 release, so the overrides
stay until the parent moves to a newer line.

The `patched-dependencies` rule of the Maven Enforcer plugin fails the build when
`jackson-core`, `jackson-databind`, `log4j-api`, `tomcat-embed-core` or the PostgreSQL driver
resolves below the first release that fixes the advisories known when its override was added.
When an override is added or raised for a new advisory, set its floor to the first fixed
release. The rule only guards against regressions and is no substitute for checking advisories.

For npm, prefer `npm audit fix` without `--force`, which keeps to the declared versions, and
change an exact pin in `package.json` only when no such fix exists.

## Checking for advisories

Run these from the repository root. The Maven and Python checks query the
[OSV](https://osv.dev) database with `curl` and `jq`. They print one line per advisory and
nothing when they find none.

```sh
npm audit
npm audit --omit=dev

(cd backend && ./mvnw -B -q dependency:list -DincludeScope=test -DoutputFile=target/dependencies.txt)
grep -oE '[^ ]+:jar:[^ :]+' backend/target/dependencies.txt | while IFS=: read -r group artifact _ version; do
  curl -fsS https://api.osv.dev/v1/query -d "{\"version\":\"$version\",
    \"package\":{\"ecosystem\":\"Maven\",\"name\":\"$group:$artifact\"}}" |
    jq -r --arg dep "$group:$artifact:$version" '.vulns[]? | "\($dep) \(.id) \(.summary)"'
done

grep -hoE '^[A-Za-z0-9_.-]+==[^ ;]+' ingestion/requirements*.txt | while IFS='=' read -r name _ version; do
  curl -fsS https://api.osv.dev/v1/query -d "{\"version\":\"$version\",
    \"package\":{\"ecosystem\":\"PyPI\",\"name\":\"$name\"}}" |
    jq -r --arg dep "$name==$version" '.vulns[]? | "\($dep) \(.id) \(.summary)"'
done
```

`curl -fsS https://api.osv.dev/v1/vulns/ID | jq` shows one advisory, whose `affected` ranges
name the fixed releases. `./mvnw dependency:tree` shows which dependency brings in a Java
library.

### Advisories without an open-source fix

Spring Framework 6.2.19, which Spring Boot 3.5.16 manages, is the last open-source 6.2
release. The application does not use the features these advisories affect.

| Advisory                                            | Affected feature                                                        | Use in this application                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| GHSA-549f-4rpc-3rw9, CVE-2026-59281 (spring-web)    | HTML views that render binding errors through `Errors.getFieldErrors()` | None. No template engine or JSP support is on the classpath, and validation errors return fixed problem details. |
| GHSA-j9f9-w8pj-32f8, CVE-2026-47890 (spring-webmvc) | Server-Sent Events that render view fragments                           | None. No `SseEmitter`, fragment rendering or `text/event-stream` responses.                                      |
| GHSA-pc63-qcmh-9cmg, CVE-2026-47884 (spring-webmvc) | `XsltView`                                                              | None. No XSLT view is configured, and the planner is served as static resources.                                 |

Recheck this table when adding a controller that renders views or streams events.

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

The service images change when Docker pulls their tag again. `deploy.sh` pulls the Caddy image
whenever it builds or pulls the application images, so the public proxy moves to the newest
2.11 release on those deployments. Docker keeps using a pulled PostgreSQL image until the tag
is pulled again, for example with `docker compose pull db`.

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

Once any requirement has a hash, pip requires hashes for all of them. A new transitive
dependency therefore needs its own hashed pin before `pip install -r` succeeds, including one
that applies only on some platforms. Such a pin keeps the dependency's environment marker, as
`colorama` (for pytest) and `tzdata` (for psycopg) do for Windows. The ingestion image
installs with `--require-hashes`.
