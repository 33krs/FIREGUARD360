const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("access foundation denies unmarked and protected routes until sessions exist", (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-access-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const compile = spawnSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "-p",
      path.join(root, "apps/api/tsconfig.json"),
      "--outDir",
      scratch,
    ],
    { encoding: "utf8" },
  );
  assert.ifError(compile.error);
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  const { AccessGuard, PUBLIC_ROUTE, PublicRoute, ROLE_PERMISSIONS } = require(
    path.join(scratch, "access.js"),
  );
  const context = {
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
  };
  for (const value of [undefined, false, "true", [], {}]) {
    const guard = new AccessGuard({ getAllAndOverride: () => value });
    assert.equal(guard.canActivate(context), false);
  }
  const guard = new AccessGuard({
    getAllAndOverride: (key) => key === PUBLIC_ROUTE,
  });
  assert.equal(guard.canActivate(context), true);
  const { Reflector } = require(
    path.join(root, "apps/api/node_modules/@nestjs/core"),
  );
  class PublicController {}
  PublicRoute()(PublicController);
  const unmarked = () => {};
  const realGuard = new AccessGuard(new Reflector());
  assert.equal(
    realGuard.canActivate({
      getHandler: () => unmarked,
      getClass: () => PublicController,
    }),
    false,
  );
  const marked = () => {};
  PublicRoute()({}, "marked", { value: marked });
  assert.equal(
    realGuard.canActivate({
      getHandler: () => marked,
      getClass: () => PublicController,
    }),
    true,
  );
  assert.deepEqual(ROLE_PERMISSIONS.Consulta, ["read"]);
  assert.deepEqual(ROLE_PERMISSIONS.Operador, [
    "read",
    "movement:record",
    "inspection:record",
  ]);
  assert.deepEqual(ROLE_PERMISSIONS.EncargadoMaterial, [
    "read",
    "movement:record",
    "inspection:record",
    "inventory:manage",
    "maintenance:manage",
  ]);
  assert.deepEqual(ROLE_PERMISSIONS.Administrador, [
    "read",
    "movement:record",
    "inspection:record",
    "inventory:manage",
    "maintenance:manage",
    "users:manage",
    "organization:manage",
  ]);
});
