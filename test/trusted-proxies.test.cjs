const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/common/trusted-proxies.ts",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function("exports", "require", code)(exports, require);
  return exports.readTrustedProxies;
}

test("no proxy is trusted unless its address or subnet is listed", () => {
  const read = load();
  for (const TRUSTED_PROXIES of [undefined, "", "  "])
    assert.deepEqual(read({ TRUSTED_PROXIES }), []);
  assert.deepEqual(read({}), []);
  assert.deepEqual(
    read({ TRUSTED_PROXIES: " 127.0.0.1 , 10.1.0.0/16,::1,fd00::/8" }),
    ["127.0.0.1", "10.1.0.0/16", "::1", "fd00::/8"],
  );
});

test("anything else is rejected without echoing the value", () => {
  const read = load();
  for (const TRUSTED_PROXIES of [
    "true",
    "1",
    "*",
    "loopback",
    "proxy.example.test",
    "10.0.0.1,",
    "10.0.0.256",
    "10.0.0.0/",
    "10.0.0.0/0",
    "10.0.0.0/33",
    "10.0.0.0/8/8",
    "10.0.0.0/-1",
    "::/0",
    "fd00::/129",
    "fe80::1%eth0",
    // Node accepts these, but Express fails to start with most of them.
    "::10.0.0.1",
    "fd00::10.0.0.1",
    "64:ff9b::10.0.0.0/96",
    "::ffff:10.0.0.1",
    "127.0.0.1,secret-value",
  ])
    assert.throws(
      () => read({ TRUSTED_PROXIES }),
      { message: "Invalid TRUSTED_PROXIES" },
      TRUSTED_PROXIES,
    );
});
