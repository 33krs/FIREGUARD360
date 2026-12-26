#!/bin/sh
# A backup a day; after a failure, or while there is nothing to keep yet,
# another look within the hour. A stop reaches the running backup and waits.
running=
stop() {
  trap '' INT TERM
  kill -TERM 0
  [ -z "$running" ] || wait "$running"
  exit 0
}
trap stop INT TERM

# After a reboot the database may start later than this.
until pg_isready -q; do
  sleep 5 &
  wait $!
done
while true; do
  backup.sh &
  running=$!
  pause=3600
  if ! wait "$running"; then
    echo "Backup failed" >&2
  elif [ "$(psql -XAtc 'SELECT count(*) FROM "Organization"')" != 0 ]; then
    pause=86400
  fi
  running=
  sleep "$pause" &
  wait $!
done
