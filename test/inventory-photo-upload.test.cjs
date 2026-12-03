// The upload route over real HTTP, with Nest and multer as the API runs them,
// and the wiring of the photo routes. No database and no storage are needed.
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
const TEN_MIB = 10 * 1024 * 1024;

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-upload-"));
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

/**
 * A route that only takes the upload in: `hooks.guard` runs before the upload
 * checks, as the access guard does, and `hooks.handle` as the handler.
 */
async function uploadApp(t) {
  const previous = process.env.APP_PUBLIC_URL;
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  const common = require(path.join(modules, "@nestjs/common"));
  const { NestFactory } = require(path.join(modules, "@nestjs/core"));
  const upload = require(
    path.join(scratch, "modules/inventario/http/photo-upload.js"),
  );
  const { SESSION_ACCOUNT } = require(
    path.join(scratch, "modules/identidad/http/access.js"),
  );
  const hooks = {};
  const taken = [];
  let sessions = 0;
  class Guard {
    async canActivate(context) {
      // A request is of an account of its own unless a test says whose it is.
      context.switchToHttp().getRequest()[SESSION_ACCOUNT] =
        hooks.account ?? `account-${(sessions += 1)}`;
      await hooks.guard?.();
      return true;
    }
  }
  class Route {
    async add(file) {
      taken.push(file ? file.buffer.length : null);
      await hooks.handle?.();
      return { size: file ? file.buffer.length : null };
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(Route.prototype, "add");
  common.UploadedFile()(Route.prototype, "add", 0);
  for (const decorate of [
    common.Post(),
    common.UseGuards(Guard),
    common.UseInterceptors(upload.PhotoUploadInterceptor),
  ])
    decorate(Route.prototype, "add", descriptor);
  common.Controller("upload")(Route);
  class App {}
  common.Module({ controllers: [Route] })(App);
  const app = await NestFactory.create(App, {
    logger: false,
    forceCloseConnections: true,
  });
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address();
  t.after(async () => {
    await app.close();
    if (previous === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = previous;
  });
  const url = `http://127.0.0.1:${port}/upload`;

  /** Each entry is a field: `[name, bytes]` for a file, `[name, text]` else. */
  const send = async (entries, { origin = ORIGIN } = {}) => {
    const form = new globalThis.FormData();
    for (const [name, value] of entries)
      if (Buffer.isBuffer(value))
        form.append(name, new globalThis.Blob([value]), "photo.jpg");
      else form.append(name, value);
    const response = await globalThis.fetch(url, {
      method: "POST",
      headers: origin ? { origin } : {},
      body: form,
      signal: globalThis.AbortSignal.timeout(20_000),
    });
    return answer(response.status, await response.text(), (name) =>
      response.headers.get(name),
    );
  };

  /**
   * Send the head of a request and, at most, the start of its body, which is
   * never finished: whatever is answered was answered without reading it.
   */
  const open = (headers = {}, start = "") => {
    const request = http.request(url, {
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
    if (start) request.write(start);
    const answered = new Promise((resolve) =>
      request.on("response", (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve(
            answer(
              response.statusCode,
              Buffer.concat(chunks).toString(),
              (name) => response.headers[name],
            ),
          ),
        );
      }),
    );
    return {
      request,
      /** The answer, or null when none came in the time given. */
      within: (milliseconds) =>
        Promise.race([answered, sleep(milliseconds, null, { ref: false })]),
    };
  };
  return { upload, hooks, taken, send, open, url };
}

function answer(status, text, header) {
  return { status, body: JSON.parse(text), header };
}

/** Wait for it, and fail instead of hanging when it never comes. */
async function until(condition, what) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, what);
    await sleep(20);
  }
}

const file = (bytes) => ["photo", Buffer.alloc(bytes, 7)];
const START =
  '--xx\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\n\r\nabc';

test("one file of up to 10 MB in the field photo is taken, and anything else in the form is refused", async (t) => {
  const { send, taken } = await uploadApp(t);
  assert.deepEqual((await send([file(5)])).body, { size: 5 });
  assert.deepEqual((await send([file(TEN_MIB)])).body, { size: TEN_MIB });
  assert.deepEqual(taken, [5, TEN_MIB]);
  const larger = await send([file(TEN_MIB + 1)]);
  assert.equal(larger.status, 413);
  assert.equal(larger.body.message, "The file is larger than 10 MB");
  for (const [what, entries] of [
    ["two files", [file(5), file(5)]],
    ["a file under another name", [["image", Buffer.alloc(5)]]],
    ["a text beside the file", [["note", "x"], file(5)]],
    ["a text after the file", [file(5), ["note", "x"]]],
    ["a text in place of the file", [["photo", "x"]]],
  ]) {
    const refused = await send(entries);
    assert.equal(refused.status, 400, what);
    // The names the client sent are not repeated to it.
    assert.equal(refused.body.message, "Invalid request", what);
  }
  assert.deepEqual(taken, [5, TEN_MIB]);
});

test("an upload is refused before its body is read when the origin or the type is not right", async (t) => {
  const { open, taken, send, url } = await uploadApp(t);
  for (const [what, headers, status] of [
    ["no origin", { origin: "" }, 403],
    ["another origin", { origin: "https://evil.test" }, 403],
    ["a form that is not multipart", { "content-type": "text/plain" }, 415],
    [
      "another multipart",
      { "content-type": "multipart/mixed; boundary=x" },
      415,
    ],
  ]) {
    const pending = open(headers);
    const refused = await pending.within(5000);
    assert.equal(refused?.status, status, what);
    pending.request.destroy();
  }
  // The API's own parser reads a JSON body before any route, so send it whole.
  const json = await globalThis.fetch(url, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: "{}",
    signal: globalThis.AbortSignal.timeout(5000),
  });
  assert.equal(json.status, 415);
  assert.deepEqual(taken, []);
  assert.equal((await send([file(5)], { origin: undefined })).status, 201);
  assert.equal((await send([file(5)], { origin: null })).status, 403);
});

