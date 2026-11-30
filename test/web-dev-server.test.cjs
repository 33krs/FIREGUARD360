const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { fetch } = globalThis;
const root = path.join(__dirname, "..");
const web = path.join(root, "apps/web");

test("web: the development server serves nothing else of the repository", async (t) => {
  const { createServer } = await import(
    pathToFileURL(path.join(web, "node_modules/vite/dist/node/index.js")).href
  );
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-vite-"));
  const vite = await createServer({
    root: web,
    configFile: path.join(web, "vite.config.ts"),
    cacheDir,
    logLevel: "silent",
    // Only its request handlers, over plain HTTP on a free port.
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  const listener = http.createServer(vite.middlewares);
  t.after(async () => {
    listener.closeAllConnections();
    listener.close();
    await vite.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${listener.address().port}`;
  const status = async (url) => (await fetch(`${origin}${url}`)).status;
  const outside = (file) =>
    `/@fs${pathToFileURL(path.join(root, file)).pathname}`;

  assert.equal(await status("/src/main.tsx"), 200);
  // The one package of the repository the web imports.
  assert.equal(await status(outside("packages/shared/src/index.ts")), 200);
  for (const file of [
    "README.md",
    "package.json",
    "apps/api/package.json",
    "packages/shared/package.json",
  ]) {
    assert.equal(await status(outside(file)), 403, file);
    assert.equal(await status(`${outside(file)}?raw`), 403, `${file}?raw`);
  }
});
