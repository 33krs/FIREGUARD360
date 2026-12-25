#!/bin/sh
# One encrypted backup of the database and the photos, off this server, then
# the removal of those older than 30 days.
set -eu
mkdir -p /work
# The daily run and one asked for by hand take turns.
exec 9>/work/lock
flock 9

status=0
restic cat config >/dev/null || status=$?
# 10: the repository does not exist yet.
if [ "$status" -eq 10 ]; then restic init; elif [ "$status" -ne 0 ]; then exit "$status"; fi

# The database first: a photo added meanwhile is only one file more.
pg_dump --format=custom --file=/work/database.dump
restic backup --host fireguard /work/database.dump /photos
rm /work/database.dump
restic forget --host fireguard --keep-within 30d --prune
date +%s >/work/last-success