test("a body that is not the form it says is refused, and one with no file reaches the handler as none", async (t) => {
  const { url, taken } = await uploadApp(t);
  const post = (body) =>
    globalThis.fetch(url, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "multipart/form-data; boundary=xx",
      },
      body,
      signal: globalThis.AbortSignal.timeout(10_000),
    });
  const cut = await post(START);
  assert.equal(cut.status, 400);
  assert.equal((await cut.json()).message, "Invalid request");
  assert.deepEqual(taken, []);
  const empty = await post("--xx--\r\n");
  assert.deepEqual(await empty.json(), { size: null });
});

test(
  "only so many uploads are taken in at once: one more is refused, before its body, with a time to retry",
  { timeout: 30_000 },
  async (t) => {
    const { upload, hooks, send, open, taken } = await uploadApp(t);
    const most = upload.MAX_UPLOADS_AT_ONCE;
    assert.ok(most >= 2 && most <= 10, `${most} uploads of 10 MB at once`);
    let finish;
    hooks.handle = () =>
      new Promise((resolve) => (finish ??= []).push(resolve));
    const busy = Array.from({ length: most }, () => send([file(5)]));
    await until(() => finish?.length === most, "every upload is inside");

    const pending = open();
    const refused = await pending.within(5000);
    pending.request.destroy();
    assert.equal(refused?.status, 503);
    assert.equal(
      refused.body.message,
      "Too many photos are being uploaded; try again shortly",
    );
    assert.match(refused.header("retry-after"), /^[1-9][0-9]*$/);
    assert.equal(taken.length, most);

    hooks.handle = undefined;
    finish.forEach((resolve) => resolve());
    assert.deepEqual(
      (await Promise.all(busy)).map(({ status }) => status),
      Array(most).fill(201),
    );
    assert.equal((await send([file(5)])).status, 201);
  },
);

