if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What the app did without signal and could not be applied, reviewed on the
// web: the real API, the real Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const NOTHING = "No hay nada por revisar.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const admin = await person([["Cuartel (pendientes)", "Administrador"]]);
    const [station] = admin.organizations;
    const operator = await person([]);
    await db.user.create({
      data: {
        organizationId: station.id,
        accountId: operator.id,
        role: "Operador",
      },
    });
    await seedStartingCategories(db, station.id);
    const hoses = await db.category.findFirstOrThrow({
      where: { organizationId: station.id, name: "Manguera" },
    });
    const store = await db.place.create({
      data: { organizationId: station.id, name: "Bodega", nameKey: "bodega" },
    });
    const hose = await db.asset.create({
      data: {
        organizationId: station.id,
        categoryId: hoses.id,
        placeId: store.id,
        code: "H-1",
        codeKey: "h-1",
        name: "Manguera A",
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      },
    });
    const ana = await db.person.create({
      data: {
        organizationId: station.id,
        name: "Ana Pérez",
        nameKey: "ana perez",
        rut: "12345678-5",
      },
    });
    const refused = (changes) =>
      db.discrepancy.create({
        data: {
          organizationId: station.id,
          operationId: randomUUID(),
          actorAccountId: operator.id,
          actorRole: "Operador",
          assetId: hose.id,
          occurredAt: new Date("2026-12-20T12:00:00Z"),
          ...changes,
        },
      });
    await refused({
      kind: "ASIGNACION",
      reason: "The asset is already assigned",
      asked: { personId: ana.id, dueOn: "2026-12-24", note: "Turno de noche" },
    });
    await refused({
      kind: "INSPECCION",
      reason: "The checklist changed since it was read",
      asked: {
        results: [
          {
            text: "Presión del acople",
            answer: "NO_CUMPLE",
            note: "Pierde presión",
          },
        ],
      },
    });

    web = await startWeb(db);
    const { origin, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, says, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const review = `${home}/por-revisar`;
    const entries = page.getByRole("main").getByRole("listitem");

    // --- Who manages the inventory finds them from the menu.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(admin);
    await ui.inside(station.name);
    await link("Por revisar").click();
    await at(review);
    await heading("Por revisar");
    await says("El activo ya estaba asignado.");
    const handover = entries.filter({ hasText: "Entrega:" });
    await handover.getByRole("link", { name: "H-1 — Manguera A" }).waitFor();
    for (const text of [
      "Una cuenta sin persona vinculada (Operador)",
      "Ana Pérez",
      "24-12-2026",
      "Turno de noche",
    ])
      await handover.getByText(text).waitFor();
    const inspection = entries.filter({ hasText: "Inspección:" });
    await inspection.getByText("Presión del acople — Pierde presión").waitFor();
    await inspection.getByText("La pauta cambió antes").waitFor();
    assert.equal(
      await link("Por revisar").getAttribute("aria-current"),
      "page",
    );
    assert.equal(await link("Activos").getAttribute("aria-current"), null);
    await fits();

    // --- Marking each one as reviewed takes it off the list for good.
    await button("Marcar como revisada : Entrega de H-1 — Manguera A").click();
    await inspection.waitFor();
    await handover.waitFor({ state: "detached" });
    await button(
      "Marcar como revisada : Inspección de H-1 — Manguera A",
    ).click();
    await says(NOTHING);
    assert.equal(
      await db.discrepancy.count({
        where: { closedByAccountId: admin.id, closedAt: { not: null } },
      }),
      2,
    );
    await page.reload();
    await says(NOTHING);

    // --- Who does not manage the inventory is not offered them.
    await button("Cerrar sesión").click();
    await at("/ingresar");
    await ui.signIn(operator);
    await ui.inside(station.name);
    await link("Activos").waitFor();
    assert.equal(await link("Por revisar").count(), 0);
    await page.goto(`${origin}${review}`);
    await heading("Sin permiso");

    assert.deepEqual(web.problems, []);
    console.log("PASS web discrepancies browser");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
