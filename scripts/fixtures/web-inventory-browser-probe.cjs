if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The inventory screens end to end (the first part of E-01, then what can go
// wrong): the real API, the real Vite dev server and Chromium. The owner's
// connection prepares, inspects and changes things behind the page's back.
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

const ENDED = "Su sesión terminó. Ingrese nuevamente.";
const NO_ACCESS = "Su cuenta no tiene acceso a esta organización.";
const NOT_ALLOWED = "Su rol no permite hacer cambios en el inventario.";
const NO_LONGER = "Su rol ya no permite hacer cambios en el inventario.";
const MARKED = "No se guardó. Revise los campos marcados.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([
      ["Cuartel (inventario)", "EncargadoMaterial"],
    ]);
    const several = await person([
      ["Álamo (inventario)", "Administrador"],
      ["Zorzal (inventario)", "Consulta"],
    ]);
    const [station] = keeper.organizations;
    const [alamo, zorzal] = several.organizations;
    for (const { id } of [station, alamo, zorzal])
      await seedStartingCategories(db, id);

    const category = (organization, name) =>
      db.category.findFirst({
        where: { organizationId: organization.id, name },
      });
    const place = (organization, name, parentId = null) =>
      db.place.create({
        data: {
          organizationId: organization.id,
          parentId,
          name,
          nameKey: name.toLowerCase(),
        },
      });
    const placeNamed = (organization, name) =>
      db.place.findFirst({
        where: { organizationId: organization.id, name },
      });
    /** An asset put in the database, as old as said. */
    const stored = async (organization, code, where, data = {}) =>
      db.asset.create({
        data: {
          organizationId: organization.id,
          categoryId: (await category(organization, "Casco")).id,
          placeId: where.id,
          code,
          codeKey: code.toLowerCase(),
          name: `Activo ${code}`,
          state: "OPERATIVO",
          qrToken: issueQrToken(),
          ...data,
        },
      });
    const assetsOf = (organization) =>
      db.asset.count({ where: { organizationId: organization.id } });
    const assetCoded = (organization, code) =>
      db.asset.findFirst({
        where: { organizationId: organization.id, code },
      });
    const roleIs = (account, organization, role) =>
      db.user.update({
        where: {
          organizationId_accountId: {
            organizationId: organization.id,
            accountId: account.id,
          },
        },
        data: { role },
      });

    const alamoPlace = await place(alamo, "Bodega del Álamo");
    const alamoAsset = await stored(alamo, "ALAMO-01", alamoPlace);
    const zorzalPlace = await place(zorzal, "Bodega del Zorzal");
    const zorzalAsset = await stored(zorzal, "ZORZAL-01", zorzalPlace);

    // A zone behind UTC, where reading a day as an instant would show another.
    web = await startWeb(db, {
      timezoneId: "America/Santiago",
      locale: "es-CL",
    });
    const { origin, asked, quiet, endSessions, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const API = `**/api/v1/organizations/${station.id}`;

    const save = () => button("Guardar");
    const notice = (text) =>
      page.getByRole("status").filter({ hasText: text }).waitFor();
    const takesFocus = async (locator) => {
      const element = await locator.elementHandle();
      await page.waitForFunction(
        (target) => target === globalThis.document.activeElement,
        element,
      );
    };
    const sent = (method) =>
      asked.filter((line) =>
        line.startsWith(`${method} /api/v1/organizations/`),
      ).length;
    const choose = (name, option) =>
      label(name).selectOption({ label: option });
    const chosen = (name) =>
      label(name).evaluate((select) => select.selectedOptions[0].label);
    const options = (name) => label(name).locator("option").allTextContents();
    const row = (code) =>
      page
        .getByRole("row")
        .filter({ has: page.getByRole("link", { name: code, exact: true }) });
    const rows = () => page.locator("tbody tr");
    /** All but the current value, which changes with the month. */
    const details = () =>
      page
        .locator("main dl > div")
        .evaluateAll((pairs) =>
          Object.fromEntries(
            pairs
              .map((pair) => [
                pair.querySelector("dt").textContent,
                pair.querySelector("dd").textContent,
              ])
              .filter(([term]) => term !== "Valor actual"),
          ),
        );
    const values = (...names) =>
      Promise.all(names.map((name) => label(name).inputValue()));
    const absent = async (...texts) => {
      const body = await page.locator("body").innerText();
      for (const text of texts)
        assert.ok(!body.includes(text), `${page.url()} shows ${text}`);
    };
    const none = async (...locators) => {
      for (const locator of locators)
        assert.equal(await locator.count(), 0, `${page.url()} ${locator}`);
    };
    /** Hold the requests that match until released. */
    const hold = async (pattern, method) => {
      let release;
      const held = new Promise((resolve) => (release = resolve));
      let arrived;
      const first = new Promise((resolve) => (arrived = resolve));
      let count = 0;
      await page.route(pattern, async (route) => {
        if (route.request().method() !== method) return route.continue();
        count++;
        arrived();
        await held;
        // A request the page gave up on has nothing left to continue.
        await route.continue().catch(() => {});
      });
      return {
        first,
        count: () => count,
        release: async () => {
          release();
          await quiet();
          await page.unroute(pattern);
        },
      };
    };

    // E-01, first part: log in, create an asset and view it.
    await page.goto(origin);
    await at("/ingresar");
    await ui.signIn(keeper);
    await at(home);
    await ui.inside(station.name);
    await says("Encargado de material");
    await says(keeper.email);
    await says("Todavía no hay activos.");
    await none(link("Cambiar de organización"));
    await fits();

    // Without places there is nowhere to put an asset yet.
    await link("Nuevo activo").click();
    await heading("Nuevo activo");
    await says(
      "Todavía no hay lugares. Cree uno antes de registrar un activo.",
    );
    await link("Nuevo lugar").click();
    await heading("Nuevo lugar");
    await save().click();
    await alerts(MARKED);
    await says("Escriba el nombre.");
    await takesFocus(label("Nombre"));
    await label("Nombre").fill("Cuartel Central");
    await label("Nombre").press("Enter");
    await at(`${home}/lugares`);
    await notice("Lugar guardado.");
    await takesFocus(page.getByRole("status"));
    await link("Agregar dentro de Cuartel Central").click();
    await heading("Nuevo lugar");
    assert.equal(await chosen("Dentro de"), "Cuartel Central");
    await label("Nombre").fill("Sala de Máquinas");
    await save().click();
    await at(`${home}/lugares`);
    await page
      .locator("main li")
      .filter({ hasText: "Cuartel Central" })
      .locator("li")
      .filter({ hasText: "Sala de Máquinas" })
      .waitFor();
    await fits();

    await link("Activos").click();
    await link("Nuevo activo").click();
    await heading("Nuevo activo");
    await label("Código").fill("BX-04");
    await label("Nombre").fill("Pitón de 52 mm");
    await choose("Categoría", "Pitón");
    await choose("Lugar", "Cuartel Central > Sala de Máquinas");
    assert.deepEqual(await options("Estado"), ["Operativo", "En mantención"]);
    await label("Fecha de adquisición").fill("2026-03-01");
    await label("Costo (CLP)").fill("1.500.000");
    await label("Vida útil (meses)").fill("60");
    await label("Valor residual (CLP)").fill("150000");
    await label("Fecha de vencimiento").fill("2030-01-01");
    await fits();

    // Two submits before the screen has time to answer send once.
    let submits = 0;
    let answer;
    const answered = new Promise((resolve) => (answer = resolve));
    await page.route(`${API}/assets`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      submits++;
      await answered;
      await route.fulfill({ status: 500, body: "" });
    });
    await page.locator("main form").evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await button("Guardando…").waitFor();
    await page.waitForTimeout(300);
    assert.equal(submits, 1);
    answer();
    await button("Guardar").waitFor();
    await page.unroute(`${API}/assets`);

    // A save cannot be sent twice, by clicking again or with the keyboard.
    const first = await hold(`${API}/assets`, "POST");
    await save().dblclick();
    await first.first;
    await button("Guardando…").waitFor();
    await button("Guardando…").click({ force: true });
    await label("Código").press("Enter");
    await first.release();
    assert.equal(first.count(), 1);

    await heading("Pitón de 52 mm");
    await notice("Activo guardado.");
    await takesFocus(page.getByRole("status"));
    const created = await assetCoded(station, "BX-04");
    await at(`${home}/activos/${created.id}`);
    assert.equal(await assetsOf(station), 1);
    assert.deepEqual(
      [
        created.cost,
        created.residualValue,
        created.usefulLifeMonths,
        created.acquisitionDate.toISOString(),
      ],
      [1500000n, 150000n, 60, "2026-03-01T00:00:00.000Z"],
    );
    const shown = {
      Código: "BX-04",
      Estado: "Operativo",
      Categoría: "Pitón (Material Menor)",
      Lugar: "Cuartel Central > Sala de Máquinas",
      Marca: "Sin dato",
      Modelo: "Sin dato",
      "Número de serie": "Sin dato",
      "Fecha de adquisición": "01-03-2026",
      Costo: "$1.500.000",
      "Vida útil": "60 meses",
      "Valor residual": "$150.000",
      "Fecha de vencimiento": "01-01-2030",
    };
    assert.deepEqual(await details(), shown);
    await fits();
    await link("Volver a Activos").click();
    await at(home);
    await row("BX-04").filter({ hasText: "Pitón de 52 mm" }).waitFor();
    await row("BX-04").filter({ hasText: "Operativo" }).waitFor();

    // Editing starts from what is stored and sends only what changed.
    await row("BX-04").getByRole("link").click();
    await link("Editar").click();
    await heading("Editar activo");
    await label("Código").waitFor();
    assert.deepEqual(
      await values(
        "Código",
        "Nombre",
        "Fecha de adquisición",
        "Costo (CLP)",
        "Vida útil (meses)",
        "Valor residual (CLP)",
        "Fecha de vencimiento",
      ),
      [
        "BX-04",
        "Pitón de 52 mm",
        "2026-03-01",
        "1500000",
        "60",
        "150000",
        "2030-01-01",
      ],
    );
    // Where it is is not edited here: only a transfer moves it. Nor is its
    // state, which its orders change.
    await none(label("Lugar"), label("Carro"), label("Estado"));
    await says(
      "Para cambiarlo de lugar, use Trasladar en la ficha del activo.",
    );
    await save().click();
    await notice("No había cambios que guardar.");
    assert.equal(sent("PATCH"), 0);
    await link("Editar").click();
    await label("Nombre").fill("Pitón regulable");
    await label("Marca").fill("Acme");
    await label("Fecha de vencimiento").fill("");
    const patch = page.waitForRequest(
      (request) => request.method() === "PATCH",
    );
    await save().click();
    assert.deepEqual((await patch).postDataJSON(), {
      name: "Pitón regulable",
      brand: "Acme",
      expiryDate: null,
    });
    await heading("Pitón regulable");
    await notice("Activo guardado.");
    assert.deepEqual(await details(), {
      ...shown,
      Marca: "Acme",
      "Fecha de vencimiento": "Sin dato",
    });

    // A repeated code says so, next to the code, and nothing typed is lost.
    await link("Activos").click();
    await link("Nuevo activo").click();
    await label("Código").fill("bx-04");
    await label("Nombre").fill("Repetido");
    await choose("Categoría", "Casco");
    await choose("Lugar", "Cuartel Central");
    await label("Número de serie").fill("S-123");
    await label("Número de serie").press("Enter");
    await alerts(MARKED);
    await says(
      "Ya existe un activo con ese código. Las mayúsculas y minúsculas no lo distinguen.",
    );
    await takesFocus(label("Código"));
    assert.equal(await label("Código").getAttribute("aria-invalid"), "true");
    assert.deepEqual(await values("Código", "Nombre", "Número de serie"), [
      "bx-04",
      "Repetido",
      "S-123",
    ]);
    assert.equal(await chosen("Categoría"), "Casco");
    assert.equal(await assetsOf(station), 1);

    // What the browser can tell is said before sending anything.
    const posts = sent("POST");
    await label("Código").fill("BX 05");
    await label("Fecha de adquisición").pressSequentially("1");
    await save().click();
    await says(
      "Use letras, números y - _ . /, sin espacios, hasta 50 caracteres.",
    );
    await says("Escriba una fecha completa o deje el campo en blanco.");
    await takesFocus(label("Código"));
    assert.equal(sent("POST"), posts);
    await label("Fecha de adquisición").fill("");
    await label("Código").fill("BX-05");

    // Whatever else goes wrong is explained, and what was typed stays.
    await quiet();
    for (const [reply, message] of [
      [{ status: 400 }, /el servidor no aceptó los datos/],
      [{ status: 403 }, /no tiene permiso para hacer cambios/],
      [{ status: 404 }, /su categoría, su lugar o su carro ya no existe/],
      [{ status: 500 }, /No se pudo guardar. El servidor tuvo un problema/],
      [{ status: 503 }, /No se pudo guardar. El servidor tuvo un problema/],
      [null, /No se pudo confirmar que se guardó. No se pudo conectar/],
    ]) {
      await page.route(`${API}/assets`, (route) => {
        if (route.request().method() !== "POST") return route.continue();
        return reply ? route.fulfill(reply) : route.abort();
      });
      await save().click();
      await quiet();
      await alerts(message);
      await heading("Nuevo activo");
      assert.deepEqual(await values("Código", "Nombre", "Número de serie"), [
        "BX-05",
        "Repetido",
        "S-123",
      ]);
      assert.notEqual(await save().getAttribute("aria-disabled"), "true");
      await page.unroute(`${API}/assets`);
    }
    assert.equal(await assetsOf(station), 1);
    await save().click();
    await heading("Repetido");
    assert.equal(await assetsOf(station), 2);

    // Categories: the three groups, creating, a repeated name and editing.
    const region = (name) => page.getByRole("region", { name });
    const inGroup = (group, name) =>
      region(group).getByRole("listitem").filter({ hasText: name });
    await link("Categorías").click();
    await heading("Categorías");
    for (const group of ["Material Mayor", "Material Menor", "EPP y ERA"])
      await region(group).waitFor();
    await inGroup("Material Menor", "Manguera").waitFor();
    await fits();
    await link("Nueva categoría").click();
    await choose("Grupo", "Material Menor");
    await label("Nombre").fill("Hacha");
    await save().click();
    await at(`${home}/categorias`);
    await notice("Categoría guardada.");
    await inGroup("Material Menor", "Hacha").waitFor();
    await link("Nueva categoría").click();
    await choose("Grupo", "EPP y ERA");
    await label("Nombre").fill("hacha");
    await save().click();
    await says("Ya existe una categoría con ese nombre.");
    await takesFocus(label("Nombre"));
    assert.equal(await label("Nombre").inputValue(), "hacha");
    await link("Cancelar").click();
    await link("Editar Hacha").click();
    await heading("Editar categoría");
    await label("Nombre").waitFor();
    assert.equal(await label("Nombre").inputValue(), "Hacha");
    assert.equal(await chosen("Grupo"), "Material Menor");
    await label("Nombre").fill("Hacha de bombero");
    await choose("Grupo", "EPP y ERA");
    await save().click();
    await inGroup("EPP y ERA", "Hacha de bombero").waitFor();
    await none(inGroup("Material Menor", "Hacha"));

    // Places: a repeated name, where one may go, moving and a cycle.
    await link("Lugares").click();
    await link("Nuevo lugar").click();
    await label("Nombre").fill("cuartel central");
    await save().click();
    await says("Ya hay un lugar con ese nombre en ese nivel.");
    await takesFocus(label("Nombre"));
    await label("Nombre").fill("Bodega");
    await save().click();
    await notice("Lugar guardado.");
    await link("Editar Cuartel Central").click();
    await heading("Editar lugar");
    await label("Nombre").waitFor();
    assert.deepEqual(await options("Dentro de"), [
      "Ninguno (lugar principal)",
      "Bodega",
    ]);
    await link("Cancelar").click();
    await link("Editar Sala de Máquinas").click();
    await label("Nombre").waitFor();
    assert.deepEqual(await options("Dentro de"), [
      "Ninguno (lugar principal)",
      "Bodega",
      "Cuartel Central",
    ]);
    assert.equal(await chosen("Dentro de"), "Cuartel Central");
    await choose("Dentro de", "Bodega");
    await save().click();
    await page
      .locator("main li")
      .filter({ hasText: "Bodega" })
      .locator("li")
      .filter({ hasText: "Sala de Máquinas" })
      .waitFor();
    await link("Activos").click();
    await row("BX-04")
      .filter({ hasText: "Bodega > Sala de Máquinas" })
      .first()
      .waitFor();
    const yard = await place(station, "Patio");
    const workshop = await place(station, "Taller");
    await link("Lugares").click();
    await link("Editar Patio").click();
    await label("Nombre").waitFor();
    await choose("Dentro de", "Taller");
    // Meanwhile someone else puts the workshop inside the yard.
    await db.place.update({
      where: { id: workshop.id },
      data: { parentId: yard.id },
    });
    await save().click();
    await says(
      "Un lugar no puede quedar dentro de sí mismo ni de otro que está dentro de él.",
    );
    await takesFocus(label("Dentro de"));
    assert.equal((await placeNamed(station, "Patio")).parentId, null);

    // The list shows 50 at a time, and offers the rest when there is more; long
    // names do not widen it.
    const room = await placeNamed(station, "Sala de Máquinas");
    for (let number = 0; number < 46; number++)
      await stored(station, `L-${number}`, room, {
        createdAt: new Date(2020, 0, 1, 0, number),
      });
    const long = await stored(station, "X".repeat(50), room, {
      name: "n".repeat(100),
    });
    await page.goto(`${origin}${home}`);
    await row("BX-04").waitFor();
    assert.equal(await rows().count(), 49);
    await none(button("Cargar más"));
    await says("49 activos.");
    await stored(station, "L-extra", room, {
      createdAt: new Date(2019, 0, 1),
    });
    await stored(station, "L-new", room);
    await page.reload();
    await says("Se muestran 50 activos; hay más.");
    assert.equal(await rows().count(), 50);
    await row("L-new").waitFor();
    await none(row("L-extra"));
    await fits();
    // Nor does the table scroll inside the page.
    assert.ok(
      await page
        .getByRole("table")
        .evaluate(
          (table) => table.scrollWidth <= table.parentElement.clientWidth,
        ),
      "the list scrolls sideways",
    );
    // The rest is one click away, and then there is nothing more to ask for.
    await button("Cargar más").click();
    await row("L-extra").waitFor();
    assert.equal(await rows().count(), 51);
    await says("51 activos.");
    await none(button("Cargar más"));
    await row(long.code).getByRole("link").click();
    await heading(long.name);
    await fits();

    // An asset out of service offers no editing.
    await db.asset.update({
      where: { id: long.id },
      data: {
        state: "DE_BAJA",
        decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
        decommissionReason: "Retirado",
      },
    });
    await page.reload();
    await says("Este activo está dado de baja y ya no se puede editar.");
    await page.getByText("De baja", { exact: true }).waitFor();
    await none(link("Editar"));
    await page.goto(`${origin}${home}/activos/${long.id}/editar`);
    await says("Este activo está dado de baja y ya no se puede editar.");
    await none(save());

    // Addresses that name nothing.
    for (const [route, message] of [
      ["activos/no-es-un-identificador", "No se encontró el activo."],
      [`activos/${randomUUID()}`, "No se encontró el activo."],
      ["activos/..%2F..%2Fsession", "No se encontró el activo."],
      [`activos/${randomUUID()}/editar`, "No se encontró el activo."],
      [`activos/${alamoAsset.id}`, "No se encontró el activo."],
      [`categorias/${randomUUID()}/editar`, "No se encontró la categoría."],
      ["lugares/no-es-un-identificador/editar", "No se encontró el lugar."],
    ]) {
      await page.goto(`${origin}${home}/${route}`);
      await alerts(message);
      await absent("ALAMO-01");
    }

    // A list that cannot be read says so and can be asked for again.
    const LISTS = `${API}/assets`;
    for (const [reply, message] of [
      [{ status: 500 }, /No se pudo cargar. El servidor tuvo un problema/],
      [{ status: 503 }, /No se pudo cargar. El servidor tuvo un problema/],
      [
        { contentType: "text/html", body: "<p></p>" },
        /No se pudo cargar. El servidor tuvo un problema/,
      ],
      [{ status: 403 }, /El servidor no permitió ver esta información/],
      [null, /No se pudo cargar. No se pudo conectar/],
    ]) {
      await page.route(LISTS, (route) =>
        reply ? route.fulfill(reply) : route.abort(),
      );
      await page.goto(`${origin}${home}`);
      await alerts(message);
      await ui.inside(station.name);
      await quiet();
      await page.unroute(LISTS);
      await button("Volver a cargar").click();
      await row("BX-04").waitFor();
    }

    // A form whose fresh read fails starts from what was read before, and says
    // so.
    for (const [section, edit, collection] of [
      ["Categorías", "Editar Hacha de bombero", "categories"],
      ["Lugares", "Editar Bodega", "places"],
    ]) {
      await page.goto(`${origin}${home}`);
      await link(section).click();
      await link(edit).waitFor();
      await quiet();
      await page.route(`${API}/${collection}`, (route) =>
        route.fulfill({ status: 500 }),
      );
      await link(edit).click();
      await label("Nombre").waitFor();
      await alerts(/No se pudo cargar. El servidor tuvo un problema/);
      await quiet();
      await page.unroute(`${API}/${collection}`);
      await button("Volver a cargar").click();
      await page.getByRole("alert").waitFor({ state: "detached" });
    }

    // An edit form starts from what is stored now, even when an older copy is at
    // hand.
    await page.goto(`${origin}${home}/activos/${created.id}`);
    await link("Editar").waitFor();
    await quiet();
    await db.asset.update({
      where: { id: created.id },
      data: { brand: "Cambiada aparte" },
    });
    await link("Editar").click();
    await label("Marca").waitFor();
    assert.equal(await label("Marca").inputValue(), "Cambiada aparte");

    // Reading again while the form is open changes neither what it shows nor
    // what it is measured against: another person's change survives the save.
    await quiet();
    await db.asset.update({
      where: { id: created.id },
      data: { brand: "De otra persona" },
    });
    await ui.comeBack();
    await quiet();
    await label("Modelo").fill("M-9");
    const own = page.waitForRequest((request) => request.method() === "PATCH");
    await save().click();
    assert.deepEqual((await own).postDataJSON(), { model: "M-9" });
    await notice("Activo guardado.");
    assert.equal((await assetCoded(station, "BX-04")).brand, "De otra persona");

    // The role changes while a form is open.
    const editing = `${home}/activos/${created.id}/editar`;
    await page.goto(`${origin}${editing}`);
    await label("Nombre").fill("Cambio sin permiso");
    await quiet();
    await roleIs(keeper, station, "Consulta");
    await save().click();
    await alerts(/No se guardó: su cuenta no tiene permiso/);
    await alerts(NO_LONGER);
    await says("Consulta");
    assert.equal(await label("Nombre").inputValue(), "Cambio sin permiso");
    assert.equal(await save().getAttribute("aria-disabled"), "true");
    assert.equal((await assetCoded(station, "BX-04")).name, "Pitón regulable");
    await link("Activos").click();
    await row("BX-04").waitFor();
    await none(link("Nuevo activo"));
    await page.goto(`${origin}${editing}`);
    await alerts(NOT_ALLOWED);
    await none(save(), label("Nombre"));
    await roleIs(keeper, station, "EncargadoMaterial");

    // The session ends while a form is open.
    await page.goto(`${origin}${editing}`);
    await label("Nombre").fill("Cambio sin sesión");
    await endSessions(keeper);
    await save().click();
    await at("/ingresar");
    await says(ENDED);
    await absent("BX-04", station.name, "Cambio sin sesión");
    await page.goBack();
    await at("/ingresar");
    await absent("BX-04", station.name);
    assert.equal((await assetCoded(station, "BX-04")).name, "Pitón regulable");

    // A save that answers after another account signed in shows nothing of it.
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await link("Nuevo activo").click();
    await label("Código").fill("TARDE-1");
    await label("Nombre").fill("Respuesta tardía");
    await choose("Categoría", "Casco");
    await choose("Lugar", "Bodega");
    const late = await hold(`${API}/assets`, "POST");
    await save().click();
    await late.first;
    await button("Cerrar sesión").click();
    await at("/ingresar");
    await ui.signIn(several);
    await heading("Elija una organización");
    await late.release();
    await heading("Elija una organización");
    await ui.shows(keeper);
    await none(page.getByRole("alert"), page.getByText("Respuesta tardía"));

    // Another organization never shows this one's data, and the role of each
    // decides what it offers.
    const alamoHome = `/organizaciones/${alamo.id}`;
    const zorzalHome = `/organizaciones/${zorzal.id}`;
    const open = async (organization) => {
      await link("Cambiar de organización").click();
      await page.getByRole("link", { name: organization.name }).click();
      await ui.inside(organization.name);
    };
    await page.getByRole("link", { name: alamo.name }).click();
    await at(alamoHome);
    await row("ALAMO-01").waitFor();
    await absent("ZORZAL-01", "BX-04");
    await open(zorzal);
    await row("ZORZAL-01").waitFor();
    await absent("ALAMO-01", "Bodega del Álamo");
    await says("Consulta");
    await none(link("Nuevo activo"));
    await row("ZORZAL-01").getByRole("link").click();
    await heading(zorzalAsset.name);
    await none(link("Editar"));
    await link("Categorías").click();
    await inGroup("EPP y ERA", "Casco").waitFor();
    await none(
      link("Nueva categoría"),
      page.getByRole("link", { name: /^Editar/ }),
    );
    await link("Lugares").click();
    await says("Bodega del Zorzal");
    await absent("Bodega del Álamo");
    await none(
      link("Nuevo lugar"),
      page.getByRole("link", { name: /^(Editar|Agregar)/ }),
    );
    const casco = await category(zorzal, "Casco");
    for (const route of [
      "activos/nuevo",
      `activos/${zorzalAsset.id}/editar`,
      "categorias/nueva",
      `categorias/${casco.id}/editar`,
      "lugares/nuevo",
      `lugares/${zorzalPlace.id}/editar`,
    ]) {
      await page.goto(`${origin}${zorzalHome}/${route}`);
      await alerts(NOT_ALLOWED);
      await none(save(), label("Nombre"));
    }
    await page.goto(`${origin}${zorzalHome}/activos/${alamoAsset.id}`);
    await alerts("No se encontró el activo.");
    await absent("ALAMO-01");

    // A list that answers after the organization changed stays in its place.
    await link("Activos").click();
    const slow = await hold(
      `**/api/v1/organizations/${alamo.id}/assets`,
      "GET",
    );
    await page.goto(`${origin}/organizaciones`);
    await page.getByRole("link", { name: alamo.name }).click();
    await slow.first;
    await says("Cargando…");
    await open(zorzal);
    await slow.release();
    await row("ZORZAL-01").waitFor();
    await absent("ALAMO-01");

    // And a save that answers after the organization changed leads nowhere.
    await open(alamo);
    await link("Nuevo activo").click();
    await label("Código").fill("ALAMO-02");
    await label("Nombre").fill("Segundo del Álamo");
    await choose("Categoría", "Casco");
    await choose("Lugar", "Bodega del Álamo");
    const moved = await hold(
      `**/api/v1/organizations/${alamo.id}/assets`,
      "POST",
    );
    await save().click();
    await moved.first;
    await open(zorzal);
    await moved.release();
    await at(zorzalHome);
    await row("ZORZAL-01").waitFor();
    await absent("ALAMO-02", "Segundo del Álamo");
    assert.equal(await assetsOf(alamo), 2);
    await open(alamo);
    await row("ALAMO-02").waitFor();
    await absent("ZORZAL-01");

    // What was typed in one organization's form never reaches another's, going
    // from one address to the other.
    await roleIs(several, zorzal, "Administrador");
    await page.goto(`${origin}${alamoHome}/categorias/nueva`);
    await label("Nombre").fill("Escrito en el Álamo");
    await ui.visit(`${zorzalHome}/categorias/nueva`);
    await page.getByRole("banner").getByText(zorzal.name).waitFor();
    await label("Nombre").waitFor();
    assert.equal(await label("Nombre").inputValue(), "");
    await page.goto(`${origin}${alamoHome}`);
    await ui.inside(alamo.name);

    // Removed from an organization while looking at it: nothing of it stays.
    await quiet();
    await db.user.delete({
      where: {
        organizationId_accountId: {
          organizationId: alamo.id,
          accountId: several.id,
        },
      },
    });
    await ui.comeBack();
    await alerts(NO_ACCESS);
    await absent("ALAMO-01", "ALAMO-02", alamo.name);

    // Another window of this browser changes who is signed in. A window that
    // stays in view is not told, so each save asks first.
    const relief = await person([]);
    await db.user.create({
      data: {
        organizationId: station.id,
        accountId: relief.id,
        role: "EncargadoMaterial",
      },
    });
    await button("Cerrar sesión").click();
    await at("/ingresar");
    await ui.signIn(keeper);
    await ui.inside(station.name);
    const other = await newPage();
    const second = onPage(() => other, origin);
    await other.goto(`${origin}${home}`);
    await second.inside(station.name);
    const takeOver = async (who) => {
      await second.button("Cerrar sesión").click();
      await second.at("/ingresar");
      await second.signIn(who);
      await second.inside(station.name);
    };
    const typed = "A nombre de quien no fue";
    const form = `${origin}${home}/categorias/nueva`;
    const writes = () => sent("POST");
    await page.goto(form);
    await choose("Grupo", "EPP y ERA");
    await label("Nombre").fill(typed);
    await quiet();
    const before = writes();

    // Who is signed in cannot be asked: nothing is sent, and nothing is lost.
    await page.route("**/api/v1/session", (route) =>
      route.fulfill({ status: 503, body: "" }),
    );
    await save().click();
    await alerts(/^No se guardó\. El servidor tuvo un problema/);
    assert.equal(await label("Nombre").inputValue(), typed);
    assert.equal(writes(), before);
    await page.unroute("**/api/v1/session");

    await takeOver(relief);
    await save().click();
    await alerts(/ahora usa la sesión de otra cuenta/);
    await says(relief.email);
    await absent(keeper.email);
    assert.equal(await label("Nombre").inputValue(), "");
    assert.equal(writes(), before);
    assert.equal(await category(station, typed), null);
    await fits();
    // The warning belongs to the screen it happened on.
    await link("Lugares").click();
    await heading("Lugares");
    await none(page.getByRole("alert"));

    // Coming back to a window tells too, and takes what was typed with it.
    await page.goto(form);
    await label("Nombre").fill(typed);
    await quiet();
    await takeOver(keeper);
    await ui.comeBack();
    await alerts(/ahora usa la sesión de otra cuenta/);
    await says(keeper.email);
    assert.equal(await label("Nombre").inputValue(), "");
    assert.equal(writes(), before);
    await other.close();

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the inventory screens in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