test(
  "one account holds only some of the places: its next upload is refused while another account gets in",
  { timeout: 30_000 },
  async (t) => {
    const { upload, hooks, send, open, taken } = await uploadApp(t);
    const own = upload.MAX_UPLOADS_PER_ACCOUNT;
    assert.ok(own >= 1 && own < upload.MAX_UPLOADS_AT_ONCE / 2, `${own} each`);
    hooks.account = "member-1";
    const finish = [];
    hooks.handle = () => new Promise((resolve) => finish.push(resolve));
    const busy = Array.from({ length: own }, () => send([file(5)]));
    await until(() => finish.length === own, "its uploads are inside");

    const pending = open();
    const refused = await pending.within(5000);
    pending.request.destroy();
    assert.equal(refused?.status, 429);
    assert.equal(
      refused.body.message,
      "Too many of your photos are being uploaded; try again shortly",
    );
    assert.match(refused.header("retry-after"), /^[1-9][0-9]*$/);
    assert.equal(taken.length, own);

    hooks.account = "member-2";
    hooks.handle = undefined;
    assert.equal((await send([file(5)])).status, 201);
    finish.forEach((resolve) => resolve());
    await Promise.all(busy);
    hooks.account = "member-1";
    assert.equal((await send([file(5)])).status, 201);
  },
);

test(
  "an upload refused because the process is full does not count against its account",
  { timeout: 30_000 },
  async (t) => {
    const { upload, hooks, send, open } = await uploadApp(t);
    const finish = [];
    hooks.handle = () => new Promise((resolve) => finish.push(resolve));
    const busy = Array.from({ length: upload.MAX_UPLOADS_AT_ONCE }, () =>
      send([file(5)]),
    );
    await until(
      () => finish.length === upload.MAX_UPLOADS_AT_ONCE,
      "the process is full",
    );
    hooks.account = "member-1";
    for (let i = 0; i <= upload.MAX_UPLOADS_PER_ACCOUNT; i++) {
      const pending = open();
      assert.equal((await pending.within(5000))?.status, 503, `try ${i}`);
      pending.request.destroy();
    }
    hooks.handle = undefined;
    finish.forEach((resolve) => resolve());
    await Promise.all(busy);
    assert.equal((await send([file(5)])).status, 201);
  },
);

test(
  "a place is given back after a refusal, a failure and a client that goes away",
  { timeout: 60_000 },
  async (t) => {
    const { upload, hooks, send, open, taken } = await uploadApp(t);
    const most = upload.MAX_UPLOADS_AT_ONCE;
    const free = async (after) => {
      // All of the places, not only one, are free again.
      let finish = [];
      hooks.handle = () => new Promise((resolve) => finish.push(resolve));
      const all = Array.from({ length: most }, () => send([file(5)]));
      const deadline = Date.now() + 5000;
      while (finish.length < most && Date.now() < deadline) await sleep(20);
      const inside = finish.length;
      hooks.handle = undefined;
      finish.forEach((resolve) => resolve());
      await Promise.all(all);
      assert.equal(inside, most, `places free after ${after}`);
    };

    for (let i = 0; i <= most; i++) await send([["note", "x"]]);
    await free("refused forms");

    hooks.handle = () => {
      throw new Error("handler failed");
    };
    for (let i = 0; i <= most; i++)
      assert.equal((await send([file(5)])).status, 500);
    await free("failed handlers");

    // Cut while the body is being received.
    const cut = Array.from({ length: most }, () => open({}, START));
    await sleep(300);
    const full = open();
    assert.equal((await full.within(5000))?.status, 503, "they hold places");
    full.request.destroy();
    cut.forEach(({ request }) => request.destroy());
    await sleep(300);
    await free("clients that left while sending");

    // Cut before the upload is looked at, while the guard still runs.
    let letThrough;
    const held = new Promise((resolve) => (letThrough = resolve));
    hooks.guard = () => held;
    const early = Array.from({ length: most }, () => open({}, START));
    await sleep(300);
    early.forEach(({ request }) => request.destroy());
    await sleep(300);
    hooks.guard = undefined;
    letThrough();
    await sleep(300);
    const before = taken.length;
    await free("clients that left before the upload was looked at");
    assert.equal(taken.length, before + most);
  },
);

