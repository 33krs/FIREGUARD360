const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  setImmediate: turn,
  setTimeout: delay,
} = require("node:timers/promises");
const ts = require("typescript");
const vm = require("node:vm");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/modules/organizaciones/aplicacion/invitation-sender.ts",
    "utf8",
  );
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    {
      exports,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    },
  );
  return exports;
}

async function until(condition) {
  for (let tries = 0; !condition(); tries++) {
    assert.ok(tries < 400, "the loop did not get there");
    await delay(5);
  }
}

test("the loop sends everything due before waiting", async () => {
  const { startSendLoop } = load();
  let due = 3;
  let calls = 0;
  const stop = startSendLoop(
    async () => {
      calls++;
      return due-- > 0;
    },
    () => assert.fail("no error expected"),
    60_000,
  );
  await turn();
  assert.equal(calls, 4);
  // Stopping ends the wait at once.
  await stop();
  assert.equal(calls, 4);
});

test("the loop checks again after waiting, also after an error", async () => {
  const { startSendLoop } = load();
  let calls = 0;
  const errors = [];
  const stop = startSendLoop(
    async () => {
      if (calls++ === 0) throw Error("database unavailable");
      return false;
    },
    (error) => errors.push(error.message),
    5,
  );
  await until(() => calls >= 3);
  await stop();
  assert.deepEqual(errors, ["database unavailable"]);
});

test("stopping waits for the delivery in progress and starts no other", async () => {
  const { startSendLoop } = load();
  let calls = 0;
  let finish;
  const stop = startSendLoop(
    () => {
      calls++;
      return new Promise((resolve) => (finish = resolve));
    },
    () => assert.fail("no error expected"),
    5,
  );
  let stopped = false;
  const stopping = stop().then(() => (stopped = true));
  await turn();
  assert.equal(stopped, false);
  finish(true);
  await stopping;
  assert.equal(calls, 1);
});
