if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The import from Excel end to end: the template, files that cannot be taken, a
// file with errors (E-02), a clean one reviewed and imported, what is said when
// it cannot be done and who is offered none of it. The real API, the real Vite
// dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Buffer } = require("node:buffer");
const { createRequire } = require("node:module");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const { row, text, workbook } = require("./import-files.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { displayNameKey } = require(path.join(root, "common/display-name.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);
const readXlsxFile = createRequire(path.join(root, "package.json"))(
  "read-excel-file/node",
).default;

const COLUMNS = [
  "codigo",
  "nombre",
  "categoria",
  "ubicacion",
  "marca",
  "modelo",
  "numero_serie",
  "estado",
  "fecha_adquisicion",
  "costo_clp",
  "vida_util_meses",
  "valor_residual_clp",
  "fecha_vencimiento",
  "asignado_a_rut",
  "contenedor_codigo",
];
const LETTERS = "ABCDEFGHIJKLMNO";
const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const BAY = "Cuartel Central > Sala de Máquinas";

/** A sheet with those headers and rows, each row by column name. */
const sheet = (rows, headers = COLUMNS) =>
  workbook(
    [Object.fromEntries(headers.map((name) => [name, name])), ...rows]
      .map((fields, at) =>
        row(
          at + 1,
          ...headers.flatMap((column, i) =>
            fields[column] === undefined
              ? []
              : [text(`${LETTERS[i]}${at + 1}`, fields[column])],
          ),
        ),
      )
      .join(""),
  );
const asset = (codigo, fields = {}) => ({
  codigo,
  nombre: `Equipo ${codigo}`,
  categoria: "Manguera",
  ubicacion: BAY,
  estado: "OPERATIVO",
  ...fields,
});
const inside = (codigo, contenedor_codigo, fields) =>
  asset(codigo, { ubicacion: undefined, contenedor_codigo, ...fields });

