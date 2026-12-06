const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const {
  localContainerTestEnvironment,
} = require("./local-container-test-env.cjs");

const root = path.resolve(__dirname, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-test-home-"));
try {
  const result = spawnSync(
    process.execPath,
    ["--test", path.join(root, "test/prisma-integration.test.cjs")],
    {
      cwd: root,
      env: {
        ...localContainerTestEnvironment(home),
        PLAYWRIGHT_BROWSERS_PATH: path.join(
          root,
          "node_modules/.cache/ms-playwright",
        ),
        FIREGUARD_BROWSER_INTEGRATION: process.argv.includes("--browser")
          ? "1"
          : "0",
      },
      stdio: "inherit",
      // Safety net only: each step has its own limit. Reaching this one kills
      // the test from outside, without its cleanup.
      timeout: 1200000,
    },
  );
  if (result.error) {
    process.stderr.write(
      `Integration test runner failed: ${result.error.message}\n`,
    );
    if (result.error.code === "ETIMEDOUT")
      process.stderr.write(
        "A test database may still be running: docker ps -a --filter name=fireguard-i13-\n",
      );
    process.exitCode = 1;
  } else {
    process.exitCode = result.status === null ? 1 : result.status;
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
