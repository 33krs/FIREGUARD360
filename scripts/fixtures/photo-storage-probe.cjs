// The photo storage against a real S3 server: what a fake one cannot prove,
// which is that the server itself accepts the signatures, expires them and
// refuses the rest.
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const console = require("node:console");
const { createRequire } = require("node:module");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { URL } = require("node:url");

const runtime = process.env.RUNTIME_DIR;
const sharp = createRequire(path.join(runtime, "package.json"))("sharp");
const modules = (file) =>
  require(path.join(runtime, "modules/inventario", file));
const { readObjectStorageSettings } = modules(
  "infraestructura/object-storage-settings.js",
);
const { createS3PhotoStorage } = modules("infraestructura/s3-photo-storage.js");
const { createSharpImageCleaner } = modules(
  "infraestructura/sharp-image-cleaner.js",
);
const { PhotoStorageError } = modules("aplicacion/photo-ports.js");

const settings = readObjectStorageSettings(process.env);
const get = (url) =>
  globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(10_000) });
const KEY = "organizations/org-probe/assets/asset-probe/photo-probe.webp";

async function main() {
  // A photo as a phone makes it: big, on its side, with the owner and the place.
  const original = await sharp({
    create: { width: 3000, height: 2000, channels: 3, background: "#369" },
  })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .withExif({
      IFD0: { Copyright: "SECRET-OWNER" },
      IFD3: { GPSMapDatum: "SECRET-DATUM", GPSLatitudeRef: "S" },
    })
    .toBuffer();
  assert.ok(original.includes("SECRET-OWNER"));
  const clean = await createSharpImageCleaner().clean(original);
  assert.deepEqual([clean.width, clean.height], [1067, 1600]);

  const storage = createS3PhotoStorage(settings);
  await storage.put(KEY, clean.data);

  // It is shown through the address the service signs, and nothing else.
  const url = await storage.presignedUrl(KEY);
  const shown = await get(url);
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get("content-type"), "image/webp");
  const stored = Buffer.from(await shown.arrayBuffer());
  assert.deepEqual(stored, clean.data);
  // What is stored is the clean photo: nothing of the original reached it.
  assert.ok(
    !stored.includes("SECRET-OWNER") && !stored.includes("SECRET-DATUM"),
  );
  const meta = await sharp(stored).metadata();
  assert.deepEqual(
    [meta.format, meta.width, meta.height, !!meta.exif],
    ["webp", 1067, 1600, false],
  );

  // The server refuses an address that was changed in any way, or never signed.
  const signed = new URL(url);
  const altered = new URL(url);
  altered.searchParams.set(
    "X-Amz-Signature",
    "0".repeat(signed.searchParams.get("X-Amz-Signature").length),
  );
  const otherKey = new URL(url);
  otherKey.pathname = otherKey.pathname.replace("photo-probe", "photo-other");
  const unsigned = new URL(url);
  for (const name of [...unsigned.searchParams.keys()])
    unsigned.searchParams.delete(name);
  for (const [label, address] of [
    ["a signature that was changed", altered],
    ["another photo with the same signature", otherKey],
    ["no signature", unsigned],
  ]) {
    const refused = await get(address);
    assert.equal(refused.status, 403, label);
    await refused.arrayBuffer();
  }

  // The signature covers the host: the one the browser will use is the one
  // signed, which is why the public endpoint is its own setting.
  const port = new URL(settings.endpoint).port;
  const publicHost = `http://localhost:${port}`;
  const forPublic = createS3PhotoStorage(
    readObjectStorageSettings({
      ...process.env,
      S3_PUBLIC_ENDPOINT: publicHost,
    }),
  );
  const publicUrl = new URL(await forPublic.presignedUrl(KEY));
  assert.equal(publicUrl.origin, publicHost);
  const sentElsewhere = new URL(publicUrl);
  sentElsewhere.host = new URL(settings.endpoint).host;
  const mismatch = await get(sentElsewhere);
  assert.equal(mismatch.status, 403, "an address signed for another host");
  await mismatch.arrayBuffer();

  // It stops working when its time is up.
  const brief = createS3PhotoStorage(settings, { urlSeconds: 1 });
  const briefUrl = await brief.presignedUrl(KEY);
  const early = await get(briefUrl);
  assert.equal(early.status, 200);
  await early.arrayBuffer();
  await sleep(2500);
  const late = await get(briefUrl);
  assert.equal(late.status, 403, "an address past its time");
  await late.arrayBuffer();

  // Removing it, and removing it again, which is not a failure.
  await storage.remove(KEY);
  const gone = await get(await storage.presignedUrl(KEY));
  assert.equal(gone.status, 404);
  await gone.arrayBuffer();
  await storage.remove(KEY);

  // Failures say what failed, by code, and never carry a secret.
  const failure = async (otherSettings, action) => {
    const error = await action(createS3PhotoStorage(otherSettings)).then(
      () => assert.fail("it did not fail"),
      (caught) => caught,
    );
    assert.ok(error instanceof PhotoStorageError, String(error));
    assert.equal(error.message, "Photo storage failed");
    assert.ok(!JSON.stringify(error).includes(settings.secretAccessKey));
    return error.reason;
  };
  assert.equal(
    await failure({ ...settings, bucket: "no-such-bucket" }, (s) =>
      s.put(KEY, clean.data),
    ),
    "NoSuchBucket",
  );
  assert.match(
    await failure(
      { ...settings, secretAccessKey: "wrong-secret-0123456789" },
      (s) => s.put(KEY, clean.data),
    ),
    /^(SignatureDoesNotMatch|AccessDenied|InvalidAccessKeyId)$/,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