const CLEAN = [
  inside("H-1", "CARRO-9", { asignado_a_rut: "12.345.678-5" }),
  asset("CARRO-9", { nombre: "Carro nuevo", categoria: "Carro bomba" }),
  asset("H-2"),
];
const WHAT = "3 activos (1 dentro de un carro) y 1 asignación.";
const READY = `El archivo no tiene errores. Al importarlo se creará lo siguiente: ${WHAT}`;
const DONE = `Archivo importado. Se creó lo siguiente: ${WHAT}`;
const NOT_REVIEWED = "No se revisó el archivo";
const NOT_IMPORTED = "No se importó el archivo";
const TAKEN = "Ya existe un activo con ese código.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-import-"));
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([
      ["Cuartel (importación)", "EncargadoMaterial"],
    ]);
    const [station] = keeper.organizations;
    // Records movements, but does not manage the inventory.
    const operator = await person([]);
    await db.user.create({
      data: {
        organizationId: station.id,
        accountId: operator.id,
        role: "Operador",
      },
    });
    await seedStartingCategories(db, station.id);
    const named = (name) => ({
      organizationId: station.id,
      name,
      nameKey: displayNameKey(name),
    });
    const central = await db.place.create({ data: named("Cuartel Central") });
    const bay = await db.place.create({
      data: { ...named("Sala de Máquinas"), parentId: central.id },
    });
    const ana = await db.person.create({
      data: { ...named("Ana Rojas"), rut: "12345678-5" },
    });
    const hoses = await db.category.findFirstOrThrow({
      where: { organizationId: station.id, name: "Manguera" },
    });
    const stored = (code) =>
      db.asset.create({
        data: {
          organizationId: station.id,
          categoryId: hoses.id,
          placeId: bay.id,
          code,
          codeKey: code.toLowerCase(),
          name: `Equipo ${code}`,
          state: "OPERATIVO",
          qrToken: issueQrToken(),
        },
      });
    await stored("EXISTE-1");
    const count = () =>
      db.asset.count({ where: { organizationId: station.id } });
    const found = (code) =>
      db.asset.findFirstOrThrow({
        where: { organizationId: station.id, code },
      });

    web = await startWeb(db);
    const { origin, asked, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const route = `${home}/activos/importar`;
    const API = `/api/v1/organizations/${station.id}/imports`;

    /** How many files were sent to the review, or to the import. */
    const sent = (to) =>
      asked.filter((line) => line === `POST ${API}${to}`).length;
    const input = () => label("Archivo de Excel (.xlsx)");
    const review = () => button("Revisar");
    const importing = () => button("Importar");
    const choose = (buffer) =>
      input().setInputFiles({
        name: "inventario.xlsx",
        mimeType: XLSX,
        buffer,
      });
    const list = () => page.getByRole("list", { name: "Errores del archivo" });
    const errors = () => list().getByRole("listitem").allInnerTexts();
    const gone = async (...locators) => {
      for (const locator of locators)
        assert.equal(await locator.count(), 0, `${page.url()} ${locator}`);
    };
    /** Waits until it is no longer there. */
    const leaves = (locator) => locator.waitFor({ state: "detached" });
    /** The keyboard is on it, or on what holds it. */
    const focused = async (locator) => {
      await locator.waitFor();
      await page.waitForFunction(
        (target) => {
          const holder = globalThis.document.activeElement;
          return (
            holder !== globalThis.document.body &&
            (holder.contains(target) || target.contains(holder))
          );
        },
        await locator.elementHandle(),
      );
    };
    /** Holds the next request there, so that a click can be repeated. */
    const holding = async (pattern) => {
      let arrive;
      const request = new Promise((done) => (arrive = done));
      await page.route(pattern, (held) => arrive(held));
      return async () => {
        const held = await request;
        await held.continue();
        await page.unroute(pattern);
      };
    };

    // --- Whoever does not manage the inventory is offered nothing, and the
    // address answers as the other managing screens do.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(operator);
    await ui.inside(station.name);
    await link("EXISTE-1").waitFor();
    await gone(link("Importar desde Excel"), link("Nuevo activo"));
    await page.goto(`${origin}${route}`);
    await heading("Sin permiso");
    await says("Su rol no permite hacer cambios en el inventario.");
    await gone(input(), review(), button("Obtener plantilla"));
    await button("Cerrar sesión").click();
    await at("/ingresar");

    // --- Whoever manages it gets there from the list.
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await link("EXISTE-1").waitFor();
    await fits();
    await link("Importar desde Excel").click();
    await at(route);
    await heading("Importar desde Excel");
    await gone(importing());
    await fits();

    // --- The template: its headers and nothing else.
    await button("Obtener plantilla").click();
    await says("La plantilla está lista.");
    const download = link("Descargar plantilla-inventario.xlsx");
    await focused(download);
    const [template] = await Promise.all([
      page.waitForEvent("download"),
      download.click(),
    ]);
    assert.equal(template.suggestedFilename(), "plantilla-inventario.xlsx");
    const sheets = await readXlsxFile(fs.readFileSync(await template.path()));
    assert.deepEqual(
      sheets.map(({ data }) => data),
      [[COLUMNS]],
    );
    await fits();

    // --- What is not sent: no file, and one over 2 MB.
    await review().click();
    await says("Elija el archivo que quiere revisar.");
    await focused(input());
    await choose(Buffer.alloc(2 * 1024 * 1024 + 1));
    await says(`${NOT_REVIEWED}: el archivo pesa más de 2 MB.`);
    await review().click();
    await focused(input());
    assert.equal(await input().getAttribute("aria-invalid"), "true");
    await fits();
    assert.equal(sent("/review"), 0);

    // --- A file the API cannot take.
    await choose(Buffer.from("codigo,nombre\n"));
    await leaves(page.getByText("pesa más de 2 MB"));
    await review().click();
    await alerts(`${NOT_REVIEWED}: no se pudo leer como un libro de Excel`);
    await gone(importing());
    await choose(sheet([asset("X-1")], ["codigo", "nombre", "marca"]));
    await leaves(page.getByRole("alert"));
    await review().click();
    await alerts(
      `${NOT_REVIEWED}: faltan columnas obligatorias (categoria, estado).`,
    );
    await gone(importing());
    await fits();

    // A long header without spaces is repeated without widening the page.
    const LONG =
      "fecha_de_la_ultima_mantencion_preventiva_realizada_en_el_cuartel";
    await choose(
      sheet([asset("X-1")], ["codigo", "nombre", "categoria", "estado", LONG]),
    );
    await leaves(page.getByRole("alert"));
    await review().click();
    await alerts(`${NOT_REVIEWED}: tiene columnas que no se reconocen`);
    await gone(importing());
    await fits();

    // --- E-02: every error of every row, and nothing created.
    const before = await count();
    await choose(
      sheet([
        asset("EXISTE-1"),
        asset("N-1", { categoria: "Ajena" }),
        asset("N-2", { estado: "DE_BAJA", fecha_adquisicion: "2020-01-01" }),
        asset("N-3"),
        asset("N-4", {
          ubicacion: "Bodega que no existe",
          asignado_a_rut: "11.111.111-1",
        }),
        asset("N-3"),
      ]),
    );
    // With the keyboard, as any form.
    await review().press("Enter");
    const headline = page
      .getByRole("alert")
      .filter({ hasText: "El archivo tiene 7 errores" });
    await focused(headline);
    assert.deepEqual(await errors(), [
      `Fila 2, columna codigo: ${TAKEN}`,
      "Fila 3, columna categoria: No existe una categoría con ese nombre.",
      "Fila 4, columna estado: No se importan activos dados de baja: en estado escriba OPERATIVO o EN_MANTENCION.",
      "Fila 4, columna fecha_adquisicion: El valor no es válido: escriba la fecha como DD/MM/AAAA.",
      "Fila 6, columna ubicacion: No existe un lugar con esa ruta. Escríbala completa, como Cuartel > Sala > Estante.",
      "Fila 6, columna asignado_a_rut: No hay una persona registrada con ese RUT.",
      "Fila 7, columna codigo: El código ya está en una fila anterior del archivo.",
    ]);
    await gone(importing());
    await fits();
    assert.equal(await count(), before);

    // --- A clean file: reviewed once however it is clicked, and nothing
    // written by it.
    await choose(sheet(CLEAN));
    await leaves(list());
    await gone(importing(), page.getByRole("alert"));
    let release = await holding(`**${API}/review`);
    const reviews = sent("/review");
    await review().dblclick();
    await button("Revisando…").waitFor();
    await release();
    await focused(page.getByText(READY));
    await importing().waitFor();
    await quiet();
    assert.equal(sent("/review") - reviews, 1);
    await fits();
    assert.equal(await count(), before);

    // --- Choosing another file starts again.
    await choose(sheet([asset("OTRO-1")]));
    await leaves(importing());
    await gone(page.getByText(READY));

    // --- A file changed after it was reviewed is not imported.
    const onDisk = path.join(scratch, "inventario.xlsx");
    fs.writeFileSync(onDisk, sheet(CLEAN));
    await input().setInputFiles(onDisk);
    await review().click();
    await says(READY);
    fs.writeFileSync(onDisk, sheet([asset("CAMBIADO-1")]));
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(onDisk, later, later);
    await importing().click();
    await focused(
      page
        .getByRole("alert")
        .filter({ hasText: `${NOT_IMPORTED}: no se pudo leer en este equipo` }),
    );
    await gone(importing(), page.getByText(READY));
    assert.equal(sent(""), 0);

    // The same file can be chosen again, once corrected.
    fs.writeFileSync(onDisk, sheet(CLEAN));
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      input().click(),
    ]);
    // Emptied as the chooser opens, so that the same choice is a change.
    assert.equal(await input().inputValue(), "");
    await chooser.setFiles(onDisk);
    await leaves(page.getByRole("alert"));
    await review().click();
    await says(READY);

    // --- A busy server keeps the review, and the keyboard where it was.
    await page.route(`**${API}`, (held) =>
      held.fulfill({
        status: 503,
        json: {
          message: "Too many files are being imported; try again shortly",
        },
      }),
    );
    await importing().click();
    await alerts(`${NOT_IMPORTED}: el servidor está procesando otros archivos`);
    await focused(importing());
    await says(READY);
    await page.unroute(`**${API}`);

    // --- What changed since the review refuses the whole file.
    const meanwhile = await stored("H-2");
    await importing().click();
    await focused(
      page
        .getByRole("alert")
        .filter({ hasText: `${NOT_IMPORTED}: tiene 1 error.` }),
    );
    assert.deepEqual(await errors(), [`Fila 4, columna codigo: ${TAKEN}`]);
    await gone(importing(), page.getByText(READY));
    await fits();
    assert.equal(await count(), before + 1);
    await db.asset.delete({ where: { id: meanwhile.id } });

    // --- Imported once however it is clicked.
    await review().click();
    await says(READY);
    release = await holding(`**${API}`);
    const imports = sent("");
    await importing().dblclick();
    await button("Importando…").waitFor();
    await release();
    await focused(page.getByText(DONE));
    await gone(importing(), page.getByText(READY), list());
    await quiet();
    assert.equal(sent("") - imports, 1);
    await fits();
    assert.equal(await count(), before + 3);
    const [tool, cart, second] = [
      await found("H-1"),
      await found("CARRO-9"),
      await found("H-2"),
    ];
    assert.equal(tool.containerId, cart.id);
    assert.equal(cart.placeId, bay.id);
    assert.equal(second.placeId, bay.id);
    const assignment = await db.assignment.findFirstOrThrow({
      where: { assetId: tool.id },
    });
    assert.equal(assignment.personId, ana.id);

    // --- Reviewing it again says its codes are taken.
    await review().click();
    await focused(
      page.getByRole("alert").filter({ hasText: "El archivo tiene 3 errores" }),
    );
    assert.deepEqual(
      await errors(),
      [2, 3, 4].map((at) => `Fila ${at}, columna codigo: ${TAKEN}`),
    );
    await gone(importing(), page.getByText(DONE));

    // --- What was imported is in the inventory, read again.
    await link("Volver a Activos").click();
    await ui.inside(station.name);
    for (const code of ["H-1", "H-2", "CARRO-9"]) await link(code).waitFor();
    // What is inside the new cart says so, with the cart's place.
    const inList = page
      .locator("tbody tr")
      .filter({ has: page.getByRole("link", { name: "H-1", exact: true }) });
    assert.match(
      await inList.innerText(),
      /Carro CARRO-9 · .*Sala de Máquinas/,
    );
    await link("H-1").click();
    await heading("Equipo H-1");
    await says("Dentro del carro");
    await says("Asignado a Ana Rojas desde el");
    await link("CARRO-9").click();
    await heading("Carro nuevo");
    await link("H-1").waitFor();

    // --- Without an answer, reviewing again tells whether it was imported.
    await page.goto(`${origin}${route}`);
    await heading("Importar desde Excel");
    await choose(sheet([asset("P-1")]));
    await review().click();
    await says("Al importarlo se creará lo siguiente: 1 activo.");
    await page.route(`**${API}`, async (held) => {
      // The server does it, and the answer is lost on the way.
      await held.fetch();
      await held.abort();
    });
    await importing().click();
    await focused(
      page.getByRole("alert").filter({
        hasText: "No se pudo confirmar que se importó el archivo.",
      }),
    );
    await alerts("revise otra vez el mismo archivo");
    await gone(importing(), page.getByText("Al importarlo se creará"));
    await page.unroute(`**${API}`);
    await fits();
    await review().click();
    await alerts("El archivo tiene 1 error:");
    assert.deepEqual(await errors(), [`Fila 2, columna codigo: ${TAKEN}`]);

    // --- A role lost meanwhile: refused, said, and nothing more offered.
    await db.user.updateMany({
      where: { accountId: keeper.id },
      data: { role: "Consulta" },
    });
    await choose(sheet([asset("Z-1")]));
    await review().click();
    await alerts(`${NOT_REVIEWED}: su cuenta no tiene permiso`);
    await alerts("Su rol ya no permite hacer cambios en el inventario.");
    assert.equal(await review().getAttribute("aria-disabled"), "true");
    await fits();

    assert.deepEqual(web.problems, []);
    console.log("PASS import in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
