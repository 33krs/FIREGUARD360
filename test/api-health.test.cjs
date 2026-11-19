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
  const previousDb = process.env.DATABASE_URL;
  const previousUrl = process.env.APP_PUBLIC_URL;
  t.after(() => {
    if (previousDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDb;
    if (previousUrl === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = previousUrl;
  });
  delete process.env.DATABASE_URL;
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
  for (const invalidUrl of [
    "http://app.example.test/",
    "http://app.example.test/?secret=do-not-log",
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
          DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
          APP_PUBLIC_URL: invalidUrl,
        },
      },
    );
    assert.equal(invalid.status, 0, invalid.stdout + invalid.stderr);
    assert.match(
      invalid.stdout + invalid.stderr,
      /Login disabled: invalid APP_PUBLIC_URL/,
    );
    assert.doesNotMatch(invalid.stdout + invalid.stderr, /do-not-log/);
  }
  process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";
  process.env.APP_PUBLIC_URL = "https://app.example.test/";
  const app = await createApp();
  t.after(() => app.close());
  const { AccessGuard } = require(path.join(scratch, "access.js"));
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
  const dormantLogin = await globalThis.fetch(`${origin}/api/v1/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://app.example.test",
    },
    body: JSON.stringify({ email: "test@example.test", password: "test" }),
  });
  assert.equal(dormantLogin.status, 403);
  assert.equal(dormantLogin.headers.get("set-cookie"), null);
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

test("login module stays closed under the global access guard", async (t) => {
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
  const { AccessGuard } = require(path.join(scratch, "access.js"));
  const { LoginModule } = require(path.join(scratch, "login-module.js"));
  const previous = process.env.DATABASE_URL;
  const previousPublicUrl = process.env.APP_PUBLIC_URL;
  delete process.env.APP_PUBLIC_URL;
  process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";
  t.after(() => {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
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
