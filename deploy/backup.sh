#!/usr/bin/env bash
# Saves the incident database, and keeps two weeks of copies.
set -euo pipefail
cd "$(dirname "$0")/.."
folder=${BACKUP_DIR:-/var/backups/oncall-agent}
file=$folder/oncall-$(date -u +%Y-%m-%dT%H%M%S).sql.gz

umask 077
mkdir -p "$folder"
# Written under another name first, so that a failed run never looks like a backup.
docker compose exec -T store pg_dump -U oncall --clean --if-exists oncall | gzip >"$file.part"
mv "$file.part" "$file"
find "$folder" -name 'oncall-*.sql.gz*' -mtime +14 -delete
echo "$file"
