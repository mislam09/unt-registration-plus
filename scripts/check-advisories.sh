#!/bin/sh
# Asks npm and the OSV database (https://osv.dev) about published advisories for every npm, Java and
# Python package. npm prints its own report, and each advisory from OSV is one line. The script needs
# curl, jq and Java 21, and stops when OSV does not answer.
set -eu
cd "$(dirname "$0")/.."

# npm audit fails when it finds an advisory. The other packages are checked all the same.
npm audit || true

(cd backend && ./mvnw -B -q dependency:list -DincludeScope=test -DoutputFile=target/dependencies.txt)
deps=$(grep -oE '[^ ]+:jar:[^ :]+' backend/target/dependencies.txt | sed 's/:jar:/:/')
answer=$(printf '%s\n' "$deps" |
  jq -Rn '{queries: [inputs | split(":") | {version: .[2], package: {ecosystem: "Maven", name: "\(.[0]):\(.[1])"}}]}' |
  curl -fsS https://api.osv.dev/v1/querybatch -d @-)
printf '%s\n' "$answer" |
  jq -r --arg deps "$deps" '($deps | split("\n")) as $d | .results | to_entries[] | "\($d[.key]) \(.value.vulns[]?.id)"'

grep -hoE '^[A-Za-z0-9_.-]+==[^ ;]+' ingestion/requirements*.txt | sort -u | while IFS='=' read -r name _ version; do
  answer=$(curl -fsS https://api.osv.dev/v1/query -d "{\"version\":\"$version\",
    \"package\":{\"ecosystem\":\"PyPI\",\"name\":\"$name\"}}")
  printf '%s\n' "$answer" | jq -r --arg dep "$name==$version" '.vulns[]? | "\($dep) \(.id) \(.summary)"'
done
