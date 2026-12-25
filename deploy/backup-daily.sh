#!/bin/sh
# A backup a day; after a failure, another try within the hour.
trap 'exit 0' INT TERM
while true; do
  if backup.sh; then
    pause=86400
  else
    echo "Backup failed" >&2
    pause=3600
  fi
  sleep "$pause" &
  wait $!
done
