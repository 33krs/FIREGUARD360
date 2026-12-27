const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function compileApp(t) {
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
  return { root, scratch };
}

test("access foundation denies unmarked and protected routes until sessions exist", async (t) => {
  const { root, scratch } = compileApp(t);
  const {
    AccessGuard,
    PUBLIC_ROUTE,
    PublicRoute,
    AppMayChange,
    AuthenticatedRoute,
    SESSION_ACCOUNT,
    ROLE_PERMISSIONS,
  } = require(path.join(scratch, "modules/identidad/http/access.js"));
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
  const { issueSessionToken } = require(
    path.join(scratch, "modules/identidad/dominio/session-token.js"),
  );
  const { Logger } = require("../apps/api/node_modules/@nestjs/common");
  const originalError = Logger.error;
  const logs = [];
  Logger.error = (...args) => logs.push(args);
  t.after(() => {
    Logger.error = originalError;
  });
  const { token } = issueSessionToken();
  const handler = () => {};
  AuthenticatedRoute()({}, "handler", { value: handler });
  const now = new Date();
  let rows = [
    {
      id: "session-1",
      accountId: "account-1",
      createdAt: now,
      lastActiveAt: now,
    },
  ];
  let fails = false;
  const db = {
    $transaction: async (f) => {
      if (fails) throw new Error(`sensitive-db-url ${token}`);
      return f({
        $queryRaw: async () => rows,
        session: { update: async () => ({}) },
      });
    },
  };
  const sessionGuard = new AccessGuard(new Reflector(), db);
  const request = { headers: { cookie: `session=${token}` } };
  const sessionContext = {
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  };
  assert.equal(await sessionGuard.canActivate(sessionContext), true);
  assert.equal(request[SESSION_ACCOUNT], "account-1");
  request.headers.cookie = `session=${token}; session=${token}`;
  assert.equal(await sessionGuard.canActivate(sessionContext), false);
  assert.equal(request[SESSION_ACCOUNT], undefined);
  request.headers.cookie = "session=invalid";
  assert.equal(await sessionGuard.canActivate(sessionContext), false);
  // The app sends its token in this header; the scheme is not case sensitive.
  const { token: appToken } = issueSessionToken(true);
  for (const scheme of ["Bearer", "bearer"]) {
    request.method = "GET";
    request.headers = { authorization: `${scheme} ${appToken}` };
    assert.equal(await sessionGuard.canActivate(sessionContext), true);
    assert.equal(request[SESSION_ACCOUNT], "account-1");
  }
  // It only reads, even with the web's origin beside it.
  request.headers.origin = "https://app.example.test";
  request.method = "HEAD";
  assert.equal(await sessionGuard.canActivate(sessionContext), true);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", undefined]) {
    request.method = method;
    assert.equal(await sessionGuard.canActivate(sessionContext), false);
  }
  // Unless the route says the app may make that change.
  const allowed = () => {};
  AuthenticatedRoute()({}, "allowed", { value: allowed });
  AppMayChange()({}, "allowed", { value: allowed });
  request.method = "POST";
  assert.equal(
    await sessionGuard.canActivate({
      ...sessionContext,
      getHandler: () => allowed,
    }),
    true,
  );
  request.method = "GET";
  // Neither kind of token goes in by the other's way.
  for (const headers of [
    { cookie: `session=${appToken}` },
    { authorization: `Bearer ${token}` },
    // A token that was sent is the only identity: the cookie does not stand in.
    { authorization: "Bearer invalid", cookie: `session=${token}` },
  ]) {
    request.headers = headers;
    assert.equal(await sessionGuard.canActivate(sessionContext), false);
  }
  // Another scheme, such as one a proxy asks for, leaves the cookie in charge.
  request.headers = {
    authorization: "Basic dXNlcjpwYXNz",
    cookie: `session=${token}`,
  };
  assert.equal(await sessionGuard.canActivate(sessionContext), true);
  request.headers = { cookie: `session=${token}` };
  rows = [];
  assert.equal(await sessionGuard.canActivate(sessionContext), false);
  rows = [
    {
      id: "session-1",
      accountId: "account-1",
      createdAt: new Date(0),
      lastActiveAt: new Date(0),
    },
  ];
  assert.equal(await sessionGuard.canActivate(sessionContext), false);
  assert.deepEqual(logs, []);
  fails = true;
  // A session that could not be checked is not "no session": 403 would tell a
  // client it is signed out while its session stays open.
  const {
    ServiceUnavailableException,
  } = require("../apps/api/node_modules/@nestjs/common");
  await assert.rejects(
    sessionGuard.canActivate(sessionContext),
    ServiceUnavailableException,
  );
  assert.deepEqual(logs, [
    ["Session authentication dependency failed", "AccessGuard"],
  ]);
  assert.equal(JSON.stringify(logs).includes(token), false);
  assert.equal(JSON.stringify(logs).includes("sensitive-db-url"), false);
  assert.equal(
    await sessionGuard.canActivate({
      ...sessionContext,
      getHandler: () => unmarked,
    }),
    false,
  );
});

