#!/bin/sh
# Restores a backup onto an empty server: restore.sh [snapshot]
set -eu
snapshot=${1:-latest}
tables=$(psql -XAtc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
if [ "$tables" != 0 ]; then
  echo "The database is not empty: nothing was restored." >&2
  exit 1
fi
if [ -n "$(ls -A /photos)" ]; then
  echo "The photo storage is not empty: nothing was restored." >&2
  exit 1
fi
# No lock: reading needs none, and the lost server may have left one.
restic restore "$snapshot" --no-lock --host fireguard --target /restore
# The grants in the dump need the roles, which belong to the server.
psql -X -v password="$DB_API_PASSWORD" -f /usr/local/share/fireguard/roles.sql
pg_restore --exit-on-error --single-transaction --dbname="$PGDATABASE" /restore/work/database.dump
# Backups hold no sessions, but one made before they were left out does, and a
# session closed after it would work again: everyone signs in anew.
psql -XAtc 'DELETE FROM "Session"'
cp -a /restore/photos/. /photos/
echo "Restored. Repeat the erasures made after this backup before using it."
