const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const nest = require("../apps/api/node_modules/@nestjs/common");

test("login database lifecycle disconnects the injected client", async () => {
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/identidad/http/login-module.ts",
    ),
    "utf8",
  );
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(js, {
    exports,
    require: (name) => {
      if (name === "@nestjs/common") return nest;
      if (name === "@nestjs/throttler")
        return { ThrottlerModule: { forRoot: () => ({}) } };
      if (name === "./login-controller") return { LoginController: class {} };
      if (name === "./logout-controller") return { LogoutController: class {} };
      if (name === "../../../common/database")
        return { createDatabaseClient: () => ({}) };
      if (name === "../../../common/public-url")
        return { readPublicUrl: () => "https://example.test/" };
      throw new Error(`Unexpected module: ${name}`);
    },
  });
  let disconnected = 0;
  const lifecycle = new exports.LoginDatabaseLifecycle({
    $disconnect: async () => {
      disconnected++;
    },
  });
  await lifecycle.onApplicationShutdown();
  assert.equal(disconnected, 1);
});
