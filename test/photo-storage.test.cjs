const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {
  setImmediate,
  setTimeout,
  setInterval,
  clearInterval,
} = require("node:timers");
const { URL } = require("node:url");
const zlib = require("node:zlib");
const { createRequire } = require("node:module");
const { spawn, spawnSync } = require("node:child_process");
const { load: loadSource } = require("../scripts/fixtures/inventory-load.cjs");

const root = path.resolve(__dirname, "..");
const sharp = createRequire(path.join(root, "apps/api/package.json"))("sharp");

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-photos-"));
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
});
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const load = (file) => require(path.join(scratch, "modules/inventario", file));
const newCleaner = () =>
  load("infraestructura/sharp-image-cleaner.js").createSharpImageCleaner();

const picture = (width, height) =>
  sharp({
    create: { width, height, channels: 3, background: "#c33" },
  });
const MIB = 1024 * 1024;

/** The chunks of a WebP file, in order. */
function webpChunks(data) {
  const names = [];
  for (let at = 12; at + 8 <= data.length;) {
    names.push(data.toString("latin1", at, at + 4));
    const size = data.readUInt32LE(at + 4);
    at += 8 + size + (size % 2);
  }
  return names;
}

const complete = {
  S3_ENDPOINT: "http://127.0.0.1:9000",
  S3_BUCKET: "fireguard-photos",
  S3_ACCESS_KEY_ID: "access-id-1",
  S3_SECRET_ACCESS_KEY: "secret-value-9f3",
};

test("the limits of the plan are the ones the code holds", () => {
  const photo = load("dominio/photo.js");
  assert.equal(photo.MAX_PHOTOS_PER_ASSET, 5);
  assert.equal(photo.MAX_PHOTO_BYTES, 10 * MIB);
  assert.equal(photo.MAX_PHOTO_SIDE, 1600);
  assert.equal(photo.PHOTO_URL_SECONDS, 300);
  assert.equal(photo.PHOTO_CONTENT_TYPE, "image/webp");
});

test("JPEG, PNG and WebP all become a WebP of the same size", async () => {
  const cleaner = newCleaner();
  const inputs = {
    jpeg: await picture(64, 48).jpeg().toBuffer(),
    png: await picture(64, 48).png().toBuffer(),
    webp: await picture(64, 48).webp().toBuffer(),
  };
  for (const [name, input] of Object.entries(inputs)) {
    const clean = await cleaner.clean(input);
    assert.equal(clean.contentType, "image/webp", name);
    assert.equal((await sharp(clean.data).metadata()).format, "webp", name);
    assert.deepEqual([clean.width, clean.height], [64, 48], name);
  }
});

test("I-11: nothing of the original's metadata, GPS included, reaches the output", async () => {
  const input = await picture(200, 100)
    .jpeg()
    .withIccProfile("p3")
    .withExif({
      IFD0: { Copyright: "SECRET-OWNER" },
      IFD3: {
        GPSLatitudeRef: "S",
        GPSLatitude: "33/1 26/1 0/1",
        GPSMapDatum: "SECRET-DATUM",
      },
    })
    .toBuffer();
  // The fixture really carries what the cleaner must remove.
  const before = await sharp(input).metadata();
  assert.ok(before.exif && before.icc);
  assert.ok(input.includes("SECRET-OWNER") && input.includes("SECRET-DATUM"));

  const { data } = await newCleaner().clean(input);
  assert.ok(!data.includes("SECRET-OWNER") && !data.includes("SECRET-DATUM"));
  const after = await sharp(data).metadata();
  assert.ok(!after.exif && !after.icc && !after.xmp && !after.iptc);
  for (const chunk of ["EXIF", "XMP ", "ICCP"])
    assert.ok(!webpChunks(data).includes(chunk), chunk);
});

test("the orientation in the metadata is applied before it is dropped", async () => {
  const input = await picture(200, 100)
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  assert.equal((await sharp(input).metadata()).orientation, 6);
  const clean = await newCleaner().clean(input);
  assert.deepEqual([clean.width, clean.height], [100, 200]);
  assert.ok(!(await sharp(clean.data).metadata()).exif);
});