test(
  "a client that leaves while sending is not logged as a fault of the server",
  { timeout: 30_000 },
  async (t) => {
    const { open, taken } = await uploadApp(t);
    const { Logger } = require(path.join(modules, "@nestjs/common"));
    const errors = [];
    Logger.overrideLogger({
      log() {},
      warn() {},
      error: (...line) => errors.push(String(line[0])),
    });
    t.after(() => Logger.overrideLogger(false));
    const cut = open({}, START);
    await sleep(300);
    cut.request.destroy();
    await sleep(300);
    assert.deepEqual(errors, []);
    assert.deepEqual(taken, []);
  },
);

test(
  "a client that leaves does not free the place of an upload still being worked on",
  { timeout: 30_000 },
  async (t) => {
    const { upload, hooks, open, send } = await uploadApp(t);
    const most = upload.MAX_UPLOADS_AT_ONCE;
    const finish = [];
    hooks.handle = () => new Promise((resolve) => finish.push(resolve));
    const body = `${START}\r\n--xx--\r\n`;
    const clients = Array.from({ length: most }, () =>
      open({ "content-length": String(Buffer.byteLength(body)) }, body),
    );
    await until(() => finish.length === most, "every upload is inside");
    clients.forEach(({ request }) => request.destroy());
    await sleep(300);
    assert.equal((await send([file(5)])).status, 503);
    hooks.handle = undefined;
    finish.forEach((resolve) => resolve());
    await sleep(100);
    assert.equal((await send([file(5)])).status, 201);
  },
);

const STORAGE = {
  S3_ENDPOINT: "http://127.0.0.1:9000",
  S3_BUCKET: "fireguard-photos",
  S3_ACCESS_KEY_ID: "access-id-1",
  S3_SECRET_ACCESS_KEY: "do-not-log",
};

/** Start the API in a process of its own and ask for the routes named. */
function startApi(settings) {
  const id = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
  const base = `/api/v1/organizations/${id}/assets`;
  const routes = [
    ["GET", "/api/v1/salud"],
    ["GET", base],
    ["GET", `${base}/${id}/photos`],
    ["POST", `${base}/${id}/photos`],
    ["POST", `${base}/${id}/photos/${id}/main`],
    ["DELETE", `${base}/${id}/photos/${id}`],
  ];
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `const { createApp } = require(${JSON.stringify(path.join(scratch, "app.js"))});
       (async () => {
         const app = await createApp();
         await app.listen(0, "127.0.0.1");
         const base = "http://127.0.0.1:" + app.getHttpServer().address().port;
         const statuses = [];
         for (const [method, route] of ${JSON.stringify(routes)})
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
        ...settings,
      },
    },
  );
  const output = child.stdout + child.stderr;
  assert.equal(child.status, 0, output);
  assert.doesNotMatch(output, /do-not-log/);
  const [, statuses] = /^STATUSES (.*)$/m.exec(child.stdout);
  return { statuses: JSON.parse(statuses), output };
}

test("with the storage settings the photo routes ask for a session; without them the API starts, warns and has none", () => {
  const on = startApi(STORAGE);
  assert.deepEqual(on.statuses, [200, 403, 403, 403, 403, 403]);
  assert.doesNotMatch(on.output, /Photos disabled/);

  for (const [settings, warning] of [
    [{}, /Photos disabled: missing S3_ENDPOINT/],
    [{ ...STORAGE, S3_BUCKET: "" }, /Photos disabled: missing S3_BUCKET/],
    [
      { ...STORAGE, S3_ENDPOINT: "http://user:do-not-log@127.0.0.1:9000" },
      /Photos disabled: invalid S3_ENDPOINT/,
    ],
  ]) {
    const off = startApi(settings);
    // The assets keep answering as before.
    assert.deepEqual(off.statuses, [200, 403, 404, 404, 404, 404]);
    assert.match(off.output, warning);
  }
});
