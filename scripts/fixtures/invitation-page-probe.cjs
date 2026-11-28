if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));

const ORIGIN = "https://app.example.test";
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
const FILES = [
  ["invitacion", "text/html"],
  ["invitacion.js", "text/javascript"],
  ["invitacion.css", "text/css"],
];

async function withApp(publicUrl, use) {
  if (publicUrl) process.env.APP_PUBLIC_URL = publicUrl;
  else delete process.env.APP_PUBLIC_URL;
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  delete process.env.INVITATION_OUTBOX_ENCRYPTION_KEY;
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  try {
    await use(`http://127.0.0.1:${app.getHttpServer().address().port}`);
  } finally {
    await app.close();
  }
}

(async () => {
  // Without login there is no page.
  await withApp(undefined, async (base) => {
    for (const [file] of FILES) {
      assert.equal((await globalThis.fetch(`${base}/${file}`)).status, 404);
    }
  });

  // With login, and without the outbox key, anyone can load it.
  await withApp(`${ORIGIN}/`, async (base) => {
    for (const [file, type] of FILES) {
      const response = await globalThis.fetch(`${base}/${file}`);
      assert.equal(response.status, 200, file);
      const headers = Object.fromEntries(response.headers);
      assert.equal(headers["content-type"], `${type}; charset=utf-8`);
      assert.equal(headers["content-security-policy"], CSP);
      assert.equal(headers["referrer-policy"], "no-referrer");
      assert.equal(headers["cache-control"], "no-store");
      assert.equal(headers["x-content-type-options"], "nosniff");
      assert.equal(headers["set-cookie"], undefined);
    }
    const page = await (await globalThis.fetch(`${base}/invitacion`)).text();
    assert.match(page, /<html lang="es">/);
    // Relative addresses also work under a path prefix; nothing is external.
    assert.match(page, /<script src="invitacion\.js"><\/script>/);
    assert.match(page, /href="invitacion\.css"/);
    assert.doesNotMatch(page, /https?:|src="\/|href="\//);
    // The policy forbids inline script and style.
    assert.doesNotMatch(page, /<style|\sstyle=|\son[a-z]+=/i);
    assert.equal(page.match(/<script/g).length, 1);
  });
  console.log("PASS page availability and headers");
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
