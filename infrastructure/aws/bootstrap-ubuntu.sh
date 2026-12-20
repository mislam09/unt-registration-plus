#!/bin/sh
# Prepare a fresh Ubuntu 24.04 EC2 instance (arm64 or x86_64) to run deploy.sh.
# Run once with sudo. Installs Docker Engine with Compose v2 and Buildx from Ubuntu's
# archive, the AWS CLI for SSM parameters, and the PostgreSQL client and Python for roles.sql.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "expected Ubuntu, found $ID" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q --no-install-recommends docker.io docker-compose-v2 docker-buildx \
  git curl ca-certificates postgresql-client python3 unattended-upgrades
systemctl enable --now docker
command -v aws >/dev/null 2>&1 || snap install aws-cli --classic

user=${SUDO_USER:-ubuntu}
usermod -aG docker "$user"
echo "Docker $(docker version --format '{{.Server.Version}}') ready. Log out and back in as $user."
