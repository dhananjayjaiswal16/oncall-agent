#!/usr/bin/env bash
# Backs up, then throws away what the demo traffic piles up, which nothing else ever deletes.
set -euo pipefail
cd "$(dirname "$0")/.."

deploy/backup.sh
docker compose exec -T postgres psql -U shop -q -c "TRUNCATE orders" shop
docker compose exec -T orders sh -c 'for log in /var/log/shop/*.log; do : >"$log"; done'
