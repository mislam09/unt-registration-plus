# Stands in for a new Ubuntu 24.04 instance in verify-local.sh: systemd and the packages of
# the cloud image that the scripts need before bootstrap-ubuntu.sh installs the rest, and the
# SSH server, which it switches off.
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
  ca-certificates curl dbus iproute2 openssh-server python3 systemd systemd-sysv && rm -rf /var/lib/apt/lists/*
# The container image keeps packages from starting services and disables periodic updates.
RUN rm -f /usr/sbin/policy-rc.d /etc/apt/apt.conf.d/docker*
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
