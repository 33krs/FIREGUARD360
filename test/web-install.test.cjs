// What a phone needs to install the web. Using it offline is not part of it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const web = path.join(__dirname, "../apps/web");
const page = fs.readFileSync(path.join(web, "index.html"), "utf8");
const served = (url) => path.join(web, "public", url);

/** The address the page links with this `rel`. */
function linked(rel) {
  const tag = page.match(new RegExp(`<link[^>]*rel="${rel}"[^>]*>`))?.[0];
  assert.ok(tag, `the page links no ${rel}`);
  return tag.match(/href="([^"]+)"/)[1];
}

/** A PNG's width and height, as `WxH`: the first fields of its header. */
function size(url) {
  const bytes = fs.readFileSync(served(url));
  assert.equal(bytes.toString("latin1", 1, 4), "PNG", url);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

test("the page links a manifest that opens the web as an app", () => {
  const manifest = JSON.parse(
    fs.readFileSync(served(linked("manifest")), "utf8"),
  );

  assert.equal(manifest.name, "FireGuard360");
  assert.equal(manifest.short_name, "FireGuard360");
  assert.equal(manifest.lang, "es");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.ok(page.includes(`content="${manifest.theme_color}"`));
});

test("each icon is there, of the size it says", () => {
  const { icons } = JSON.parse(
    fs.readFileSync(served(linked("manifest")), "utf8"),
  );
  const plain = icons.filter(({ purpose }) => purpose === undefined);

  // Chrome asks for these two; Android crops the maskable one to its shape.
  assert.deepEqual(plain.map(({ sizes }) => sizes).sort(), [
    "192x192",
    "512x512",
  ]);
  assert.ok(icons.some(({ purpose }) => purpose === "maskable"));
  for (const icon of icons) assert.equal(size(icon.src), icon.sizes, icon.src);
  // iOS takes its icon from the page.
  assert.equal(size(linked("apple-touch-icon")), "180x180");
});
