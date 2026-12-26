#!/usr/bin/env bash
# Puts a backup back, replacing what is in the database.
#   sudo deploy/restore.sh /var/backups/oncall-agent/oncall-....sql.gz [database]
set -euo pipefail
file=$(realpath "${1:?give the backup file}")
database=${2:-oncall}
cd "$(dirname "$0")/.."

# A file cut short would otherwise be applied as far as it goes.
gunzip -t "$file"

if [ "$database" = oncall ]; then
  running=$(docker compose ps --status running --services | grep -Ex 'api|worker|runner' || true)
  if [ -n "$running" ]; then
    # Whatever happens next, what was running is started again.
    trap 'docker compose start $running' EXIT
    docker compose stop $running
  fi
fi
# The schema is emptied first, so that nothing newer than the backup is left behind. All of it is
# one transaction.
{
  echo "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC;"
  gunzip -c "$file"
} | docker compose exec -T store psql -U oncall -q -1 -v ON_ERROR_STOP=1 -f - "$database" >/dev/null
echo "restored $file into $database"
