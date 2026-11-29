const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("GET /api/v1/salud responds successfully", async (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-api-"));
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
  const { createApp } = require(path.join(scratch, "app.js"));
  const previousDb = process.env.APP_DATABASE_URL;
  const previousUrl = process.env.APP_PUBLIC_URL;
  t.after(() => {
    if (previousDb === undefined) delete process.env.APP_DATABASE_URL;
    else process.env.APP_DATABASE_URL = previousDb;
    if (previousUrl === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = previousUrl;
  });
  delete process.env.APP_DATABASE_URL;
  delete process.env.APP_PUBLIC_URL;
  const unconfigured = await createApp();
  t.after(() => unconfigured.close());
  await unconfigured.listen(0, "127.0.0.1");
  const unconfiguredAddress = unconfigured.getHttpServer().address();
  const health = await globalThis.fetch(
    `http://127.0.0.1:${unconfiguredAddress.port}/api/v1/salud`,
  );
  assert.equal(health.status, 200);
  const disabled = await globalThis.fetch(
    `http://127.0.0.1:${unconfiguredAddress.port}/api/v1/login`,
    { method: "POST" },
  );
  assert.equal(disabled.status, 404);
  assert.equal(disabled.headers.get("set-cookie"), null);
  for (const [setting, settings] of [
    ["APP_PUBLIC_URL", { APP_PUBLIC_URL: "http://app.example.test/" }],
    [
      "APP_PUBLIC_URL",
      { APP_PUBLIC_URL: "http://app.example.test/?secret=do-not-log" },
    ],
    [
      "TRUSTED_PROXIES",
      {
        APP_PUBLIC_URL: "https://app.example.test/",
        TRUSTED_PROXIES: "127.0.0.1,do-not-log",
      },
    ],
    [
      "TRUSTED_PROXIES",
      {
        APP_PUBLIC_URL: "https://app.example.test/",
        TRUSTED_PROXIES: "::10.0.0.1",
      },
    ],
  ]) {
    const invalid = spawnSync(
      process.execPath,
      [
        "-e",
        `
    const { createApp } = require(${JSON.stringify(path.join(scratch, "app.js"))});
    (async () => {
      const app = await createApp();
      await app.listen(0, "127.0.0.1");
      const base = 'http://127.0.0.1:' + app.getHttpServer().address().port;
      const health = await fetch(base + '/api/v1/salud');
      const login = await fetch(base + '/api/v1/login', { method: 'POST' });
      if (health.status !== 200 || login.status !== 404 || login.headers.has('set-cookie')) process.exitCode = 1;
      await app.close();
    })().catch(() => { process.exitCode = 1; });
  `,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          APP_DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
          ...settings,
        },
      },
    );
    assert.equal(invalid.status, 0, invalid.stdout + invalid.stderr);
    assert.match(
      invalid.stdout + invalid.stderr,
      new RegExp(`Login disabled: invalid ${setting}`),
    );
    assert.doesNotMatch(invalid.stdout + invalid.stderr, /do-not-log/);
  }
  // The owner's connection alone never enables login.
  const ownerOnly = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const { createApp } = require(${JSON.stringify(path.join(scratch, "app.js"))});
    (async () => { await (await createApp()).close(); })().catch(() => { process.exitCode = 1; });
  `,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        APP_DATABASE_URL: "",
        DATABASE_URL: "postgresql://owner:do-not-log@127.0.0.1:1/unused",
        APP_PUBLIC_URL: "https://app.example.test/",
      },
    },
  );
  assert.equal(ownerOnly.status, 0, ownerOnly.stdout + ownerOnly.stderr);
  assert.match(
    ownerOnly.stdout + ownerOnly.stderr,
    /Login disabled: APP_DATABASE_URL is not set/,
  );
  assert.doesNotMatch(ownerOnly.stdout + ownerOnly.stderr, /do-not-log/);
  const withoutKey = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const { createApp } = require(${JSON.stringify(path.join(scratch, "app.js"))});
    (async () => { await (await createApp()).close(); })().catch(() => { process.exitCode = 1; });
  `,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        APP_DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
        APP_PUBLIC_URL: "https://app.example.test/",
        INVITATION_OUTBOX_ENCRYPTION_KEY: "do-not-log",
      },
    },
  );
  assert.equal(withoutKey.status, 0, withoutKey.stdout + withoutKey.stderr);
  assert.match(
    withoutKey.stdout + withoutKey.stderr,
    /Invitations disabled: missing or invalid INVITATION_OUTBOX_ENCRYPTION_KEY/,
  );
  assert.doesNotMatch(withoutKey.stdout + withoutKey.stderr, /do-not-log/);
  process.env.APP_DATABASE_URL =
    "postgresql://unused:unused@127.0.0.1:1/unused";
  process.env.APP_PUBLIC_URL = "https://app.example.test/";
  const app = await createApp();
  t.after(() => app.close());
  const { AccessGuard } = require(
    path.join(scratch, "modules/identidad/http/access.js"),
  );
  assert.equal(app.get(AccessGuard).db, app.get("LOGIN_DATABASE"));
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  const response = await globalThis.fetch(
    `http://127.0.0.1:${address.port}/api/v1/salud`,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
  const origin = `http://127.0.0.1:${address.port}`;
  const sameOrigin = await globalThis.fetch(`${origin}/api/v1/salud`, {
    headers: { origin },
  });
  assert.equal(sameOrigin.status, 200);
  const publicLogin = await globalThis.fetch(`${origin}/api/v1/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://app.example.test",
    },
    body: JSON.stringify({}),
  });
  // Login is public: an incomplete body reaches the handler, without a database.
  assert.equal(publicLogin.status, 400);
  assert.equal(publicLogin.headers.get("set-cookie"), null);
  const anonymousLogout = await globalThis.fetch(`${origin}/api/v1/logout`, {
    method: "POST",
    headers: { origin: "https://app.example.test" },
  });
  assert.equal(anonymousLogout.status, 403);
  const crossOrigin = await globalThis.fetch(`${origin}/api/v1/login`, {
    method: "OPTIONS",
    headers: {
      origin: "https://untrusted.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });
  assert.equal(crossOrigin.headers.get("access-control-allow-origin"), null);
  assert.equal(
    crossOrigin.headers.get("access-control-allow-credentials"),
    null,
  );
});

test("login module needs a public URL and rejects a request without its origin", async (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "fireguard-login-module-"),
  );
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
  const { Module } = require("../apps/api/node_modules/@nestjs/common");
  const {
    NestFactory,
    APP_GUARD,
  } = require("../apps/api/node_modules/@nestjs/core");
  const { AccessGuard } = require(
    path.join(scratch, "modules/identidad/http/access.js"),
  );
  const { LoginModule } = require(
    path.join(scratch, "modules/identidad/http/login-module.js"),
  );
  const previous = process.env.APP_DATABASE_URL;
  const previousPublicUrl = process.env.APP_PUBLIC_URL;
  delete process.env.APP_PUBLIC_URL;
  process.env.APP_DATABASE_URL =
    "postgresql://unused:unused@127.0.0.1:1/unused";
  t.after(() => {
    if (previous === undefined) delete process.env.APP_DATABASE_URL;
    else process.env.APP_DATABASE_URL = previous;
    if (previousPublicUrl === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = previousPublicUrl;
  });
  class TestModule {}
  Module({
    imports: [LoginModule],
    providers: [{ provide: APP_GUARD, useClass: AccessGuard }],
  })(TestModule);
  await assert.rejects(
    NestFactory.create(TestModule, { logger: false, abortOnError: false }),
    /Invalid APP_PUBLIC_URL/,
  );
  process.env.APP_PUBLIC_URL = "http://app.example.test/";
  await assert.rejects(
    NestFactory.create(TestModule, { logger: false, abortOnError: false }),
    /Invalid APP_PUBLIC_URL/,
  );
  process.env.APP_PUBLIC_URL = "https://app.example.test/";
  const app = await NestFactory.create(TestModule, { logger: false });
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  const response = await globalThis.fetch(
    `http://127.0.0.1:${address.port}/api/v1/login`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@example.test", password: "test" }),
    },
  );
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("set-cookie"), null);
});