test("a declared permission requires a member whose role grants it", async (t) => {
  const { root, scratch } = compileApp(t);
  const {
    AccessGuard,
    AuthenticatedRoute,
    PublicRoute,
    REQUEST_ORGANIZATION,
    RequirePermission,
    SESSION_ACCOUNT,
  } = require(path.join(scratch, "modules/identidad/http/access.js"));
  const { issueSessionToken } = require(
    path.join(scratch, "modules/identidad/dominio/session-token.js"),
  );
  const modules = path.join(root, "apps/api/node_modules/@nestjs");
  const { Reflector } = require(path.join(modules, "core"));
  const { Logger } = require(path.join(modules, "common"));
  const originalError = Logger.error;
  const logs = [];
  Logger.error = (...args) => logs.push(args);
  t.after(() => {
    Logger.error = originalError;
  });
  const organizationId = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
  const { token } = issueSessionToken();
  const now = new Date();
  let membership = { role: "Administrador" };
  let fails = false;
  const queries = [];
  const named = [];
  // The organization transaction offers every operation; only one is used here.
  const offering = (own = {}) =>
    new Proxy(own, { get: (target, name) => target[name] ?? (() => {}) });
  const db = {
    // The query extension has its own test.
    $extends: () => db,
    $transaction: async (f) =>
      f({
        $queryRaw: async () => [
          {
            id: "session-1",
            accountId: "account-1",
            createdAt: now,
            lastActiveAt: now,
          },
        ],
        $executeRaw: async (_strings, id) => named.push(id),
        session: { update: async () => ({}) },
        account: offering(),
        alert: offering(),
        alertEmail: offering(),
        alertRun: offering(),
        asset: offering(),
        assetPhoto: offering(),
        assignment: offering(),
        auditEvent: offering(),
        category: offering(),
        checklist: offering(),
        discrepancy: offering(),
        inspection: offering(),
        invitation: offering(),
        invitationOutbox: offering(),
        maintenancePlan: offering(),
        movement: offering(),
        person: offering(),
        place: offering(),
        user: offering(db.user),
        workOrder: offering(),
      }),
    user: {
      findUnique: async (query) => {
        queries.push(query);
        if (fails) throw new Error("sensitive-db-url");
        return membership;
      },
    },
  };
  const guard = new AccessGuard(new Reflector(), db);
  const route = (...decorators) => {
    const handler = () => {};
    for (const decorate of decorators) decorate({}, "h", { value: handler });
    return handler;
  };
  const manage = route(RequirePermission("users:manage"));
  let request;
  const check = async ({
    handler = manage,
    params = { organizationId },
    cookie = `session=${token}`,
    controller = class {},
  } = {}) => {
    request = { headers: { cookie }, params };
    return guard.canActivate({
      getHandler: () => handler,
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => request }),
    });
  };
  const notFound = (error) => error.getStatus() === 404;

  assert.equal(await check(), true);
  // The membership is read inside the organization's transaction.
  assert.deepEqual(named, [organizationId]);
  assert.equal(request[SESSION_ACCOUNT], "account-1");
  assert.equal(typeof REQUEST_ORGANIZATION, "symbol");
  assert.equal(request[REQUEST_ORGANIZATION], organizationId);
  assert.deepEqual(queries.at(-1).where, {
    organizationId_accountId: { organizationId, accountId: "account-1" },
  });
  // Prisma matches batched lookups by value, so the identifier is canonical.
  assert.equal(
    await check({
      params: { organizationId: organizationId.toUpperCase() },
    }),
    true,
  );
  assert.equal(
    queries.at(-1).where.organizationId_accountId.organizationId,
    organizationId,
  );
  assert.equal(request[REQUEST_ORGANIZATION], organizationId);
  for (const role of ["Consulta", "Intruder", "toString"]) {
    membership = { role };
    assert.equal(await check(), false, role);
    assert.equal(request[REQUEST_ORGANIZATION], undefined, role);
  }
  membership = { role: "Administrador" };
  assert.equal(
    await check({ handler: route(RequirePermission("unknown:thing")) }),
    false,
  );
  // A declared permission is never weakened by another marker.
  membership = { role: "Consulta" };
  for (const marker of [PublicRoute(), AuthenticatedRoute()]) {
    const handler = route(RequirePermission("users:manage"), marker);
    assert.equal(await check({ handler }), false);
  }
  membership = null;
  await assert.rejects(check(), notFound);
  assert.equal(request[REQUEST_ORGANIZATION], undefined);
  // A value left on the request is never trusted.
  const stale = {
    headers: {},
    params: { organizationId },
    [REQUEST_ORGANIZATION]: organizationId,
  };
  assert.equal(
    await guard.canActivate({
      getHandler: () => manage,
      switchToHttp: () => ({ getRequest: () => stale }),
    }),
    false,
  );
  assert.equal(stale[REQUEST_ORGANIZATION], undefined);

  queries.length = 0;
  for (const invalid of [
    "not-a-uuid",
    `${organizationId}0`,
    "",
    [organizationId],
  ]) {
    await assert.rejects(
      check({ params: { organizationId: invalid } }),
      notFound,
    );
  }
  for (const params of [{}, undefined]) {
    assert.equal(await check({ params: params ?? null }), false);
  }
  assert.equal(await check({ cookie: "session=invalid" }), false);
  class Declared {}
  RequirePermission("read")(Declared);
  assert.equal(await check({ handler: () => {}, controller: Declared }), false);
  assert.deepEqual(queries, []);

  membership = { role: "Administrador" };
  assert.deepEqual(logs, []);
  fails = true;
  assert.equal(await check(), false);
  assert.deepEqual(logs, [["Membership lookup failed", "AccessGuard"]]);
});
