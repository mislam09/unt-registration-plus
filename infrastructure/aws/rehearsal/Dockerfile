# Stands in for a new Ubuntu 24.04 instance in verify-local.sh: systemd and the packages of
# the cloud image that the scripts need before bootstrap-ubuntu.sh installs the rest, and the
# SSH server, which it switches off.
FROM ubuntu:24.04@sha256:b70dd3c4c01054b2d52f59986b17a9b070612a0a8eee1bc8a8dde885bd120e18
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
  ca-certificates curl dbus iproute2 openssh-server python3 systemd systemd-sysv && rm -rf /var/lib/apt/lists/*
# The container image keeps packages from starting services and disables periodic updates.
RUN rm -f /usr/sbin/policy-rc.d /etc/apt/apt.conf.d/docker*
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
