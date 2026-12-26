// Everything needed to try the phone app: a throwaway database with one account
// in two organizations, and the API listening on the local network.
// `corepack pnpm mobile:demo`; Ctrl+C stops it and discards the data.
const { spawn, spawnSync } = require("node:child_process");
const { randomBytes, randomInt } = require("node:crypto");
const net = require("node:net");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { URL } = require("node:url");
const { PostgreSqlContainer } = require("@testcontainers/postgresql");

const api = path.resolve(__dirname, "../apps/api");
const dist = path.join(api, "dist");
const PORT = 3000;
const EMAIL = "demo@example.test";
const ORGANIZATIONS = ["Primera Compañía (demo)", "Segunda Compañía (demo)"];

// Only what a child needs: settings left in this shell must not reach the demo.
const environment = (settings) => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  ...settings,
});

async function prepare(databaseUrl, apiPassword, password) {
  const migration = spawnSync(
    process.execPath,
    [path.join(api, "node_modules/prisma/build/index.js"), "migrate", "deploy"],
    {
      cwd: api,
      env: environment({ DATABASE_URL: databaseUrl }),
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  if (migration.status !== 0) throw new Error("The migrations failed");

  const load = (module) => require(path.join(dist, module));
  require(require.resolve("reflect-metadata", { paths: [api] }));
  const db = load("common/database").createDatabaseClient(databaseUrl);
  try {
    // Made here, from hexadecimal digits, so there is nothing to escape.
    await db.$executeRawUnsafe(
      `CREATE ROLE fireguard_api LOGIN PASSWORD '${apiPassword}' IN ROLE fireguard_app`,
    );
    const { bootstrapAdministrator } = load("modules/organizaciones");
    for (const name of ORGANIZATIONS) {
      const { id } = await db.organization.create({ data: { name } });
      await bootstrapAdministrator(db, {
        organizationId: id,
        email: EMAIL,
        password,
      });
    }
  } finally {
    await db.$disconnect();
  }
}

// Asked before anything is started: whoever holds the port would otherwise
// answer for the API that could not take it.
const portIsFree = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", () =>
      reject(new Error(`Port ${PORT} is already in use`)),
    );
    probe.listen(PORT, "0.0.0.0", () => probe.close(resolve));
  });

async function answers(server, interrupted) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (interrupted()) return false;
    if (server.exitCode !== null) break;
    const health = await globalThis
      .fetch(`http://127.0.0.1:${PORT}/api/v1/salud`)
      .catch(() => null);
    if (health?.ok) return true;
    await sleep(200);
  }
  throw new Error("The API did not start");
}

async function main() {
  await portIsFree();
  process.stdout.write("Starting the database…\n");
  // Docker publishes the port to the network, past the computer's firewall, so
  // the library's default password would let anyone on it in.
  const container = await new PostgreSqlContainer("postgres:17.11")
    .withPassword(randomBytes(24).toString("hex"))
    .start();
  let server;
  let stopping;
  const stop = () =>
    (stopping ??= (async () => {
      // A process ended by a signal has no exit code.
      if (server && server.exitCode === null && server.signalCode === null) {
        const closed = new Promise((resolve) => server.once("exit", resolve));
        server.kill("SIGTERM");
        await closed;
      }
      await container.stop();
    })());
  process.on("SIGINT", stop).on("SIGTERM", stop);

  try {
    const databaseUrl = container.getConnectionUri();
    const apiPassword = randomBytes(24).toString("hex");
    const password = `demo-${randomInt(100_000, 1_000_000)}-clave`;
    await prepare(databaseUrl, apiPassword, password);
    // Interrupted meanwhile: there is no database left for an API.
    if (stopping) return;

    const appUrl = new URL(databaseUrl);
    appUrl.username = "fireguard_api";
    appUrl.password = apiPassword;
    server = spawn(process.execPath, [path.join(dist, "main.js")], {
      cwd: api,
      env: environment({
        APP_DATABASE_URL: appUrl.href,
        // The web is not served here; signing in only needs the setting.
        APP_PUBLIC_URL: "https://localhost",
        HOST: "0.0.0.0",
        PORT: String(PORT),
      }),
      stdio: "inherit",
    });
    // An API that ends by itself is a failure.
    server.once("exit", () => {
      if (!stopping) process.exitCode = 1;
      void stop();
    });
    if (!(await answers(server, () => stopping !== undefined))) return;
    process.stdout.write(
      [
        "",
        `API ready on port ${PORT}, open to your local network.`,
        `  Email:    ${EMAIL}`,
        `  Password: ${password}`,
        "In another terminal: corepack pnpm --filter @fireguard/mobile start",
        "Ctrl+C stops everything and discards the data.",
        "",
      ].join("\n"),
    );
  } catch (error) {
    await stop();
    throw error;
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
