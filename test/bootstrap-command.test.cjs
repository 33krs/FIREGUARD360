const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("bootstrap command rejects non-interactive credentials without leaking them", (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-command-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const env = { ...process.env, CHECKPOINT_DISABLE: "1" };
  delete env.DATABASE_URL;
  const ts = require("typescript");
  const source = fs.readFileSync(
    path.join(root, "apps/api/src/cli/bootstrap-administrator.ts"),
    "utf8",
  );
  const cliDir = path.join(scratch, "cli");
  fs.mkdirSync(cliDir);
  fs.writeFileSync(
    path.join(cliDir, "bootstrap-administrator.js"),
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
  );
  env.NODE_OPTIONS = `--require ${path.join(root, "scripts/fixtures/bootstrap-terminal-mock.cjs")}`;
  env.TRACE = path.join(scratch, "trace-pipe");
  env.MODE = "ok";
  const probe = spawnSync(
    process.execPath,
    [path.join(scratch, "cli/bootstrap-administrator.js")],
    {
      env: { ...env, DATABASE_URL: "postgresql://test:secret@localhost/test" },
      input: "private-password\n",
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.ifError(probe.error);
  assert.equal(probe.status, 1);
  assert.match(probe.stderr, /interactive terminal/i);
  assert.doesNotMatch(
    probe.stdout + probe.stderr,
    /private-password|test:secret/,
  );
  const terminal = spawnSync(
    "python3",
    [path.join(root, "scripts/fixtures/bootstrap-terminal-probe.py")],
    {
      env: {
        ...env,
        PROBE_SCRATCH: scratch,
        PROBE_CLI: path.join(scratch, "cli/bootstrap-administrator.js"),
        PROBE_MOCK: path.join(
          root,
          "scripts/fixtures/bootstrap-terminal-mock.cjs",
        ),
      },
      encoding: "utf8",
      timeout: 60000,
    },
  );
  assert.ifError(terminal.error);
  assert.equal(terminal.status, 0, terminal.stdout + terminal.stderr);
});
