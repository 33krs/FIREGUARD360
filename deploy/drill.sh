#!/usr/bin/env bash
# Rehearses the loss of the server on this machine: installs the stack under a
# project and ports of its own, saves data, backs it up, destroys it, restores
# it onto empty volumes and checks it came back. Needs Docker, curl and openssl.
# Everything it creates is removed at the end.
set -euo pipefail
cd "$(dirname "$0")"

project=fireguard-drill
origin=https://localhost:18443
work=$(mktemp -d)
secret() { openssl rand -hex 24; }
cat >"$work/settings" <<SETTINGS
DOMAIN=localhost
PUBLIC_ORIGIN=$origin
HTTP_PORT=127.0.0.1:18080
HTTPS_PORT=127.0.0.1:18443
PROXY_SUBNET=172.31.251.0/24
PROXY_RANGE=172.31.251.128/25
PROXY_ADDRESS=172.31.251.2
DB_OWNER_PASSWORD=$(secret)
DB_API_PASSWORD=$(secret)
STORAGE_ROOT_USER=drill-root
STORAGE_ROOT_PASSWORD=$(secret)
S3_ACCESS_KEY_ID=drill-api
S3_SECRET_ACCESS_KEY=$(secret)
INVITATION_OUTBOX_ENCRYPTION_KEY=$(openssl rand -base64 32)
RESTIC_REPOSITORY=/repository
RESTIC_PASSWORD=$(secret)
SETTINGS

compose() {
  docker compose --project-name "$project" --env-file "$work/settings" \
    -f compose.yml -f drill.compose.yml "$@"
}
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --tail 20 >&2 || true; fi
  compose --profile tools down --volumes >/dev/null 2>&1 || true
  rm -r "$work"
  exit "$status"
}
trap cleanup EXIT
step() { echo "== $*"; }
fail() {
  echo "FAILED: $*" >&2
  exit 1
}

sql() { compose exec -T postgres psql -U fireguard -d fireguard -XAtc "$1"; }
photo() { compose exec -T api node - "$@" <drill-photo.cjs; }

check_server() {
  for _ in $(seq 90); do
    curl -ksf "$origin/api/v1/salud" >/dev/null && break
    sleep 2
  done
  curl -ksf "$origin/api/v1/salud" >/dev/null || fail "no health answer"
  curl -ksf "$origin/organizaciones" | grep -q 'id="root"' || fail "no web"
  # After an update, a page kept from before would ask for files that are gone.
  curl -ksI "$origin/organizaciones" | grep -qi '^cache-control: no-cache' ||
    fail "the page may be reused without asking"
  code=$(curl -ks -o /dev/null -w '%{http_code}' "$origin/assets/gone-abc.js")
  [ "$code" = 404 ] || fail "a missing script answered $code"
  script=$(curl -ksf "$origin/organizaciones" | grep -o '/assets/[^"]*\.js' |
    head -n 1)
  curl -ksf -o /dev/null "$origin$script" || fail "no script for the web"
  # The API serves the invitation page, whose files sit beside it.
  for file in invitacion:text/html invitacion.js:text/javascript \
    invitacion.css:text/css; do
    curl -ksI "$origin/${file%:*}" |
      grep -qi "^content-type: ${file#*:}" || fail "${file%:*} is not the API's"
  done
  curl -ksf "$origin/manifest.webmanifest" | grep -q standalone ||
    fail "no manifest"
  # A wrong login reaches the database as the API's restricted user.
  code=$(curl -ks -o /dev/null -w '%{http_code}' "$origin/api/v1/login" \
    -H "Origin: $origin" -H 'Content-Type: application/json' \
    -d '{"email":"nobody@example.cl","password":"not a real password"}')
  [ "$code" = 401 ] || fail "login answered $code"
}
check_data() {
  [ "$(sql 'SELECT "name" FROM "Organization"')" = "Drill company" ] ||
    fail "the organization is not there"
  url=$(photo)
  [ "$(curl -ksf "$url")" = "the drill's photo" ] || fail "no photo"
  code=$(curl -ks -o /dev/null -w '%{http_code}' "${url%%\?*}")
  [ "$code" = 403 ] || fail "an unsigned photo address answered $code"
}

step "installing"
compose up --detach --build
check_server
# The native modules load in the image, and the daily backup reports healthy.
compose exec -T api node -e 'require("sharp")({ create: { width: 1, height: 1,
  channels: 3, background: "#000" } }).webp().toBuffer()
  .then(() => require("@node-rs/argon2").hash("drill"))'
