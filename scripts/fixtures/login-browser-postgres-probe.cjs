if (
  process.env.FIREGUARD_TEST_ISOLATED !== "1" ||
  !process.env.FIREGUARD_TEST_DATABASE_URL
)
  throw new Error("An explicitly isolated test database is required");
require("../../apps/api/node_modules/reflect-metadata");
const assert = require("node:assert/strict");
const console = require("node:console");
const { spawn, spawnSync } = require("node:child_process");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { chromium } = require("playwright");
const { Module } = require("../../apps/api/node_modules/@nestjs/common");
const { NestFactory } = require("../../apps/api/node_modules/@nestjs/core");
const {
  ThrottlerModule,
} = require("../../apps/api/node_modules/@nestjs/throttler");
const root = process.env.RUNTIME_DIR;
const { LoginController } = require(
  path.join(root, "modules/identidad/http/login-controller.js"),
);
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { authenticateSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);
const db = createDatabaseClient(process.env.FIREGUARD_TEST_DATABASE_URL);
const email = `${randomUUID()}@example.test`;
const identityHash = createHash("sha256").update(email).digest("hex");
const scratch = fs.mkdtempSync(
  path.join(os.tmpdir(), "fireguard-browser-login-"),
);
let app, server;
(async () => {
  const key = path.join(scratch, "key.pem"),
    cert = path.join(scratch, "cert.pem");
  const openssl = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { encoding: "utf8" },
  );
  assert.equal(openssl.status, 0, openssl.stderr);
  const account = await db.account.create({
    data: {
      emailCanonical: email,
      passwordHash: await hashPassword("correct-password"),
    },
  });
  class TestModule {}
  Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }])],
    controllers: [LoginController],
    providers: [{ provide: "LOGIN_DATABASE", useValue: db }],
  })(TestModule);
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, "127.0.0.1");
  server = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    async (req, res) => {
      if (req.url === "/api/v1/login") {
        const proxy = http.request(
          {
            host: "127.0.0.1",
            port: app.getHttpServer().address().port,
            path: req.url,
            method: req.method,
            headers: req.headers,
          },
          (upstream) => {
            res.writeHead(upstream.statusCode, upstream.headers);
            upstream.pipe(res);
          },
        );
        proxy.on("error", () => {
          res.statusCode = 502;
          res.end();
        });
        req.pipe(proxy);
        return;
      }
      if (req.url === "/check") {
        try {
          const token = (req.headers.cookie || "")
            .split("; ")
            .find((value) => value.startsWith("session="))
            ?.slice(8);
          const id = token
            ? await authenticateSession(db, decodeURIComponent(token))
            : null;
          res.statusCode = id === account.id ? 200 : 401;
          res.end(id === account.id ? "authenticated" : "unauthorized");
        } catch {
          res.statusCode = 500;
          res.end("error");
        }
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(
        `<!doctype html><html><body><script>(async()=>{try{const r=await fetch('/api/v1/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:${JSON.stringify(email)},password:'correct-password'})});const c=await fetch('/check');document.body.dataset.result=r.status+':'+c.status+':'+await c.text()}catch(e){document.body.dataset.result='error:'+e}})()</script></body></html>`,
      );
    },
  );
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `https://127.0.0.1:${server.address().port}`;
  process.env.APP_PUBLIC_URL = `${origin}/`;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(
      chromium.executablePath(),
      [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--no-proxy-server",
        `--user-data-dir=${path.join(scratch, "profile")}`,
        "--ignore-certificate-errors",
        "--virtual-time-budget=5000",
        "--dump-dom",
        origin,
      ],
      { timeout: 20000 },
    );
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status, signal) =>
      resolve({ status, signal, stdout, stderr }),
    );
  });
  assert.equal(
    result.status,
    0,
    `Chromium failed: ${result.signal} ${result.stderr.slice(-2000)}`,
  );
  assert.match(result.stdout, /data-result="200:200:authenticated"/);
  assert.equal(await db.session.count({ where: { accountId: account.id } }), 1);
  console.log("Chromium authenticated a persisted session over local HTTPS.");
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (server) await new Promise((resolve) => server.close(resolve));
      if (app) await app.close();
      await db.loginAttempt.deleteMany({ where: { identityHash } });
      await db.account.deleteMany({ where: { emailCanonical: email } });
    } finally {
      await db.$disconnect();
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
