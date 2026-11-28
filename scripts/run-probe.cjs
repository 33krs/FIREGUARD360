const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

/**
 * Run one probe in its own process. Every failure names the check, including
 * the probe being killed for passing its time limit.
 */
function runProbe(name, file, { env, limit = 60000, showOutput = true }) {
  const result = spawnSync(process.execPath, [file], {
    env,
    encoding: "utf8",
    timeout: limit,
    // A probe cannot ignore this one.
    killSignal: "SIGKILL",
  });
  const output = showOutput ? `\n${result.stderr}` : "";
  if (result.error?.code === "ETIMEDOUT")
    assert.fail(`${name} passed its ${limit} ms limit${output}`);
  if (result.error)
    assert.fail(`${name} could not finish: ${result.error.message}${output}`);
  const signal = result.signal ? ` (${result.signal})` : "";
  assert.equal(result.status, 0, `${name} failed${signal}${output}`);
}

module.exports = { runProbe };
