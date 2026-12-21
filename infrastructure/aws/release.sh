#!/bin/sh
# Release the checked-out commit from a workstation: build the arm64 images, upload them with
# the files of this directory to the release bucket, and deploy them on the instance through
# Systems Manager. Running it again for the same commit reuses the upload.
#   ./release.sh              release the commit that is checked out
#   ./release.sh --rollback   deploy the revision that ran before
# Needs Docker with Buildx, the AWS CLI v2 signed in to the account, git and python3, and the
# host stack that provision.sh creates.
set -eu
cd "$(dirname "$0")"
AWS_REGION=${PLANNER_REGION:-us-east-2} AWS_PAGER=
export AWS_REGION AWS_PAGER
fail() { echo "release: $*" >&2; exit 1; }

case ${1:-} in
--rollback)
  ./remote.sh ./deploy.sh --rollback
  exit
  ;;
'') ;;
*) fail "unknown argument $1" ;;
esac

# The rehearsal names its own revision, because it also runs with uncommitted changes.
revision=${PLANNER_REVISION:-}
if [ -z "$revision" ]; then
  [ -z "$(git status --porcelain)" ] || fail "commit or stash the changes first; a release is named after its commit"
  revision=$(git rev-parse --short HEAD)
fi
bucket=$(aws cloudformation describe-stacks --stack-name unt-registration-plus-host \
  --query "Stacks[0].Outputs[?OutputKey=='BucketName'].OutputValue" --output text)
[ -n "$bucket" ] || fail "the host stack names no bucket"
release=s3://$bucket/releases/$revision

if aws s3 ls "$release/images.tar.gz" >/dev/null 2>&1; then
  echo "release: images of revision $revision are already uploaded"
else
  root=$(git rev-parse --show-toplevel)
  # The rehearsal builds for the machine it runs on.
  platform=${PLANNER_PLATFORM:-linux/arm64}
  docker buildx build --platform "$platform" --load -t "unt-planner-app:$revision" "$root"
  docker buildx build --platform "$platform" --load -t "unt-planner-ingest:$revision" \
    -f "$root/ingestion/Dockerfile" "$root"
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  docker save --output "$work/images.tar" "unt-planner-app:$revision" "unt-planner-ingest:$revision"
  gzip "$work/images.tar"
  # COPYFILE_DISABLE and --no-xattrs keep macOS from adding its metadata to the archive.
  git ls-files -z . | COPYFILE_DISABLE=1 tar --no-xattrs --null -czf "$work/host.tar.gz" -T -
  aws s3 cp --only-show-errors "$work/host.tar.gz" "$release/host.tar.gz"
  # Last, because its presence marks a complete upload.
  aws s3 cp --only-show-errors "$work/images.tar.gz" "$release/images.tar.gz"
fi

# The script uses no secret: deploy.sh reads them on the instance with its role.
./remote.sh - <<SCRIPT
set -eu
export PATH=\$PATH:/snap/bin HOME=\${HOME:-/root} AWS_REGION=$AWS_REGION
# The first boot installs packages of its own. The aws-cli snap's default channel is version 1.
cloud-init status --wait >/dev/null 2>&1 || true
if ! command -v aws >/dev/null; then
  snap wait system seed.loaded
  snap install aws-cli --classic --channel=v2/stable
fi
mkdir -p /opt/unt-registration-plus
cd /opt/unt-registration-plus
aws s3 cp --only-show-errors $release/host.tar.gz /tmp/unt-registration-plus-host.tar.gz
tar -xzf /tmp/unt-registration-plus-host.tar.gz --no-same-owner
rm /tmp/unt-registration-plus-host.tar.gz
if [ ! -e .env ]; then
  (umask 077 && sed -e 's/^AWS_REGION=.*/AWS_REGION=$AWS_REGION/' -e 's/^BUCKET=.*/BUCKET=$bucket/' .env.example >.env)
fi
./bootstrap-ubuntu.sh
./deploy.sh --revision $revision
SCRIPT
url=$(aws cloudformation describe-stacks --stack-name unt-registration-plus-edge \
  --query "Stacks[0].Outputs[?OutputKey=='Url'].OutputValue" --output text 2>/dev/null) || url=
if [ -n "$url" ]; then
  curl -fsS --retry 5 --retry-delay 3 --retry-all-errors "$url/api/v1/health" >/dev/null ||
    fail "the instance is healthy, but $url/api/v1/health does not answer"
  echo "release: revision $revision answers at $url"
else
  echo "release: revision $revision is healthy on the instance; create the public address with ./provision.sh edge"
fi
