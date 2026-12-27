// Everything needed to try the phone app: a throwaway database with one account
// in two organizations, a few assets with their labels to scan, someone to hand
// them over to, a checklist to inspect with, and the API on the local network.
// `corepack pnpm mobile:demo`; Ctrl+C stops it and discards the data.
const { spawn, spawnSync } = require("node:child_process");
const { randomBytes, randomInt } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { URL } = require("node:url");
const { PostgreSqlContainer } = require("@testcontainers/postgresql");

const api = path.resolve(__dirname, "../apps/api");
const dist = path.join(api, "dist");
const PORT = 3000;
// What the API is told its public address is; the web is not served here.
const ORIGIN = "https://localhost";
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

/**
 * Something to scan, made as the web would make it: a cart, what it carries and
 * an asset on a shelf, in the first organization. Writes their labels to `file`.
 */
async function addAssets(password, file) {
  const base = `http://127.0.0.1:${PORT}/api/v1`;
  let cookie;
  async function call(address, body, method = body ? "POST" : "GET") {
    const response = await globalThis.fetch(base + address, {
      method,
      headers: {
        ...(body && { "content-type": "application/json", origin: ORIGIN }),
        ...(cookie && { cookie }),
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(`The demo data failed: ${address} ${response.status}`);
    return response;
  }
  const json = async (address, body, method) =>
    (await call(address, body, method)).json();

  const signedIn = await call("/login", { email: EMAIL, password });
  cookie = signedIn.headers.getSetCookie()[0].split(";")[0];
  const { organizations } = await json("/session");
  const { id } = organizations.find(({ name }) => name === ORGANIZATIONS[0]);
  const at = `/organizations/${id}`;

  const place = async (name, parentId) =>
    (await json(`${at}/places`, { name, parentId })).place.id;
  const station = await place("Cuartel");
  const shelf = await place("Estante 3", station);
  const category = async (group, name) =>
    (await json(`${at}/categories`, { group, name })).category.id;
  const asset = async (fields) =>
    (await json(`${at}/assets`, { state: "OPERATIVO", ...fields })).asset.id;

  const cart = await asset({
    code: "B-1",
    name: "Carro de demostración",
    categoryId: await category("MaterialMayor", "Carro de demostración"),
    placeId: station,
    acquisitionDate: "2019-05-20",
    cost: 250_000_000,
    usefulLifeMonths: 240,
    residualValue: 25_000_000,
  });
  const nozzle = await asset({
    code: "PIT-01",
    name: "Pitón de demostración",
    categoryId: await category("MaterialMenor", "Pitones de demostración"),
    containerId: cart,
    // Past, for the warnings to show one.
    expiryDate: "2025-06-30",
  });
  const sets = await category("EppEra", "ERA de demostración");
  const breathing = await asset({
    code: "ERA-01",
    name: "Equipo de respiración",
    categoryId: sets,
    placeId: shelf,
    brand: "Marca de prueba",
    model: "M-200",
    serialNumber: "SN-0001",
    acquisitionDate: "2023-03-15",
    expiryDate: "2030-03-15",
    cost: 1_200_000,
    usefulLifeMonths: 120,
    residualValue: 100_000,
  });

  await json(`${at}/people`, {
    name: "Persona de demostración",
    rut: "11111111-1",
  });
  await json(
    `${at}/maintenance/checklists/${sets}`,
    {
      items: [
        { text: "Máscara sin grietas", critical: true },
        { text: "Correas en buen estado", critical: false },
      ],
    },
    "PUT",
  );

  const labels = await call(`${at}/labels`, {
    size: 5,
    assetIds: [cart, nozzle, breathing],
  });
  fs.writeFileSync(file, new Uint8Array(await labels.arrayBuffer()));
}

async function main() {
  await portIsFree();
  process.stdout.write("Starting the database…\n");
  // Docker publishes the port to the network, past the computer's firewall, so
  // the library's default password would let anyone on it in.
  const container = await new PostgreSqlContainer("postgres:17.11")
    .withPassword(randomBytes(24).toString("hex"))
    .start();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-demo-"));
  const labels = path.join(folder, "etiquetas.pdf");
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
      fs.rmSync(folder, { recursive: true, force: true });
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
        APP_PUBLIC_URL: `${ORIGIN}/`,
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
    await addAssets(password, labels);
    process.stdout.write(
      [
        "",
        `API ready on port ${PORT}, open to your local network.`,
        `  Email:    ${EMAIL}`,
        `  Password: ${password}`,
        `  Labels to scan (open them on this screen): ${labels}`,
        "In another terminal: corepack pnpm --filter @fireguard/mobile start",
        "Ctrl+C stops everything and discards the data.",
        "",
      ].join("\n"),
    );
  } catch (error) {
    // An interruption also breaks what was under way, and is no failure.
    const interrupted = stopping !== undefined;
    await stop();
    if (!interrupted) throw error;
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