compose up --detach --wait --wait-timeout 180 backup >/dev/null ||
  fail "the daily backup is not healthy"
[ "$(compose exec -T backup restic snapshots --json)" = "[]" ] ||
  fail "a server with no organization yet was backed up"
# Only the photos are read from the storage, however the path is written.
curl -ks --path-as-is \
  "$origin/minio/admin/v3/list-users/..%2f..%2f..%2f..%2ffireguard-photos/x" |
  grep -q 'id="root"' || fail "a disguised path reached the storage"
sql 'INSERT INTO "Organization" ("id", "name") VALUES (gen_random_uuid(), '\''Drill company'\'')' >/dev/null
photo put >/dev/null
password='the drill password'
hash=$(compose exec -T api node -e 'require("@node-rs/argon2")
  .hash(process.argv[1]).then((hash) => process.stdout.write(hash))' "$password")
sql "WITH account AS (
    INSERT INTO \"Account\" (\"id\", \"emailCanonical\", \"passwordHash\")
    VALUES (gen_random_uuid(), 'drill@example.cl', '$hash') RETURNING \"id\")
  INSERT INTO \"Session\" (\"id\", \"accountId\", \"tokenHash\")
  SELECT gen_random_uuid(), \"id\", 'drill-session' FROM account" >/dev/null
check_data

step "backing up, and dropping what is older than 30 days"
compose exec -T backup sh -c 'backup.sh && echo old >/work/database.dump &&
  restic backup --host fireguard --time "2020-01-01 00:00:00" /work/database.dump /photos' >/dev/null
compose exec -T backup restic snapshots --json | grep -q '"2020-01-01' ||
  fail "the old snapshot was not made"
compose exec -T backup backup.sh >/dev/null
if compose exec -T backup restic snapshots --json | grep -q '"2020-01-01'; then
  fail "a snapshot older than 30 days was kept"
fi

step "recovering from an interrupted backup"
compose exec -T backup sh -c '
  (sleep 30 | restic backup --host fireguard --stdin >/dev/null 2>&1) &
  sleep 5
  for p in /proc/[0-9]*; do
    head -c 6 "$p/cmdline" 2>/dev/null | grep -qa restic && kill -9 "${p#/proc/}"
  done
  true'
[ -n "$(compose exec -T backup restic list locks --no-lock)" ] ||
  fail "no lock was left to recover from"
compose exec -T backup backup.sh >/dev/null 2>&1 ||
  fail "an interrupted backup blocks the next ones"
rows=$(compose exec -T backup sh -c \
  'restic dump latest /work/database.dump | pg_restore --data-only -f -')
grep -q 'drill@example.cl' <<<"$rows" || fail "the dump has no accounts"
if grep -q 'drill-session' <<<"$rows"; then fail "the backup holds sessions"; fi
# Restored below: a backup from before sessions were left out, which holds them.
compose exec -T backup sh -c 'pg_dump --format=custom --file=/work/database.dump &&
  restic backup --host fireguard /work/database.dump /photos' >/dev/null

step "losing the server"
compose down >/dev/null
docker volume rm "${project}_database" "${project}_photos" >/dev/null

step "restoring onto an empty one"
compose --profile tools run --rm -T restore >/dev/null
compose up --detach
check_server
check_data
[ "$(sql 'SELECT count(*) FROM "Account"')" = 1 ] || fail "no account"
[ "$(sql 'SELECT count(*) FROM "Session"')" = 0 ] ||
  fail "a session of before the restore still works"
code=$(curl -ks -o /dev/null -w '%{http_code}' "$origin/api/v1/login" \
  -H "Origin: $origin" -H 'Content-Type: application/json' \
  -d "{\"email\":\"drill@example.cl\",\"password\":\"$password\"}")
case $code in 2??) ;; *) fail "nobody can sign in: $code" ;; esac

step "finding the operator's commands"
for command in create-organization bootstrap-administrator erase-account; do
  output=$(compose --profile tools run --rm -T operator \
    node "dist/cli/$command.js" 2>&1) && fail "$command ran without a terminal"
  grep -qi 'terminal' <<<"$output" || fail "$command: $output"
done

step "refusing to restore over data"
if compose --profile tools run --rm -T restore >/dev/null 2>&1; then
  fail "a second restore overwrote the server"
fi
check_data

echo "Drill passed."
