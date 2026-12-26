const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const script = path.resolve(__dirname, "../deploy/rehearsal.sh");
const NAMED = `echo '{"Self":{"DNSName":"laptop.tail1234.ts.net."}}'`;

// The script in a folder of its own, with stand-ins for Docker and Tailscale.
function rehearsal(t, tailscale, exported = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-rehearsal-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(script, path.join(dir, "rehearsal.sh"));
  const command = (name, body) =>
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o755,
    });
  command("tailscale", tailscale);
  command("docker", 'echo "$@" >>"$(dirname "$0")/docker.log"');
  const settings = path.join(dir, "settings.rehearsal");
  const log = path.join(dir, "docker.log");
  return {
    settings,
    command,
    run: (...args) =>
      spawnSync("bash", [path.join(dir, "rehearsal.sh"), ...args], {
        encoding: "utf8",
        env: {
          ...process.env,
          ...exported,
          PATH: `${dir}:${process.env.PATH}`,
        },
      }),
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""),
  };
}

const values = (file) =>
  Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split(/=(.*)/s).slice(0, 2)),
  );

test("the first run writes private settings and starts the stack with them", (t) => {
  const { run, settings, calls } = rehearsal(t, NAMED);
  const result = run("up", "--detach");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.statSync(settings).mode & 0o777, 0o600);
  const written = values(settings);
  assert.equal(written.PUBLIC_ORIGIN, "https://laptop.tail1234.ts.net");
  // Plain HTTP, and only for this computer: Tailscale adds the HTTPS.
  assert.equal(written.DOMAIN, ":80");
  assert.equal(written.HTTP_PORT, "127.0.0.1:8080");
  assert.equal(written.HTTPS_PORT, "127.0.0.1:8443");
  const secrets = [
    written.DB_OWNER_PASSWORD,
    written.DB_API_PASSWORD,
    written.STORAGE_ROOT_PASSWORD,
    written.S3_SECRET_ACCESS_KEY,
    written.RESTIC_PASSWORD,
  ];
  for (const secret of secrets) assert.match(secret, /^[0-9a-f]{48}$/);
  assert.equal(new Set(secrets).size, secrets.length);
  const key = written.INVITATION_OUTBOX_ENCRYPTION_KEY;
  assert.equal(Buffer.from(key, "base64").length, 32);
  assert.equal(
    calls(),
    "compose --project-name fireguard-rehearsal --env-file settings.rehearsal " +
      "-f compose.yml -f drill.compose.yml up --detach\n",
  );
});

test("later runs keep the settings, whatever Tailscale says by then", (t) => {
  const { run, command, settings } = rehearsal(t, NAMED);
  assert.equal(run("up").status, 0);
  const first = fs.readFileSync(settings, "utf8");
  command("tailscale", "exit 1");
  assert.equal(run("down").status, 0);
  assert.equal(fs.readFileSync(settings, "utf8"), first);
});

test("without a Tailscale name nothing is written or started", (t) => {
  for (const tailscale of ["exit 1", `echo '{"Self":{"DNSName":""}}'`]) {
    const { run, settings, calls } = rehearsal(t, tailscale);
    const result = run("up");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Tailscale gave no name/);
    assert.equal(fs.existsSync(settings), false);
    assert.equal(calls(), "");
  }
});

test("a key that cannot be generated leaves no settings behind", (t) => {
  // All of openssl failing, and only the passwords failing.
  for (const openssl of ["exit 1", '[ "$2" = -base64 ] && echo key']) {
    const { run, command, settings, calls } = rehearsal(t, NAMED);
    command("openssl", openssl);
    assert.notEqual(run("up").status, 0);
    assert.equal(fs.existsSync(settings), false);
    assert.equal(calls(), "");
  }
});

test("what the shell exports does not override the settings", (t) => {
  const exported = { HTTP_PORT: "80", DOMAIN: "example.cl" };
  const { run, command, calls } = rehearsal(t, NAMED, exported);
  command(
    "docker",
    'echo "${HTTP_PORT-unset} ${DOMAIN-unset}" >>"$(dirname "$0")/docker.log"',
  );
  assert.equal(run("up").status, 0);
  assert.equal(calls(), "unset unset\n");
});
