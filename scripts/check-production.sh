#!/bin/sh
# Checks a deployed planner from outside, as a student's browser reaches it: HTTPS, the public
# pages, the planner, the API and the extension with its myUNT test fixtures. Run it after each
# deployment from a checkout with "npm ci" and "npx playwright install chromium" done.
#
#   scripts/check-production.sh https://HOST [EXTENSION]
#
# When the website has a domain of its own, HOST is that domain, and PRODUCTION_API_URL is the address
# that the extension was built for, such as https://NAME.cloudfront.net. It is also checked to forward
# visitors to HOST.
#
# EXTENSION is the store package or the folder it was made from, built for the API's address. It defaults to the
# package that "VITE_API_BASE=https://HOST/api/v1 npm run release" writes to dist, which must have the
# version of the checkout. Name the published package to check that a newer server still works for
# the students who have it. Its version only has to be one that the server supports.
#
# The checks can run while students use the planner. They change nothing on the server, and a run sends
# it about 40 API requests one after another, far below the limits for one address (docs/api.md).
# Screenshots of the pages are left in test-results/production.
#
# To rehearse with a local copy behind Caddy, set PRODUCTION_CA to the file with its root
# certificate and PRODUCTION_HTTP_URL to its plain HTTP address. A copy without TLS can be checked
# at http://127.0.0.1:PORT, which skips the HTTPS checks.
set -eu

failed() {
  echo "check-production: $*" >&2
  exit 1
}
[ $# -ge 1 ] && [ $# -le 2 ] || failed "usage: $0 https://HOST [EXTENSION]"

# Paths are taken from where the script was called, and everything else runs from the checkout.
absolute() { printf '%s/%s\n' "$(cd "$(dirname "$1")" && pwd)" "$(basename "$1")"; }
[ -z "${2:-}" ] || [ -e "$2" ] || failed "$2 does not exist"
extension=${2:+$(absolute "$2")}
if [ -n "${PRODUCTION_CA:-}" ]; then
  [ -f "$PRODUCTION_CA" ] || failed "PRODUCTION_CA is not a file"
  PRODUCTION_CA=$(absolute "$PRODUCTION_CA")
  # Node reads extra authorities only from the environment it starts with.
  export PRODUCTION_CA NODE_EXTRA_CA_CERTS="$PRODUCTION_CA"
fi
cd "$(dirname "$0")/.."

PRODUCTION_URL=${1%/}
case $PRODUCTION_URL in
  https://* | http://127.0.0.1:*) export PRODUCTION_URL ;;
  *) failed "$1 is neither an https:// address nor http://127.0.0.1:PORT" ;;
esac
PRODUCTION_API_URL=${PRODUCTION_API_URL:-$PRODUCTION_URL}
export PRODUCTION_API_URL="${PRODUCTION_API_URL%/}"
unset PRODUCTION_VERSION
if [ -z "$extension" ]; then
  PRODUCTION_VERSION=$(node -p 'require("./package.json").version')
  export PRODUCTION_VERSION
  extension=$PWD/dist/unt-registration-plus-$PRODUCTION_VERSION.zip
  [ -f "$extension" ] ||
    failed "$extension is missing; name the published package, or build this one with" \
      "VITE_API_BASE=$PRODUCTION_API_URL/api/v1 npm run release"
fi
if [ -f "$extension" ]; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  trap 'exit 130' INT TERM
  unzip -q "$extension" -d "$work" || failed "$extension is not a zip package"
  extension=$work
fi
export PRODUCTION_EXTENSION="$extension"

# A planner that has just been replaced needs a few seconds to start.
curl -fsS -o /dev/null --max-time 10 --retry 6 --retry-delay 5 --retry-all-errors \
  ${PRODUCTION_CA:+--cacert "$PRODUCTION_CA"} "$PRODUCTION_URL/api/v1/health" ||
  failed "$PRODUCTION_URL/api/v1/health does not answer"

npx playwright test --config playwright.production.config.ts