test("a side is at most 1600 px, with the proportions kept, and a small image is not enlarged", async () => {
  const cleaner = newCleaner();
  const size = async (width, height) => {
    const clean = await cleaner.clean(
      await picture(width, height).jpeg().toBuffer(),
    );
    const meta = await sharp(clean.data).metadata();
    assert.deepEqual([meta.width, meta.height], [clean.width, clean.height]);
    return [clean.width, clean.height];
  };
  assert.deepEqual(await size(4000, 3000), [1600, 1200]);
  assert.deepEqual(await size(3000, 4000), [1200, 1600]);
  assert.deepEqual(await size(1600, 1600), [1600, 1600]);
  assert.deepEqual(await size(300, 200), [300, 200]);
});

test("only JPEG, PNG and WebP are accepted, whatever the file claims to be", async () => {
  const cleaner = newCleaner();
  const refused = {
    "a GIF": await picture(8, 8).gif().toBuffer(),
    "a TIFF": await picture(8, 8).tiff().toBuffer(),
    "an SVG": Buffer.from(
      "<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>",
    ),
    "a PDF": Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n"),
    "a HEIC": Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from("ftypheic"),
      Buffer.alloc(32),
    ]),
    text: Buffer.from("this is not an image"),
    "a script": Buffer.from("#!/bin/sh\nrm -rf /\n"),
    "an empty file": Buffer.alloc(0),
    "a single byte": Buffer.from([0xff]),
  };
  for (const [name, input] of Object.entries(refused))
    await assert.rejects(
      cleaner.clean(input),
      (error) =>
        error.name === "UnsupportedImage" &&
        error.reason === "type" &&
        error.message === "Unsupported image",
      name,
    );
});

test("a file that is cut short or broken is not an image", async () => {
  const cleaner = newCleaner();
  const jpeg = await picture(400, 300).jpeg().toBuffer();
  const png = await picture(400, 300).png().toBuffer();
  const broken = {
    "a JPEG cut in half": jpeg.subarray(0, jpeg.length >> 1),
    "a PNG cut in half": png.subarray(0, png.length >> 1),
    "a JPEG header and nothing else": jpeg.subarray(0, 4),
    "a JPEG with garbage inside": Buffer.concat([
      jpeg.subarray(0, 200),
      Buffer.alloc(300, 0xab),
    ]),
  };
  for (const [name, input] of Object.entries(broken))
    await assert.rejects(
      cleaner.clean(input),
      (error) =>
        error.name === "UnsupportedImage" && error.reason === "unreadable",
      name,
    );
});

