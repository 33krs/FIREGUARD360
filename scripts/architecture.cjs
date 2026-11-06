const { existsSync } = require("node:fs");
const { spawnSync } = require("node:child_process");

const paths = ["apps", "packages", "test"].filter(existsSync);
const result = spawnSync(
  "corepack",
  ["pnpm", "exec", "depcruise", "--config", "--", ...paths],
  {
    stdio: "inherit",
  },
);
if (result.error || result.status === null) {
  throw result.error || new Error("Dependency cruiser did not exit normally");
}
process.exitCode = result.status;
