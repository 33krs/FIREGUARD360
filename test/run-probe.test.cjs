const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { runProbe } = require("../scripts/run-probe.cjs");

test("a probe failure names the check, including a passed time limit", (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-probe-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const probe = (body) => {
    const file = path.join(scratch, "probe.cjs");
    fs.writeFileSync(file, body);
    return file;
  };
  const options = { env: { ...process.env, PROBE_VALUE: "passed through" } };

  runProbe(
    "Passing",
    probe(
      'process.exitCode = process.env.PROBE_VALUE === "passed through" ? 0 : 1;',
    ),
    options,
  );

  const failing = probe(
    'process.stderr.write("detail"); process.exitCode = 1;',
  );
  assert.throws(
    () => runProbe("Failing", failing, options),
    /Failing failed[^]*detail/,
  );
  assert.throws(
    () => runProbe("Quiet", failing, { ...options, showOutput: false }),
    (error) =>
      error.message.startsWith("Quiet failed") &&
      !error.message.includes("detail"),
  );

  // Too much output is a failure even when the probe itself exits successfully.
  const noisy = probe('process.stdout.write("x".repeat(2 * 1024 * 1024));');
  assert.throws(
    () => runProbe("Noisy", noisy, options),
    /Noisy could not finish[^]*ENOBUFS/,
  );
  const killed = probe('process.kill(process.pid, "SIGKILL");');
  assert.throws(
    () => runProbe("Killed", killed, options),
    /Killed failed \(SIGKILL\)/,
  );

  // Ignoring SIGTERM must not keep a slow probe alive.
  const slow = probe(
    'process.on("SIGTERM", () => {}); setTimeout(() => {}, 20000);',
  );
  const started = Date.now();
  assert.throws(
    () => runProbe("Slow", slow, { ...options, limit: 500 }),
    /Slow passed its 500 ms limit/,
  );
  assert.ok(Date.now() - started < 10000);
});