test("10 MB is the most a file may be, and an image with too many pixels is refused before it is decoded", async () => {
  const cleaner = newCleaner();
  const jpeg = await picture(64, 48).jpeg().toBuffer();
  // Zeros after the end of a JPEG are ignored by decoders.
  const padded = (bytes) =>
    Buffer.concat([jpeg, Buffer.alloc(bytes - jpeg.length)]);
  const exact = await cleaner.clean(padded(10 * MIB));
  assert.deepEqual([exact.width, exact.height], [64, 48]);
  await assert.rejects(
    cleaner.clean(padded(10 * MIB + 1)),
    (error) => error.name === "UnsupportedImage" && error.reason === "size",
  );

  // About 190 KB of PNG that would take 64 million pixels to decode.
  const bomb = await sharp(Buffer.alloc(8000 * 8000), {
    raw: { width: 8000, height: 8000, channels: 1 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
  assert.ok(bomb.length < MIB);
  await assert.rejects(
    cleaner.clean(bomb),
    (error) => error.name === "UnsupportedImage" && error.reason === "size",
  );
});

test("the settings are read from the environment, and the public address falls back to the internal one", () => {
  const { readObjectStorageSettings } = load(
    "infraestructura/object-storage-settings.js",
  );
  assert.deepEqual(readObjectStorageSettings(complete), {
    endpoint: "http://127.0.0.1:9000",
    publicEndpoint: "http://127.0.0.1:9000",
    region: "us-east-1",
    bucket: "fireguard-photos",
    accessKeyId: "access-id-1",
    secretAccessKey: "secret-value-9f3",
  });
  assert.deepEqual(
    readObjectStorageSettings({
      ...complete,
      S3_ENDPOINT: "http://minio:9000",
      S3_PUBLIC_ENDPOINT: "https://photos.example.test",
      S3_REGION: "sa-east-1",
    }),
    {
      endpoint: "http://minio:9000",
      publicEndpoint: "https://photos.example.test",
      region: "sa-east-1",
      bucket: "fireguard-photos",
      accessKeyId: "access-id-1",
      secretAccessKey: "secret-value-9f3",
    },
  );
});

test("a missing or invalid setting is named, and no value is ever echoed", () => {
  const { readObjectStorageSettings } = load(
    "infraestructura/object-storage-settings.js",
  );
  for (const name of [
    "S3_ENDPOINT",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
  ])
    assert.throws(
      () => readObjectStorageSettings({ ...complete, [name]: "" }),
      { message: `missing ${name}` },
      name,
    );

  const invalid = {
    S3_ENDPOINT: [
      "not a url",
      "ftp://storage.example.test",
      "http://user:hunter2@storage.example.test",
      "http://:hunter2@storage.example.test",
      "http://user@storage.example.test",
      "http://storage.example.test/?x=hunter2",
      "http://storage.example.test/prefix",
      "http://storage.example.test/#hunter2",
    ],
    S3_PUBLIC_ENDPOINT: [
      "not a url",
      "http://user:hunter2@127.0.0.1:9000",
      // A signed address must not travel in clear outside this machine.
      "http://photos.example.test",
      "http://10.0.0.5:9000",
    ],
    S3_BUCKET: [
      "ab",
      "A-bucket",
      "a_b_c",
      "-abc",
      "abc-",
      "a..b",
      "a/b",
      "x".repeat(64),
    ],
    S3_REGION: ["US EAST", "us_east_1", "x".repeat(40)],
  };
  for (const [name, values] of Object.entries(invalid))
    for (const value of values) {
      assert.throws(
        () => readObjectStorageSettings({ ...complete, [name]: value }),
        (error) =>
          error.message === `invalid ${name}` &&
          !error.message.includes("hunter2"),
        `${name}=${value}`,
      );
    }
  for (const [name, value] of [
    ["S3_PUBLIC_ENDPOINT", "http://localhost:9000"],
    ["S3_PUBLIC_ENDPOINT", "http://127.0.0.1:9000"],
    ["S3_PUBLIC_ENDPOINT", "http://[::1]:9000"],
    ["S3_PUBLIC_ENDPOINT", "https://photos.example.test"],
    ["S3_BUCKET", "photos.dev"],
    ["S3_BUCKET", "abc"],
  ])
    assert.doesNotThrow(
      () => readObjectStorageSettings({ ...complete, [name]: value }),
      `${name}=${value}`,
    );
});

/** A server that answers like S3 and keeps what it was sent. */
async function fakeStorage(answer) {
  const requests = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks),
      });
      answer(request, response);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    requests,
    url: `http://127.0.0.1:${server.address().port}`,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function storageFor(url, extra = {}) {
  const { readObjectStorageSettings } = load(
    "infraestructura/object-storage-settings.js",
  );
  const { createS3PhotoStorage } = load("infraestructura/s3-photo-storage.js");
  return createS3PhotoStorage(
    readObjectStorageSettings({ ...complete, S3_ENDPOINT: url, ...extra }),
  );
}

const KEY = "organizations/org-1/assets/asset-1/photo-1.webp";

test("a photo is written, signed, at the path of its bucket and with its type", async (t) => {
  const server = await fakeStorage((request, response) => {
    response.writeHead(200, { etag: '"abc"' });
    response.end();
  });
  t.after(() => server.close());
  const body = Buffer.from("the bytes of a webp");
  await storageFor(server.url).put(KEY, body);

  assert.equal(server.requests.length, 1);
  const [request] = server.requests;
  assert.equal(request.method, "PUT");
  // The SDK adds `?x-id=PutObject`, which S3 ignores.
  assert.equal(
    new URL(request.url, server.url).pathname,
    `/fireguard-photos/${KEY}`,
  );
  assert.equal(request.headers["content-type"], "image/webp");
  assert.deepEqual(request.body, body);
  assert.match(
    request.headers.authorization,
    /^AWS4-HMAC-SHA256 Credential=access-id-1\//,
  );
  assert.ok(!JSON.stringify(request.headers).includes("secret-value-9f3"));
});

test("a photo is removed with a DELETE, and removing one that is gone is not a failure", async (t) => {
  const server = await fakeStorage((request, response) => {
    response.writeHead(204);
    response.end();
  });
  t.after(() => server.close());
  await storageFor(server.url).remove(KEY);
  assert.deepEqual(
    server.requests.map(({ method, url }) => [
      method,
      new URL(url, server.url).pathname,
    ]),
    [["DELETE", `/fireguard-photos/${KEY}`]],
  );
});

test("a failure carries a code and nothing of what the server said", async (t) => {
  const { PhotoStorageError } = load("aplicacion/photo-ports.js");
  const denied = await fakeStorage((request, response) => {
    response.writeHead(403, { "content-type": "application/xml" });
    response.end(
      "<Error><Code>AccessDenied</Code><Message>key secret-value-9f3 for bucket internal-name</Message></Error>",
    );
  });
  t.after(() => denied.close());
  await assert.rejects(
    storageFor(denied.url).put(KEY, Buffer.from("x")),
    (error) =>
      error instanceof PhotoStorageError &&
      error.reason === "AccessDenied" &&
      error.message === "Photo storage failed" &&
      error.cause === undefined &&
      !JSON.stringify([error.message, error.reason]).includes(
        "secret-value-9f3",
      ),
  );

  // Nobody listens: the SDK's error is a plain Error with the code on it.
  const closed = await fakeStorage(() => {});
  const refused = closed.url;
  await closed.close();
  await assert.rejects(
    storageFor(refused).remove(KEY),
    (error) =>
      error instanceof PhotoStorageError && error.reason === "ECONNREFUSED",
  );

  const reset = await fakeStorage((request) => request.socket.destroy());
  t.after(() => reset.close());
  await assert.rejects(
    storageFor(reset.url).remove(KEY),
    (error) =>
      error instanceof PhotoStorageError &&
      error.message === "Photo storage failed",
  );
});

test("only a key the service writes is accepted: no path climbing, no spaces, no empty parts", async (t) => {
  const server = await fakeStorage((request, response) => {
    response.writeHead(200);
    response.end();
  });
  t.after(() => server.close());
  const storage = storageFor(server.url);
  for (const key of [
    "",
    "/absolute",
    "a/../b",
    "a//b",
    "a b",
    "a\nb",
    "..",
    "a/",
    "é/x",
  ]) {
    await assert.rejects(
      storage.put(key, Buffer.from("x")),
      { reason: "invalid key" },
      key,
    );
    await assert.rejects(storage.remove(key), { reason: "invalid key" }, key);
    await assert.rejects(
      storage.presignedUrl(key),
      { reason: "invalid key" },
      key,
    );
  }
  assert.equal(server.requests.length, 0);
});

test("the address to view a photo is signed for the public endpoint and lasts five minutes", async () => {
  const url = new URL(
    await storageFor("http://minio:9000", {
      S3_PUBLIC_ENDPOINT: "https://photos.example.test",
    }).presignedUrl(KEY),
  );
  assert.equal(url.origin, "https://photos.example.test");
  assert.equal(url.pathname, `/fireguard-photos/${KEY}`);
  assert.equal(url.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "host");
  assert.match(url.searchParams.get("X-Amz-Credential"), /^access-id-1\//);
  assert.ok(!url.href.includes("secret-value-9f3"));

  const { createS3PhotoStorage } = load("infraestructura/s3-photo-storage.js");
  const { readObjectStorageSettings } = load(
    "infraestructura/object-storage-settings.js",
  );
  const short = new URL(
    await createS3PhotoStorage(readObjectStorageSettings(complete), {
      urlSeconds: 1,
    }).presignedUrl(KEY),
  );
  assert.equal(short.searchParams.get("X-Amz-Expires"), "1");
});

/** A PNG whose header claims a size its data does not have. */
function pngHeader(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    // Far fewer pixels than the header claims, which is what a hostile file has.
    chunk("IDAT", zlib.deflateSync(Buffer.alloc(16))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("a side longer than 16,384 px is refused from the header, before anything is decoded", async () => {
  const cleaner = newCleaner();
  const row = (width, height) =>
    sharp(Buffer.alloc(width * height * 3), {
      raw: { width, height, channels: 3 },
    })
      .png()
      .toBuffer();
  const refused = (error) =>
    error.name === "UnsupportedImage" && error.reason === "size";
  // Few pixels in all, so only the longest side can be what refuses them.
  assert.deepEqual(
    [await cleaner.clean(await row(16384, 1))].map((r) => [
      r.width,
      r.height,
    ])[0],
    [1600, 1],
  );
  assert.deepEqual(
    [await cleaner.clean(await row(1, 16384))].map((r) => [
      r.width,
      r.height,
    ])[0],
    [1, 1600],
  );
  await assert.rejects(cleaner.clean(await row(16385, 1)), refused);
  await assert.rejects(cleaner.clean(await row(1, 16385)), refused);
  // Refused from the header, with no time spent: 50 million pixels in one row
  // once took 1.3 GB of memory to decode.
  for (const [width, height] of [
    [50_000_000, 1],
    [1, 50_000_000],
    [100_000_000, 1],
    [1, 100_000_000],
  ]) {
    const started = Date.now();
    await assert.rejects(cleaner.clean(pngHeader(width, height)), refused);
    assert.ok(Date.now() - started < 1000, `${width}x${height}`);
  }
});

test(
  "a concurrency gate lets only so many tasks run at once, in order, and a failure frees its place",
  { timeout: 10_000 },
  async () => {
    const { createConcurrencyGate } = require(
      path.join(scratch, "common/concurrency-gate.js"),
    );
    for (const bad of [0, -1, 1.5, NaN, Infinity])
      assert.throws(
        () => createConcurrencyGate(bad),
        /Invalid concurrency limit/,
      );

    const gate = createConcurrencyGate(2);
    let running = 0;
    let peak = 0;
    const started = [];
    const task = (id, { fail = false } = {}) =>
      gate.run(async () => {
        started.push(id);
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        running--;
        if (fail) throw new Error(`task ${id} failed`);
        return id;
      });
    const results = await Promise.allSettled(
      [0, 1, 2, 3, 4, 5].map((id) => task(id, { fail: id === 1 || id === 4 })),
    );
    assert.equal(peak, 2);
    assert.deepEqual(started, [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(
      results.map((r) =>
        r.status === "fulfilled" ? r.value : r.reason.message,
      ),
      [0, "task 1 failed", 2, 3, "task 4 failed", 5],
    );
    // Nothing is left held: one more runs straight away.
    assert.equal(await gate.run(async () => "free"), "free");
  },
);

test("every decode goes through the gate, and a file refused by its first bytes never waits for it", async () => {
  const calls = [];
  const gate = {
    run(task) {
      calls.push("run");
      return task();
    },
  };
  const cleaner = load(
    "infraestructura/sharp-image-cleaner.js",
  ).createSharpImageCleaner(gate);
  const jpeg = await picture(40, 30).jpeg().toBuffer();
  await Promise.all([
    cleaner.clean(jpeg),
    cleaner.clean(jpeg),
    cleaner.clean(jpeg),
  ]);
  assert.equal(calls.length, 3);
  await assert.rejects(cleaner.clean(Buffer.from("not an image")), {
    reason: "type",
  });
  await assert.rejects(cleaner.clean(Buffer.alloc(10 * MIB + 1)), {
    reason: "size",
  });
  assert.equal(calls.length, 3);
  // The shared gate, with the real work, still gives every caller its answer.
  const shared = newCleaner();
  const many = await Promise.all(
    Array.from({ length: 8 }, () => shared.clean(jpeg)),
  );
  assert.deepEqual(
    many.map((r) => [r.width, r.height]),
    Array(8).fill([40, 30]),
  );
});

test(
  "a storage that stops answering ends in a PhotoStorageError within the time given",
  { timeout: 30_000 },
  async (t) => {
    const { PhotoStorageError } = load("aplicacion/photo-ports.js");
    const { createS3PhotoStorage, STORAGE_CALL_MS } = load(
      "infraestructura/s3-photo-storage.js",
    );
    const { readObjectStorageSettings } = load(
      "infraestructura/object-storage-settings.js",
    );
    // What nobody sets still ends: well under a minute.
    assert.ok(STORAGE_CALL_MS > 0 && STORAGE_CALL_MS <= 60_000);
    const behaviors = {
      "never answers": (socket) => socket.on("data", () => {}),
      "answers the head and then nothing": (socket) =>
        socket.once("data", () =>
          socket.write("HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\n\r\n"),
        ),
      "drips a byte at a time": (socket) =>
        socket.once("data", () => {
          socket.write("HTTP/1.1 500 Error\r\nContent-Length: 100000\r\n\r\n");
          const timer = setInterval(() => socket.write("x"), 50);
          socket.on("close", () => clearInterval(timer));
        }),
    };
    for (const [mode, behave] of Object.entries(behaviors)) {
      const sockets = new Set();
      const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on("error", () => {});
        socket.on("close", () => sockets.delete(socket));
        behave(socket);
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      t.after(() => {
        for (const socket of sockets) socket.destroy();
        server.close();
      });
      const storage = createS3PhotoStorage(
        readObjectStorageSettings({
          ...complete,
          S3_ENDPOINT: `http://127.0.0.1:${server.address().port}`,
        }),
        { timeoutMs: 400 },
      );
      for (const [name, call] of [
        ["put", () => storage.put(KEY, Buffer.alloc(100, 1))],
        ["remove", () => storage.remove(KEY)],
      ]) {
        const started = Date.now();
        await assert.rejects(
          call(),
          (error) =>
            error instanceof PhotoStorageError &&
            error.message === "Photo storage failed",
          `${mode}: ${name}`,
        );
        assert.ok(
          Date.now() - started < 3000,
          `${mode}: ${name} took ${Date.now() - started} ms`,
        );
      }
    }
  },
);

test(
  "a storage that cannot be reached fails long before a call's whole time, after a second try",
  // A listener that never accepts, with its queue full: Linux leaves any
  // further connection attempt unanswered.
  { timeout: 60_000, skip: process.platform !== "linux" },
  async (t) => {
    const { PhotoStorageError } = load("aplicacion/photo-ports.js");
    const { createS3PhotoStorage } = load(
      "infraestructura/s3-photo-storage.js",
    );
    const { readObjectStorageSettings } = load(
      "infraestructura/object-storage-settings.js",
    );
    const deaf = spawn(process.execPath, [
      "-e",
      `const server = require("node:net").createServer();
       server.listen({ port: 0, host: "127.0.0.1", backlog: 1 }, () => {
         require("node:fs").writeSync(1, String(server.address().port));
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
       });`,
    ]);
    t.after(() => deaf.kill("SIGKILL"));
    const port = Number(
      await new Promise((resolve, reject) => {
        deaf.once("error", reject);
        deaf.stdout.once("data", resolve);
      }),
    );
    // Fill the queue, or the next attempt would still be answered.
    const held = Array.from({ length: 4 }, () =>
      net.connect(port, "127.0.0.1").on("error", () => {}),
    );
    t.after(() => held.forEach((socket) => socket.destroy()));
    await new Promise((resolve) => setTimeout(resolve, 500));

    const storage = createS3PhotoStorage(
      readObjectStorageSettings({
        ...complete,
        S3_ENDPOINT: `http://127.0.0.1:${port}`,
      }),
    );
    const started = Date.now();
    await assert.rejects(
      storage.put(KEY, Buffer.alloc(5)),
      (error) =>
        error instanceof PhotoStorageError && error.reason === "TimeoutError",
    );
    // Two attempts of five seconds each.
    const took = Date.now() - started;
    assert.ok(took > 8_000 && took < 15_000, `took ${took} ms`);
  },
);

test("the address that shows a photo is HTTPS unless it stays on this machine, also when it is the internal one", () => {
  const { readObjectStorageSettings } = load(
    "infraestructura/object-storage-settings.js",
  );
  for (const endpoint of [
    "http://s3.example.test:9000",
    "http://10.0.0.5:9000",
    "http://localhost.evil.test:9000",
    "http://minio:9000",
  ])
    assert.throws(
      () => readObjectStorageSettings({ ...complete, S3_ENDPOINT: endpoint }),
      { message: "missing S3_PUBLIC_ENDPOINT" },
      endpoint,
    );
  for (const endpoint of [
    "http://127.0.0.1:9000",
    "http://localhost:9000",
    "http://[::1]:9000",
    "https://s3.example.test",
  ])
    assert.equal(
      readObjectStorageSettings({ ...complete, S3_ENDPOINT: endpoint })
        .publicEndpoint,
      new URL(endpoint).origin,
      endpoint,
    );
  // The usual deployment: plain HTTP inside, HTTPS outside.
  assert.equal(
    readObjectStorageSettings({
      ...complete,
      S3_ENDPOINT: "http://minio:9000",
      S3_PUBLIC_ENDPOINT: "https://photos.example.test",
    }).publicEndpoint,
    "https://photos.example.test",
  );
});

test("values with whitespace or control characters, a port 0 and names S3 reserves are refused", () => {
  const { readObjectStorageSettings } = load(
    "infraestructura/object-storage-settings.js",
  );
  const invalid = {
    S3_ENDPOINT: [
      "http://127.0.0.1:9\n000",
      "http://127.0.0.1:9\t000",
      "http://127.0.0.1 :9000",
      "http://127.0.0.1:0",
    ],
    S3_PUBLIC_ENDPOINT: [
      "https://photos.example.test\n",
      "https://photos .example.test",
    ],
    S3_BUCKET: ["192.168.1.1", "xn--photos", "sthree-photos", "photos-s3alias"],
    S3_ACCESS_KEY_ID: [
      "access id",
      "access\nid",
      "access\tid",
      "access\u0000id",
      // A space that is not ASCII, as a copied value may bring.
      "access id",
    ],
    S3_SECRET_ACCESS_KEY: [
      "secret value",
      "secret\nvalue",
      "secret\u0007value",
      "secret\u007fvalue",
      "secret value",
    ],
  };
  for (const [name, values] of Object.entries(invalid))
    for (const value of values)
      assert.throws(
        () => readObjectStorageSettings({ ...complete, [name]: value }),
        (error) => error.message === `invalid ${name}`,
        `${name}=${JSON.stringify(value)}`,
      );
});

/**
 * The cleaner as written, with a decoder of the test's own in place of sharp:
 * a fresh module each time, so each has its own shared gate.
 */
function cleanerWith({ toBuffer }) {
  const calls = [];
  const sharpLike = () => {
    const image = {
      metadata: async () => ({ width: 10, height: 10 }),
      rotate: () => image,
      resize: () => image,
      webp: () => image,
      timeout: (options) => {
        calls.push(["timeout", { ...options }]);
        return image;
      },
      toBuffer: () => {
        calls.push(["toBuffer"]);
        return toBuffer();
      },
    };
    return image;
  };
  sharpLike.cache = () => {};
  const exported = loadSource(
    "modules/inventario/infraestructura/sharp-image-cleaner.ts",
    {
      sharp: sharpLike,
      "../../../common/concurrency-gate": loadSource(
        "common/concurrency-gate.ts",
      ),
      "../dominio/photo": loadSource("modules/inventario/dominio/photo.ts"),
      "../aplicacion/photo-ports": loadSource(
        "modules/inventario/aplicacion/photo-ports.ts",
      ),
    },
  );
  return { ...exported, calls };
}

/** Enough for the first bytes to announce a JPEG. */
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const decoded = () => ({
  data: Buffer.from("w"),
  info: { width: 1, height: 1 },
});
const turn = () => new Promise((resolve) => setImmediate(resolve));

test(
  "the default cleaner decodes two images at most at once, and separate cleaners share that bound",
  { timeout: 10_000 },
  async () => {
    const decoding = [];
    let running = 0;
    let peak = 0;
    const { createSharpImageCleaner } = cleanerWith({
      toBuffer: () =>
        new Promise((resolve) => {
          peak = Math.max(peak, ++running);
          decoding.push(() => {
            running -= 1;
            resolve(decoded());
          });
        }),
    });
    const first = createSharpImageCleaner();
    const second = createSharpImageCleaner();
    const all = [first, second, first, second, second].map((cleaner) =>
      cleaner.clean(JPEG_START),
    );
    await turn();
    assert.equal(running, 2);
    for (let finished = 0; finished < all.length; finished++) {
      decoding.shift()();
      await turn();
      assert.ok(running <= 2, `${running} decodes at once`);
    }
    assert.equal(peak, 2);
    assert.equal((await Promise.all(all)).length, 5);
  },
);

test("a decode that the server cannot finish is not reported as a broken file, and its cause is kept", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-fault-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "photo.webp");
  fs.writeFileSync(file, await picture(600, 400).webp().toBuffer());
  const cleaner = path.join(
    scratch,
    "modules/inventario/infraestructura/sharp-image-cleaner.js",
  );
  // The decoder writes a working file for a WebP, in a directory that is not
  // there, so a good file fails for a reason of the machine's.
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `const cleaner = require(${JSON.stringify(cleaner)}).createSharpImageCleaner();
       cleaner.clean(require("node:fs").readFileSync(${JSON.stringify(file)})).then(
         () => console.log(JSON.stringify({ name: "cleaned" })),
         (error) => console.log(JSON.stringify({
           name: error.name, message: error.message, reason: error.reason,
           cause: error.cause && error.cause.message,
         })),
       );`,
    ],
    {
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        TMPDIR: path.join(directory, "no-such-directory"),
        VIPS_DISC_THRESHOLD: "1k",
      },
    },
  );
  assert.equal(child.status, 0, child.stderr);
  const failure = JSON.parse(child.stdout);
  assert.equal(failure.name, "ImageProcessingFailed", child.stdout);
  assert.equal(failure.message, "Image processing failed");
  assert.equal(failure.reason, undefined);
  assert.match(failure.cause, /unable to write/);
});

test("a broken file is still unreadable, and what the decoder said is kept for the log", async () => {
  const jpeg = await picture(400, 300).jpeg().toBuffer();
  await assert.rejects(
    newCleaner().clean(jpeg.subarray(0, jpeg.length >> 1)),
    (error) =>
      error.name === "UnsupportedImage" &&
      error.reason === "unreadable" &&
      error.message === "Unsupported image" &&
      /premature end/i.test(error.cause.message),
  );
});

test("out of memory, a full disk and anything that is not the decoder's word on the file are the server's fault", async () => {
  const classified = async (thrown) => {
    const { createSharpImageCleaner } = cleanerWith({
      toBuffer: () => Promise.reject(thrown),
    });
    return createSharpImageCleaner()
      .clean(JPEG_START)
      .then(
        () => assert.fail("it was cleaned"),
        (error) => {
          assert.equal(error.cause, thrown, String(thrown));
          return error.name;
        },
      );
  };
  for (const thrown of [
    new Error("vips_tracked: out of memory -- size == 140MB"),
    new Error("VipsJpeg: Insufficient memory (case 4)"),
    new Error(
      'VipsImage: unable to write to "/tmp/v.v"\nsystem error: No space left on device',
    ),
    new Error("std::bad_alloc"),
    new Error("unable to create thread: Resource temporarily unavailable"),
    new TypeError("not a function"),
    new RangeError("Array buffer allocation failed"),
    Object.assign(new Error("spawn failed"), { code: "ENOMEM" }),
    "a string",
  ])
    assert.equal(
      await classified(thrown),
      "ImageProcessingFailed",
      String(thrown),
    );
  for (const message of [
    "VipsJpeg: premature end of JPEG image",
    "vipspng: libpng read error",
    "Input buffer has corrupt header: webp: unable to parse image",
    "Input buffer contains unsupported image format",
  ])
    assert.equal(
      await classified(new Error(message)),
      "UnsupportedImage",
      message,
    );
});

test("a decode is given a time limit, and passing it is the server's fault", async () => {
  const { createSharpImageCleaner, DECODE_SECONDS, calls } = cleanerWith({
    toBuffer: () =>
      Promise.reject(
        new Error('timeout: 40% complete\nVipsImage: killed for image "t"'),
      ),
  });
  assert.ok(DECODE_SECONDS >= 5 && DECODE_SECONDS <= 60);
  await assert.rejects(createSharpImageCleaner().clean(JPEG_START), {
    name: "ImageProcessingFailed",
  });
  assert.deepEqual(calls, [
    ["timeout", { seconds: DECODE_SECONDS }],
    ["toBuffer"],
  ]);
});

test("a name with several addresses that all refuse is recorded with its network code", async (t) => {
  const closed = await fakeStorage(() => {});
  const { port } = new URL(closed.url);
  await closed.close();
  const dns = require("node:dns");
  const lookup = dns.lookup;
  t.after(() => {
    dns.lookup = lookup;
  });
  let asked = 0;
  // Two addresses of this machine, with nothing listening on either.
  dns.lookup = (host, options, callback) => {
    if (host !== "several.test") return lookup(host, options, callback);
    asked += 1;
    const addresses = ["127.0.0.1", "127.0.0.2"].map((address) => ({
      address,
      family: 4,
    }));
    process.nextTick(() =>
      options.all
        ? callback(null, addresses)
        : callback(null, addresses[0].address, 4),
    );
  };
  await assert.rejects(
    storageFor(`http://several.test:${port}`, {
      S3_PUBLIC_ENDPOINT: "https://photos.example.test",
    }).remove(KEY),
    (error) =>
      error.name === "PhotoStorageError" && error.reason === "ECONNREFUSED",
  );
  assert.ok(asked > 0, "the name was resolved by the test");
});

test("an admission takes only so many at once, turns the rest away and gives a place back once", () => {
  const { createAdmission } = require(
    path.join(scratch, "common/concurrency-gate.js"),
  );
  for (const bad of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => createAdmission(bad), /Invalid admission limit/);
  const admission = createAdmission(2);
  const first = admission.enter();
  const second = admission.enter();
  assert.equal(typeof first, "function");
  assert.equal(typeof second, "function");
  assert.equal(admission.enter(), null);
  first();
  // Leaving twice frees one place, not two.
  first();
  const third = admission.enter();
  assert.equal(typeof third, "function");
  assert.equal(admission.enter(), null);
  second();
  third();
});
