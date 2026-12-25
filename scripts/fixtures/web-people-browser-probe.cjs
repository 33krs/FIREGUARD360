if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The people of an organization end to end: the list and its search, a new
// person, an edit, and what each role is offered, in the real API, the real
// Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const NONE = "Ninguna persona coincide con la búsqueda.";
const EMPTY = "Todavía no hay personas registradas.";
const SAVED = "Persona guardada.";
const UNCHANGED = "No había cambios que guardar.";
const RUT_TAKEN = "Ya hay una persona con ese RUT.";
const BAD_RUT =
  "El RUT no es válido. Escríbalo con su guion y su dígito verificador, por ejemplo 12.345.678-5.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const admin = await person([["Cuartel (personas)", "Administrador"]]);
    const [station] = admin.organizations;
    const [elsewhere] = (
      await person([["Otro cuartel (personas)", "Administrador"]])
    ).organizations;
    const member = async (role) => {
      const account = await person([]);
      await db.user.create({
        data: { organizationId: station.id, accountId: account.id, role },
      });
      return account;
    };
    const keeper = await member("EncargadoMaterial");
    const reader = await member("Consulta");
    const memberOf = (account) =>
      db.user.findFirstOrThrow({
        where: { organizationId: station.id, accountId: account.id },
      });
    const personNamed = (name, organizationId = station.id) =>
      db.person.findFirstOrThrow({ where: { organizationId, name } });
    const people = (organizationId = station.id) =>
      db.person.count({ where: { organizationId } });

    web = await startWeb(db);
    const { origin, asked, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const list = `${home}/personas`;

    const notice = (text) =>
      page.getByRole("status").filter({ hasText: text }).waitFor();
    const none = async (...locators) => {
      for (const locator of locators)
        assert.equal(await locator.count(), 0, `${page.url()} ${locator}`);
    };
    const takesFocus = async (locator) => {
      const element = await locator.elementHandle();
      await page.waitForFunction(
        (target) => target === globalThis.document.activeElement,
        element,
      );
    };
    const sent = (verb, what) =>
      asked.filter((line) =>
        line.startsWith(`${verb} /api/v1/organizations/${station.id}/${what}`),
      ).length;
    const options = (name) => label(name).locator("option").allTextContents();
    const choose = (name, option) =>
      label(name).selectOption({ label: option });
    const chosen = (name) =>
      label(name).evaluate((select) => select.selectedOptions[0].label);
    /** Who the list shows, in its order, by the link that edits each. */
    const shown = async () =>
      (
        await page.getByRole("link", { name: /^Editar / }).allTextContents()
      ).map((text) => text.replace(/^Editar /, ""));
    const search = (text) => label("Buscar").fill(text);
    /** The list follows what was typed once the router has moved: wait for it. */
    const showing = async (...names) => {
      for (let tries = 0; tries < 100; tries++) {
        if (JSON.stringify(await shown()) === JSON.stringify(names)) return;
        await delay(50);
      }
      assert.deepEqual(await shown(), names);
    };
    const open = async (route) => {
      await page.goto(`${origin}${route}`);
      await quiet();
    };
    const signOut = async () => {
      await button("Cerrar sesión").click();
      await at("/ingresar");
    };
    const adminLabel = `${admin.email} (Administrador)`;
    const keeperLabel = `${keeper.email} (Encargado de material)`;
    const readerLabel = `${reader.email} (Consulta)`;

    // --- The section, empty: reached from the inventory, nothing registered.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(admin);
    await ui.inside(station.name);
    await link("Personas").click();
    await at(list);
    await heading("Personas");
    await says(EMPTY);
    await none(link(/^Editar /));
    await fits();

    // --- A new person: what is wrong is said before anything is sent, and the
    // first field at fault has the focus.
    await link("Nueva persona").click();
    await heading("Nueva persona");
    await at(`${home}/personas/nueva`);
    // The form is there once the members have been read.
    await label("Cuenta vinculada").waitFor();
    assert.deepEqual(
      (await options("Cuenta vinculada")).sort(),
      ["Sin vincular", adminLabel, keeperLabel, readerLabel].sort(),
    );
    await none(label("Activa"));
    await fits();
    await button("Guardar").click();
    await says("Escriba el nombre.");
    await says("Escriba el RUT.");
    await alerts("No se guardó. Revise los campos marcados.");
    await takesFocus(label("Nombre"));
    await label("Nombre").fill("Ana Pérez");
    await label("RUT").fill("12345678");
    await button("Guardar").click();
    await says(BAD_RUT);
    await takesFocus(label("RUT"));
    await label("RUT").fill("12.345.678-4");
    await button("Guardar").click();
    await says(BAD_RUT);
    assert.equal(sent("POST", "people"), 0);

    // The RUT is stored as the API holds it, however it was written.
    await label("RUT").fill(" 12.345.678-5 ");
    await choose("Cuenta vinculada", keeperLabel);
    await button("Guardar").click();
    await at(list);
    await notice(SAVED);
    await says("12.345.678-5");
    const ana = await personNamed("Ana Pérez");
    assert.equal(ana.rut, "12345678-5");
    assert.equal(ana.active, true);
    assert.equal(ana.userId, (await memberOf(keeper)).id);
    assert.deepEqual(await shown(), ["Ana Pérez"]);

    // The same RUT, written another way, is refused beside the field, and what
    // was typed stays.
    await link("Nueva persona").click();
    await label("Nombre").fill("Otra Ana");
    await label("RUT").fill("12345678-5");
    await button("Guardar").click();
    await says(RUT_TAKEN);
    await takesFocus(label("RUT"));
    assert.equal(await label("Nombre").inputValue(), "Otra Ana");
    assert.equal(await people(), 1);
    // A member linked to a person cannot be chosen for another.
    const linked = page.getByRole("option", { name: new RegExp(keeper.email) });
    assert.equal(await linked.isDisabled(), true);
    assert.match(await linked.textContent(), /ya vinculada/);
    await link("Cancelar").click();
    await at(list);

    // --- The search: by name or by RUT, ignoring case, accents and dots, and
    // kept in the address.
    await db.person.createMany({
      data: [
        {
          organizationId: station.id,
          name: "José Núñez",
          nameKey: "jose nunez",
          rut: "6000000-K",
          active: false,
        },
        {
          organizationId: station.id,
          name: "Kevin Soto",
          nameKey: "kevin soto",
          rut: "7654321-6",
        },
      ],
    });
    // Another organization's people are never listed here, or editable.
    const stranger = await db.person.create({
      data: {
        organizationId: elsewhere.id,
        name: "Persona ajena",
        nameKey: "persona ajena",
        rut: "11111111-1",
      },
    });
    await open(list);
    await says("3 personas");
    assert.deepEqual(await shown(), ["Ana Pérez", "José Núñez", "Kevin Soto"]);
    await none(page.getByText("Persona ajena"));
    await page
      .locator("li")
      .filter({ hasText: "José Núñez" })
      .getByText("Inactiva", { exact: true })
      .waitFor();
    await none(
      page
        .locator("li")
        .filter({ hasText: "Ana Pérez" })
        .getByText("Inactiva", { exact: true }),
    );
    await search("JOSE nunez");
    await at(`${list}?q=JOSE+nunez`);
    await says("1 persona");
    assert.deepEqual(await shown(), ["José Núñez"]);
    await search("6.000.000-k");
    await showing("José Núñez");
    await search("12345678");
    await showing("Ana Pérez");
    await search("kevin");
    await showing("Kevin Soto");
    await search("zzz");
    await says(NONE);
    assert.deepEqual(await shown(), []);
    // A reload keeps the search; clearing it shows everyone again.
    await page.reload();
    assert.equal(await label("Buscar").inputValue(), "zzz");
    await says(NONE);
    await search("");
    await at(list);
    await says("3 personas");
    // Typing in the search sends nothing to the API.
    const before = asked.length;
    await search("ana");
    await quiet();
    assert.deepEqual(asked.slice(before), []);
    await search("");
    await fits();

    // --- An edit: the form opens as the list shows the person.
    await link("Editar Ana Pérez").click();
    await heading("Editar persona");
    assert.equal(await label("Nombre").inputValue(), "Ana Pérez");
    assert.equal(await label("RUT").inputValue(), "12.345.678-5");
    assert.equal(await label("Activa").isChecked(), true);
    assert.equal(await chosen("Cuenta vinculada"), keeperLabel);
    await button("Guardar").click();
    await at(list);
    await notice(UNCHANGED);
    assert.equal(sent("PATCH", "people"), 0);

    await link("Editar Ana Pérez").click();
    await label("Nombre").fill("Ana María Pérez");
    await label("Activa").uncheck();
    await button("Guardar").click();
    await at(list);
    await notice(SAVED);
    await page
      .locator("li")
      .filter({ hasText: "Ana María Pérez" })
      .getByText("Inactiva", { exact: true })
      .waitFor();
    const renamed = await db.person.findUniqueOrThrow({
      where: { id: ana.id },
    });
    assert.deepEqual(
      [renamed.name, renamed.nameKey, renamed.rut, renamed.active],
      ["Ana María Pérez", "ana maría pérez", "12345678-5", false],
    );
    assert.equal(renamed.userId, ana.userId);
    assert.equal(sent("PATCH", "people"), 1);

    // A RUT held by another person is refused, and nothing changes.
    await link("Editar Ana María Pérez").click();
    await label("RUT").fill("7.654.321-6");
    await button("Guardar").click();
    await says(RUT_TAKEN);
    assert.equal(
      (await db.person.findUniqueOrThrow({ where: { id: ana.id } })).rut,
      "12345678-5",
    );

    // Unlinking, and making the person active again.
    await label("RUT").fill("12.345.678-5");
    await choose("Cuenta vinculada", "Sin vincular");
    await label("Activa").check();
    await button("Guardar").click();
    await at(list);
    await notice(SAVED);
    const unlinked = await db.person.findUniqueOrThrow({
      where: { id: ana.id },
    });
    assert.deepEqual([unlinked.userId, unlinked.active], [null, true]);

    // A person who does not exist here, or is another organization's, is not
    // found, and neither is shown.
    for (const id of [randomUUID(), stranger.id]) {
      await open(`${list}/${id}/editar`);
      await heading("Persona no encontrada");
      await link("Volver a Personas").click();
      await at(list);
    }
    await none(page.getByText("Persona ajena"));

    // --- The encargado de material changes people but cannot read the members:
    // the link is not offered, and an edit leaves it as it was.
    await db.person.update({
      where: { id: ana.id },
      data: { userId: (await memberOf(keeper)).id },
    });
    await signOut();
    await ui.signIn(keeper);
    await ui.inside(station.name);
    const membersAsked = () => sent("GET", "members");
    const membersBefore = membersAsked();
    await link("Personas").click();
    await at(list);
    await link("Nueva persona").click();
    await heading("Nueva persona");
    await label("Nombre").waitFor();
    await none(label("Cuenta vinculada"));
    await label("Nombre").fill("Luis Díaz");
    await label("RUT").fill("9.999.999-3");
    await button("Guardar").click();
    await at(list);
    await notice(SAVED);
    const luis = await personNamed("Luis Díaz");
    assert.deepEqual([luis.rut, luis.userId], ["9999999-3", null]);
    await link("Editar Ana María Pérez").click();
    await label("Nombre").fill("Ana P. Pérez");
    await none(label("Cuenta vinculada"));
    await button("Guardar").click();
    await at(list);
    await notice(SAVED);
    const kept = await db.person.findUniqueOrThrow({ where: { id: ana.id } });
    assert.deepEqual(
      [kept.name, kept.userId],
      ["Ana P. Pérez", (await memberOf(keeper)).id],
    );
    assert.equal(membersAsked(), membersBefore);

    // --- Who only reads sees the list and the search, and nothing to change.
    await signOut();
    await ui.signIn(reader);
    await ui.inside(station.name);
    await link("Personas").click();
    await at(list);
    await says("4 personas");
    await search("luis");
    await says("1 persona");
    await page.getByText("Luis Díaz").waitFor();
    await none(link("Nueva persona"), link(/^Editar /));
    await open(`${home}/personas/nueva`);
    await heading("Sin permiso");
    await none(label("Nombre"));
    await open(`${list}/${ana.id}/editar`);
    await heading("Sin permiso");
    assert.equal(await people(), 4);

    // --- Only an administrator erases a person's data, after a question, and
    // not while their account names them.
    const erasing = "Eliminar datos personales";
    await signOut();
    await ui.signIn(admin);
    await ui.inside(station.name);
    await open(`${list}/${ana.id}`);
    await says(
      "Para eliminar sus datos, primero quite el vínculo con su cuenta, desde Editar.",
    );
    await none(button(erasing));
    await open(`${list}/${luis.id}`);
    await button(erasing).click();
    await button("Cancelar").click();
    assert.equal((await personNamed("Luis Díaz")).rut, "9999999-3");
    await button(erasing).click();
    await button("Sí, eliminar los datos").click();
    await says("Sus datos personales fueron eliminados.");
    await heading("Persona eliminada");
    await says("Sin RUT");
    await none(button(erasing), link("Editar"));
    await fits();
    assert.equal(
      (await db.person.findUniqueOrThrow({ where: { id: luis.id } })).rut,
      null,
    );
    await open(`${list}/${luis.id}/editar`);
    await heading("Persona no encontrada");
    await open(list);
    await says("Persona eliminada");
    await none(link("Editar Persona eliminada"));

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the people of an organization in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
