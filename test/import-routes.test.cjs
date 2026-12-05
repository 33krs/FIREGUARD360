// The import routes over real HTTP, with Nest and multer as the API runs them.
// The use cases are stood in for: what they do against a database is in the
// integration probe.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const modules = path.join(root, "apps/api/node_modules");
const ORIGIN = "https://app.example.test";
const MIB = 1024 * 1024;
const BASE = "/api/v1/organizations/org-1/imports";
const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-imports-"));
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
  fs.symlinkSync(modules, path.join(scratch, "node_modules"), "dir");
});
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const load = (file) => require(path.join(scratch, file));

async function importApp(t) {
  const previous = process.env.APP_PUBLIC_URL;
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  const common = require(path.join(modules, "@nestjs/common"));
  const { NestFactory } = require(path.join(modules, "@nestjs/core"));
  const { SESSION_ACCOUNT, REQUEST_ORGANIZATION } = load(
    "modules/identidad/http/access.js",
  );
  const { ImportController, WORKBOOKS } = load(
    "modules/importacion/http/import-controller.js",
  );
  const upload = load("modules/importacion/http/import-upload.js");
  const useCases = load("modules/importacion/aplicacion/import-assets.js");
  const real = { ...useCases };

  const calls = [];
  const hooks = {
    review: async () => ({ summary: { assets: 1 }, errors: [] }),
    import: async () => ({ assets: 1 }),
    read: async (file) => [{ bytes: file.length }],
  };
  useCases.reviewImport = (_db, input) => {
    calls.push(["review", input]);
    return hooks.review();
  };
  useCases.importAssets = (_db, input) => {
    calls.push(["import", input]);
    return hooks.import();
  };
  const workbooks = {
    template: async () => Buffer.from("the template"),
    read: (file) => hooks.read(file),
  };

  let sessions = 0;
  class App {}
  common.Module({
    controllers: [ImportController],
    providers: [
      { provide: "LOGIN_DATABASE", useValue: "db" },
      { provide: WORKBOOKS, useValue: workbooks },
    ],
  })(App);
  const app = await NestFactory.create(App, {
    logger: false,
    forceCloseConnections: true,
  });
  // As the access guard leaves a request: an account of its own unless a test
  // says whose it is.
  app.useGlobalGuards({
    canActivate(context) {
      const request = context.switchToHttp().getRequest();
      request[SESSION_ACCOUNT] = hooks.account ?? `account-${(sessions += 1)}`;
      request[REQUEST_ORGANIZATION] = "org-1";
      return true;
    },
  });
  await app.listen(0, "127.0.0.1");
  const url = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  t.after(async () => {
    await app.close();
    Object.assign(useCases, real);
    if (previous === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = previous;
  });

  /** Each entry is a field: `[name, bytes]` for a file, `[name, text]` else. */
  const send = async (route, entries, { origin = ORIGIN } = {}) => {
    const form = new globalThis.FormData();
    for (const [name, value] of entries)
      if (Buffer.isBuffer(value))
        form.append(name, new globalThis.Blob([value]), "inventario.xlsx");
      else form.append(name, value);
    const response = await globalThis.fetch(url + BASE + route, {
      method: "POST",
      headers: origin ? { origin } : {},
      body: form,
      signal: globalThis.AbortSignal.timeout(20_000),
    });
    return {
      status: response.status,
      body: await response.json(),
      header: (name) => response.headers.get(name),
    };
  };

  /** Only the head of a request: what is answered did not read the body. */
  const open = (route, headers = {}) => {
    const request = http.request(url + BASE + route, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "multipart/form-data; boundary=xx",
        "content-length": "100000",
        ...headers,
      },
    });
    request.on("error", () => {});
    request.flushHeaders();
    const answered = new Promise((resolve) =>
      request.on("response", (response) => {
        response.resume();
        resolve({
          status: response.statusCode,
          retryAfter: response.headers["retry-after"],
        });
      }),
    );
    return Promise.race([answered, sleep(5000, null, { ref: false })]).finally(
      () => request.destroy(),
    );
  };

  return { upload, calls, hooks, send, open, url };
}

const file = (bytes = 5) => ["file", Buffer.alloc(bytes, 7)];

async function until(condition, what) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, what);
    await sleep(20);
  }
}

test("the template is an attachment that is not stored", async (t) => {
  const { url } = await importApp(t);
  const response = await globalThis.fetch(`${url}${BASE}/template`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), XLSX);
  assert.equal(
    response.headers.get("content-disposition"),
    'attachment; filename="plantilla-inventario.xlsx"',
  );
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "the template");
});

test("a review answers 200 and an import 201, for the organization and account of the session", async (t) => {
  const { send, calls, hooks } = await importApp(t);
  hooks.account = "member-1";
  const reviewed = await send("/review", [file(8)]);
  assert.equal(reviewed.status, 200);
  assert.deepEqual(reviewed.body, { summary: { assets: 1 }, errors: [] });
  const imported = await send("", [file(9)]);
  assert.equal(imported.status, 201);
  assert.deepEqual(imported.body, { summary: { assets: 1 } });
  assert.deepEqual(calls, [
    ["review", { organizationId: "org-1", rows: [{ bytes: 8 }] }],
    [
      "import",
      {
        organizationId: "org-1",
        actorAccountId: "member-1",
        rows: [{ bytes: 9 }],
      },
    ],
  ]);
});

