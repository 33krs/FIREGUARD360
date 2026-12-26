#!/usr/bin/env bash
# Runs the pilot's stack on this computer, for phones of the same Tailscale
# network to try it while there is no server. Tailscale serves it over HTTPS,
# so nothing listens outside this computer. Takes the arguments of
# `docker compose`:
#   deploy/rehearsal.sh up --detach --build
# Needs Docker, Tailscale, jq and openssl.
set -euo pipefail
cd "$(dirname "$0")"

settings=settings.rehearsal
if [ ! -f "$settings" ]; then
  name=$(tailscale status --json | jq -r '.Self.DNSName // empty') || name=
  name=${name%.}
  if [ -z "$name" ]; then
    echo "Tailscale gave no name for this computer: sign in and try again." >&2
    exit 1
  fi
  secret() { openssl rand -hex 24; }
  # Each one before anything is written: inside the text below, a failure would
  # leave a password empty and go on.
  owner_password=$(secret)
  api_password=$(secret)
  storage_password=$(secret)
  s3_secret=$(secret)
  restic_password=$(secret)
  invitation_key=$(openssl rand -base64 32)
  # It holds passwords: for this user only.
  umask 077
  cat >"$settings.new" <<SETTINGS
# Written by rehearsal.sh. Deleting it locks the data already saved out: run
# "rehearsal.sh down --volumes" first.
DOMAIN=:80
PUBLIC_ORIGIN=https://$name
HTTP_PORT=127.0.0.1:8080
HTTPS_PORT=127.0.0.1:8443
PROXY_SUBNET=172.31.252.0/24
PROXY_RANGE=172.31.252.128/25
PROXY_ADDRESS=172.31.252.2
DB_OWNER_PASSWORD=$owner_password
DB_API_PASSWORD=$api_password
STORAGE_ROOT_USER=fireguard-root
STORAGE_ROOT_PASSWORD=$storage_password
S3_ACCESS_KEY_ID=fireguard-api
S3_SECRET_ACCESS_KEY=$s3_secret
INVITATION_OUTBOX_ENCRYPTION_KEY=$invitation_key
RESTIC_REPOSITORY=/repository
RESTIC_PASSWORD=$restic_password
# Only the administrator can be created without email: to invite the others,
# fill in an SMTP account and run "rehearsal.sh up --detach" again.
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
SETTINGS
  mv "$settings.new" "$settings"
  echo "Settings written to deploy/$settings for https://$name" >&2
fi

# What the shell exports would win over the file: here the file decides.
# shellcheck disable=SC2046
unset $(sed -n 's/^\([A-Z0-9_]*\)=.*/\1/p' "$settings")

exec docker compose --project-name fireguard-rehearsal --env-file "$settings" \
  -f compose.yml -f drill.compose.yml "$@"
