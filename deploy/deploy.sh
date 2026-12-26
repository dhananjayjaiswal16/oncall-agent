#!/usr/bin/env bash
# Puts a version on the server. To roll back, name an earlier commit.
#   deploy/deploy.sh ubuntu@203.0.113.5 [commit]
set -euo pipefail

host=${1:?give user@address of the server}
version=${2:-origin/main}
[[ $version =~ ^[A-Za-z0-9/._-]+$ ]] || { echo "not a commit or branch: $version" >&2; exit 1; }

ssh "$host" "set -e
  cd /opt/oncall-agent
  git fetch --quiet origin
  git checkout --quiet --detach $version
  docker compose up -d --build --wait --remove-orphans
  # These read their settings from files, which Compose does not watch.
  docker compose restart caddy prometheus alertmanager loki alloy
  docker image prune -f >/dev/null
  git log -1 --format='running %h %s'"
