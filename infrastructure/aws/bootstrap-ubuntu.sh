#!/bin/sh
# Prepare an Ubuntu 24.04 instance to run deploy.sh, as root. release.sh runs this before every
# deployment, so it changes only what differs. It installs Docker with Compose, switches the SSH
# server off, and sets up swap, automatic security updates with a reboot in a quiet hour, bounded
# logs, and the timers for backups, restore checks and metrics.
set -eu
cd "$(dirname "$0")"
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[ "$ID" = ubuntu ] || { echo "expected Ubuntu, found $ID" >&2; exit 1; }

# Installs standard input as a file and reports whether that changed it.
place() {
  cat >"$1.new"
  if cmp -s "$1.new" "$1"; then
    rm "$1.new"
    return 1
  fi
  mv "$1.new" "$1"
}

export DEBIAN_FRONTEND=noninteractive
packages='docker.io docker-compose-v2 curl ca-certificates python3 unattended-upgrades'
# shellcheck disable=SC2086 # one argument per package
if ! dpkg-query -W -f '${db:Status-Status}\n' $packages 2>/dev/null | grep -cx installed |
  grep -qx "$(echo "$packages" | wc -w)"; then
  # The daily update may hold the locks. The timeout does not cover the one that update takes.
  tries=0
  until apt-get update -q; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || { echo "bootstrap: cannot update the package lists" >&2; exit 1; }
    sleep 10
  done
  apt-get -o DPkg::Lock::Timeout=600 install -y -q --no-install-recommends $packages
fi

# Swap absorbs the peaks of imports and migrations. A container has no swap of its own.
if ! systemd-detect-virt --quiet --container && [ ! -e /swapfile ]; then
  fallocate -l 1G /swapfile.new
  chmod 600 /swapfile.new
  mkswap /swapfile.new >/dev/null
  mv /swapfile.new /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
  swapon /swapfile
fi

# Systems Manager is the way in. The security group blocks SSH from outside, but containers
# could reach the server through the gateway address of their networks.
systemctl mask --quiet --now ssh.socket ssh.service

# Containers keep running while an update restarts Docker.
mkdir -p /etc/docker
if place /etc/docker/daemon.json <<'JSON'; then
{
  "live-restore": true,
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" }
}
JSON
  systemctl restart docker
fi
systemctl enable --quiet --now docker

mkdir -p /etc/systemd/journald.conf.d
if place /etc/systemd/journald.conf.d/unt-registration-plus.conf <<'CONF'; then
[Journal]
SystemMaxUse=200M
MaxRetentionSec=14day
CONF
  systemctl restart systemd-journald
fi

# The clock is UTC, so 10:00 is 4 or 5 in the morning in Texas, after the nightly backup and
# the weekly restore check.
place /etc/apt/apt.conf.d/52unt-registration-plus <<'CONF' || true
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "10:00";
CONF

state=/var/lib/unt-registration-plus
install -d -m 700 "$state"
[ -e "$state/installed" ] || date +%s >"$state/installed"

changed=
for unit in systemd/*; do
  if place "/etc/systemd/system/${unit#systemd/}" <"$unit"; then changed=1; fi
done
[ -z "$changed" ] || systemctl daemon-reload
for timer in systemd/*.timer; do
  systemctl enable --quiet --now "${timer#systemd/}"
done
echo "bootstrap: Docker $(docker version --format '{{.Server.Version}}') and the timers are ready"
