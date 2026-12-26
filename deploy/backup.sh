#!/bin/sh
# One encrypted backup of the database and the photos, off this server, then
# the removal of those older than 30 days.
set -eu
# A stop waits for the running command, which removes its lock on the storage.
trap 'exit 143' INT TERM
mkdir -p /work
# The daily run and one asked for by hand take turns.
exec 9>/work/lock
flock 9

status=0
restic cat config --no-lock >/dev/null || status=$?
# 10: the repository does not exist yet.
if [ "$status" -eq 10 ]; then restic init; elif [ "$status" -ne 0 ]; then exit "$status"; fi
# A run cut short leaves its lock, which would stop the removal of old backups.
# Only the lock of a process that is gone, or one of 30 minutes, is removed.
restic unlock

# An empty database must never be the latest backup: on a new server, that is
# what a restore would bring back.
organizations=$(psql -XAtc 'SELECT count(*) FROM "Organization"')
if [ "$organizations" = 0 ]; then
  echo "No organization yet: nothing to back up."
  date +%s >/work/last-success
  exit 0
fi

# The database first: a photo added meanwhile is only one file more, and one
# removed meanwhile was removed from the system too. Sessions are left out, as a
# restored one that was closed since would work again.
pg_dump --format=custom --exclude-table-data='public."Session"' \
  --file=/work/database.dump
restic backup --host fireguard /work/database.dump /photos
rm /work/database.dump
restic forget --host fireguard --keep-within 30d --prune
date +%s >/work/last-success