test("each refusal has its status and its body", async (t) => {
  const { send, hooks, calls } = await importApp(t);
  const { ImportRefused } = load(
    "modules/importacion/aplicacion/import-assets.js",
  );
  const { FileRefused } = load("modules/importacion/dominio/sheet.js");
  const { NotAnInventoryManager } = load("modules/organizaciones/index.js");
  const errors = [{ row: 2, column: "codigo", reason: "code_taken" }];
  hooks.import = async () => {
    throw new ImportRefused(errors);
  };
  const refused = await send("", [file()]);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, {
    message: "The file has rows that cannot be imported",
    errors,
  });
  hooks.import = async () => {
    throw new NotAnInventoryManager();
  };
  assert.equal((await send("", [file()])).status, 403);
  hooks.import = async () => {
    throw new Error("database gone");
  };
  assert.equal((await send("", [file()])).status, 500);

  calls.length = 0;
  for (const [error, body] of [
    [
      new FileRefused("unreadable"),
      { message: "The file cannot be imported", reason: "unreadable" },
    ],
    [
      new FileRefused("missing_columns", ["codigo"]),
      {
        message: "The file cannot be imported",
        reason: "missing_columns",
        columns: ["codigo"],
      },
    ],
  ])
    for (const route of ["/review", ""]) {
      hooks.read = async () => {
        throw error;
      };
      const answered = await send(route, [file()]);
      assert.equal(answered.status, 400, route);
      assert.deepEqual(answered.body, body);
    }
  assert.deepEqual(calls, []);
});

test("one file of up to 2 MB in the field file is taken, and anything else is refused", async (t) => {
  const { send, calls, url } = await importApp(t);
  for (const route of ["/review", ""]) {
    assert.ok((await send(route, [file(2 * MIB)])).status < 300, route);
    const large = await send(route, [file(2 * MIB + 1)]);
    assert.equal(large.status, 413, route);
    assert.equal(large.body.message, "The file is larger than 2 MB");
    for (const entries of [
      [],
      [["photo", Buffer.alloc(5)]],
      [file(), file()],
      [file(), ["organizationId", "org-2"]],
      [["organizationId", "org-2"], file()],
      [["file", "not a file"]],
    ]) {
      const answered = await send(route, entries);
      assert.equal(answered.status, 400, JSON.stringify(entries.length));
      assert.equal(answered.body.message, "Invalid request");
    }
    const json = await globalThis.fetch(url + BASE + route, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(json.status, 415, route);
  }
  assert.equal(calls.length, 2);
});

test("an upload from another origin is refused before its body is read", async (t) => {
  const { open, send, calls } = await importApp(t);
  for (const route of ["/review", ""]) {
    assert.equal(
      (await open(route, { origin: "https://evil.test" }))?.status,
      403,
    );
    assert.equal((await send(route, [file()], { origin: null })).status, 403);
    assert.equal(
      (await open(route, { "content-type": "text/plain" }))?.status,
      415,
    );
  }
  assert.deepEqual(calls, []);
});

test(
  "one account has one file inside at a time, and the process only so many",
  { timeout: 30_000 },
  async (t) => {
    const { upload, hooks, send, open } = await importApp(t);
    assert.equal(upload.MAX_IMPORTS_PER_ACCOUNT, 1);
    assert.equal(upload.MAX_IMPORTS_AT_ONCE, 2);
    const finish = [];
    const hold = () => new Promise((resolve) => finish.push(resolve));
    const read = hooks.read;
    hooks.read = async () => {
      await hold();
      return [];
    };

    hooks.account = "member-1";
    const first = send("/review", [file()]);
    await until(() => finish.length === 1, "the first is inside");
    // Both routes share the places.
    const own = await open("");
    assert.equal(own?.status, 429);
    assert.match(own.retryAfter, /^[1-9]\d*$/);

    hooks.account = "member-2";
    const second = send("", [file()]);
    await until(() => finish.length === 2, "the second is inside");
    hooks.account = "member-3";
    const full = await open("/review");
    assert.equal(full?.status, 503);
    assert.match(full.retryAfter, /^[1-9]\d*$/);

    hooks.read = read;
    finish.forEach((resolve) => resolve());
    await Promise.all([first, second]);
    hooks.account = "member-1";
    assert.equal((await send("/review", [file()])).status, 200);
    // A file that is refused gives its place back as well.
    hooks.read = async () => {
      throw new Error("the reader ended");
    };
    assert.equal((await send("/review", [file()])).status, 500);
    hooks.read = read;
    assert.equal((await send("/review", [file()])).status, 200);
  },
);

test("the API has the import routes, and they ask for a session", () => {
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `const { createApp } = require(${JSON.stringify(path.join(scratch, "app.js"))});
       (async () => {
         const app = await createApp();
         await app.listen(0, "127.0.0.1");
         const base = "http://127.0.0.1:" + app.getHttpServer().address().port
           + "/api/v1/organizations/6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e/imports";
         const statuses = [];
         for (const [method, route] of [["GET", "/template"], ["POST", "/review"], ["POST", ""]])
           statuses.push((await fetch(base + route, { method })).status);
         process.stdout.write("\\nSTATUSES " + JSON.stringify(statuses) + "\\n");
         await app.close();
       })().catch((error) => { console.error(error); process.exitCode = 1; });`,
    ],
    {
      encoding: "utf8",
      timeout: 30_000,
      env: {
        PATH: process.env.PATH,
        APP_DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
        APP_PUBLIC_URL: `${ORIGIN}/`,
      },
    },
  );
  assert.equal(child.status, 0, child.stdout + child.stderr);
  const [, statuses] = /^STATUSES (.*)$/m.exec(child.stdout);
  // 403 is what the access guard answers without a session; 404 is no route.
  assert.deepEqual(JSON.parse(statuses), [403, 403, 403]);
});
