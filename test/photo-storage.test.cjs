const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { URL } = require("node:url");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");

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

test("a file that is empty, cut short or broken is not an image", async () => {
  const cleaner = newCleaner();
  const jpeg = await picture(400, 300).jpeg().toBuffer();
  const png = await picture(400, 300).png().toBuffer();
  const broken = {
    "an empty file": Buffer.alloc(0),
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
