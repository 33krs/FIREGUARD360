if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The inventory import over HTTP, against the database: who may use it, what a
// review answers without writing, that nothing is written when any row is
// refused, what an import stores and records, that it reaches only its own
// organization, a file of 1,000 rows, its retry, and the changes that arrive
// between a review and an import.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const {
  answers,
  auditOf,
  newMember,
  whileLocked,
  withApp,
  withTrigger,
} = require("./inventory-http.cjs");
const {
  row: sheetRow,
  text: cell,
  workbook: handWritten,
} = require("./import-files.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const api = createRequire(path.join(root, "package.json"));
const writeExcelFile = api("write-excel-file/node").default;
const readXlsxFile = api("read-excel-file/node").default;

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
const REFUSED = "The file has rows that cannot be imported";
const BOUNDARY = "probe-boundary";
const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`;
const BAY = "Cuartel Central > Sala de Máquinas";

const form = (bytes, field = "file") =>
  Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${field}"; filename="inventario.xlsx"\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ]);

/** A workbook with the fifteen columns and those rows, each by column name. */
const workbook = (rows) =>
  writeExcelFile([
    COLUMNS,
    ...rows.map((row) => COLUMNS.map((column) => row[column] ?? null)),
  ]).toBuffer();

const row = (codigo, fields = {}) => ({
  codigo,
  nombre: `Activo ${codigo}`,
  categoria: "Herramientas",
  ubicacion: BAY,
  estado: "OPERATIVO",
  ...fields,
});
const inside = (codigo, contenedor_codigo, fields = {}) =>
  row(codigo, { ubicacion: null, contenedor_codigo, ...fields });
const error = (at, column, reason) => ({ row: at, column, reason });

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name, own) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      const category = (group, label) =>
        added("category", {
          group,
          name: label,
          nameKey: label.toLowerCase(),
        });
      const place = (label, parentId = null) =>
        added("place", { name: label, nameKey: label.toLowerCase(), parentId });
      const person = (label, rut, active = true) =>
        added("person", {
          name: label,
          nameKey: label.toLowerCase(),
          rut,
          active,
        });
      return { id, added, category, place, person, ...own };
    };

    const ours = await newOrganization("import");
    ours.tools = await ours.category("MaterialMenor", "Herramientas");
    ours.trucks = await ours.category("MaterialMayor", "Carro bomba");
    const central = await ours.place("Cuartel Central");
    ours.bay = await ours.place("Sala de Máquinas", central);
    ours.ana = await ours.person("Ana Rojas", "12345678-5");
    await ours.person("Carlos Pérez", "11111111-1", false);

    // Another organization, with names, a person and a cart of its own.
    const theirs = await newOrganization("import-other");
    await theirs.category("MaterialMenor", "Ajena");
    const theirTrucks = await theirs.category("MaterialMayor", "Carro bomba");
    const theirPlace = await theirs.place("Cuartel Ajeno");
    await theirs.person("Pedro Ajeno", "76123451-K");

    const admin = await newMember(db, ours.id, "Administrador");
    const keeper = await newMember(db, ours.id, "EncargadoMaterial");
    const operator = await newMember(db, ours.id, "Operador");
    const reader = await newMember(db, ours.id, "Consulta");
    const stranger = await newMember(db, theirs.id, "Administrador");

    // Inviting is one of the writes below; nothing is sent without SMTP.
    process.env.INVITATION_OUTBOX_ENCRYPTION_KEY =
      randomBytes(32).toString("base64");
    await withApp(async (call) => {
      const send = (method, route, who, options = {}) =>
        call(method, `/organizations/${ours.id}/${route}`, {
          cookie: who?.cookie,
          ...options,
        });
      const upload = (route, bytes, who = keeper, options = {}) =>
        send("POST", route, who, {
          raw: form(bytes),
          type: MULTIPART,
          ...options,
        });
      const review = async (rows, who) =>
        answers(await upload("imports/review", await workbook(rows), who), 200);
      const importing = async (rows, who) =>
        upload("imports", await workbook(rows), who);

      const create = async (organization, who, code, fields) =>
        (
          await answers(
            await call("POST", `/organizations/${organization}/assets`, {
              cookie: who.cookie,
              body: {
                code,
                name: `Activo ${code}`,
                state: "OPERATIVO",
                ...fields,
              },
            }),
            201,
          )
        ).asset;
      const oldCart = await create(ours.id, keeper, "B-1", {
        categoryId: ours.trucks,
        placeId: ours.bay,
      });
      await create(ours.id, keeper, "EXISTE-1", {
        categoryId: ours.tools,
        placeId: ours.bay,
      });
      const deleted = await create(ours.id, keeper, "BORRADO-1", {
        categoryId: ours.tools,
        placeId: ours.bay,
      });
      await answers(await send("DELETE", `assets/${deleted.id}`, keeper), 200);
      await create(theirs.id, stranger, "AJENO-CARRO", {
        categoryId: theirTrucks,
        placeId: theirPlace,
      });

      const state = async () => ({
        assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
        movements: await db.movement.findMany({ orderBy: { id: "asc" } }),
        assignments: await db.assignment.findMany({ orderBy: { id: "asc" } }),
        events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
      });
      const nothingChanged = async (use) => {
        const before = await state();
        await use();
        assert.deepEqual(await state(), before);
      };

      // --- S3.2, S4.2, S4.3: who may, and the template.
      const good = await workbook([row("P-1")]);
      await nothingChanged(async () => {
        for (const who of [reader, operator, null]) {
          await answers(await send("GET", "imports/template", who), 403);
          await answers(await upload("imports/review", good, who), 403);
          await answers(await upload("imports", good, who), 403);
        }
        await answers(await send("GET", "imports/template", stranger), 404);
        for (const route of ["imports/review", "imports"]) {
          await answers(await upload(route, good, stranger), 404);
          for (const origin of [null, "https://evil.example.test"])
            await answers(await upload(route, good, keeper, { origin }), 403);
          await answers(await send("POST", route, keeper, { body: {} }), 415);
          await answers(
            await upload(route, good, keeper, { raw: form(good, "otro") }),
            400,
            "Invalid request",
          );
          await answers(
            await upload(route, Buffer.alloc(2 * 1024 * 1024 + 1)),
            413,
            "The file is larger than 2 MB",
          );
          assert.deepEqual(
            await answers(
              await upload(route, Buffer.from("codigo,nombre\n")),
              400,
            ),
            { message: "The file cannot be imported", reason: "unreadable" },
          );
        }
      });
      for (const who of [admin, keeper]) {
        const template = await send("GET", "imports/template", who);
        assert.equal(template.status, 200);
        assert.equal(template.headers.get("cache-control"), "no-store");
        assert.equal(
          template.headers.get("content-disposition"),
          'attachment; filename="plantilla-inventario.xlsx"',
        );
        const sheets = await readXlsxFile(
          Buffer.from(await template.arrayBuffer()),
        );
        assert.deepEqual(
          sheets.map(({ data }) => data),
          [[COLUMNS]],
        );
      }

      // --- S4.7: what another organization has is unknown here.
      const foreign = [
        row("A-1", { categoria: "Ajena" }),
        row("A-2", { ubicacion: "Cuartel Ajeno" }),
        row("A-3", { asignado_a_rut: "76.123.451-K" }),
        inside("A-4", "AJENO-CARRO"),
        // A code another organization holds is free here.
        row("AJENO-CARRO"),
      ];
      const foreignErrors = [
        error(2, "categoria", "unknown_category"),
        error(3, "ubicacion", "unknown_place"),
        error(4, "asignado_a_rut", "unknown_person"),
        error(5, "contenedor_codigo", "not_a_cart"),
      ];
      // The last row has that code, so within the file it names a tool.
      assert.deepEqual((await review(foreign)).errors, foreignErrors);
      assert.deepEqual((await review(foreign.slice(0, 4))).errors, [
        ...foreignErrors.slice(0, 3),
        error(5, "contenedor_codigo", "unknown_cart"),
      ]);

      // --- S3.3-S3.9, S4.4: every error, and nothing written.
      const faulty = [
        row("existe-1"),
        row("N-1"),
        row("n-1", { estado: "DE_BAJA" }),
        row("BORRADO-1"),
        inside("N-2", "EXISTE-1"),
        row("N-3", { asignado_a_rut: "11.111.111-1" }),
        row("N-4", { contenedor_codigo: "b-1" }),
        row("N-5", { costo_clp: 10, valor_residual_clp: 11 }),
      ];
      const faults = [
        error(2, "codigo", "code_taken"),
        error(4, "codigo", "code_repeated"),
        error(4, "estado", "decommissioned"),
        error(6, "contenedor_codigo", "not_a_cart"),
        error(7, "asignado_a_rut", "inactive_person"),
        error(8, "contenedor_codigo", "two_locations"),
        error(9, "valor_residual_clp", "invalid"),
      ];
      await nothingChanged(async () => {
        assert.deepEqual(await review(faulty), {
          summary: { assets: 2, assignments: 0, inCarts: 0 },
          errors: faults,
        });
        assert.deepEqual(await answers(await importing(faulty), 409), {
          message: REFUSED,
          errors: faults,
        });
      });

      // --- S3.6, S3.7, S4.9: a clean file is stored and recorded.
      const clean = [
        inside("H-1", "carro-9", {
          marca: "Elkhart",
          modelo: "Chief",
          numero_serie: "SN-1",
          fecha_adquisicion: "01/03/2020",
          costo_clp: "150000",
          vida_util_meses: 120,
          valor_residual_clp: 1000,
          fecha_vencimiento: {
            value: new Date("2030-12-31T00:00:00.000Z"),
            type: Date,
            format: "dd/mm/yyyy",
          },
          asignado_a_rut: "12.345.678-5",
        }),
        row("CARRO-9", {
          nombre: "Carro nuevo",
          categoria: "CARRO BOMBA",
          ubicacion: "cuartel central >  sala de máquinas",
          estado: "EN_MANTENCION",
        }),
        inside("H-2", "b-1"),
        row("BORRADO-1", { asignado_a_rut: "12345678-5" }),
      ];
      const expected = { assets: 4, assignments: 2, inCarts: 2 };
      await nothingChanged(async () =>
        assert.deepEqual(await review(clean), {
          summary: expected,
          errors: [],
        }),
      );
      assert.deepEqual(await answers(await importing(clean), 201), {
        summary: expected,
      });
      const stored = async (code) => {
        const found = await db.asset.findFirstOrThrow({
          where: { organizationId: ours.id, code, deletedAt: null },
        });
        return found;
      };
      const [tool, cart, second, reused] = [
        await stored("H-1"),
        await stored("CARRO-9"),
        await stored("H-2"),
        await stored("BORRADO-1"),
      ];
      assert.equal(tool.containerId, cart.id);
      assert.equal(tool.placeId, null);
      assert.equal(cart.placeId, ours.bay);
      assert.equal(cart.categoryId, ours.trucks);
      assert.equal(cart.state, "EN_MANTENCION");
      // An asset that arrives in maintenance has the order that says why, and
      // the ones that arrive in operation have none.
      const orders = await db.workOrder.findMany({
        where: { organizationId: ours.id },
      });
      assert.deepEqual(
        orders.map(({ assetId, kind, status, reason }) => [
          assetId,
          kind,
          status,
          reason,
        ]),
        [[cart.id, "CORRECTIVA", "ABIERTA", "Activo registrado en mantención"]],
      );
      assert.equal(
        await db.auditEvent.count({
          where: { entityId: orders[0].id, action: "work_order.opened" },
        }),
        1,
      );
      assert.equal(second.containerId, oldCart.id);
      assert.notEqual(reused.id, deleted.id);
      assert.deepEqual(
        [
          tool.brand,
          tool.model,
          tool.serialNumber,
          tool.acquisitionDate.toISOString().slice(0, 10),
          tool.expiryDate.toISOString().slice(0, 10),
          tool.cost,
          tool.usefulLifeMonths,
          tool.residualValue,
        ],
        [
          "Elkhart",
          "Chief",
          "SN-1",
          "2020-03-01",
          "2030-12-31",
          150000n,
          120,
          1000n,
        ],
      );
      assert.equal(tool.searchKey, "h-1 activo h-1 sn-1");
      const tokens = [tool, cart, second, reused].map((one) => one.qrToken);
      assert.equal(new Set(tokens).size, 4);
      for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{22}$/);
      for (const asset of [tool, reused]) {
        const assignment = await db.assignment.findFirstOrThrow({
          where: { assetId: asset.id },
        });
        assert.equal(assignment.personId, ours.ana);
        assert.equal(assignment.closedById, null);
        assert.equal(assignment.dueOn, null);
        const movement = await db.movement.findUniqueOrThrow({
          where: { id: assignment.openedById },
        });
        assert.equal(movement.kind, "ASIGNACION");
        assert.equal(movement.actorAccountId, keeper.id);
        assert.deepEqual(await auditOf(db, movement.id), [
          {
            organizationId: ours.id,
            actorAccountId: keeper.id,
            action: "movement.assigned",
            entityType: "Movement",
            before: null,
            after: { assetId: asset.id, personId: ours.ana, dueOn: null },
          },
        ]);
      }
      for (const asset of [tool, cart, second, reused]) {
        const [created, ...more] = await auditOf(db, asset.id);
        assert.equal(more.length, 0);
        assert.equal(created.action, "asset.created");
        assert.equal(created.actorAccountId, keeper.id);
        assert.equal(created.after.code, asset.code);
        assert.doesNotMatch(JSON.stringify(created), /Ana Rojas|12345678/);
      }

      // --- S4.9: what fails midway leaves nothing.
      await nothingChanged(() =>
        withTrigger(
          db,
          { table: "Assignment", body: "RAISE EXCEPTION 'injected';" },
          async () =>
            answers(
              await importing([
                row("F-1"),
                row("F-2", { asignado_a_rut: "12345678-5" }),
              ]),
              500,
            ),
        ),
      );

      // --- S3.11: a change between the review and the import is caught.
      const later = [row("T-1"), row("T-2")];
      assert.deepEqual((await review(later)).errors, []);
      await create(ours.id, keeper, "t-2", {
        categoryId: ours.tools,
        placeId: ours.bay,
      });
      await nothingChanged(async () =>
        assert.deepEqual((await answers(await importing(later), 409)).errors, [
          error(3, "codigo", "code_taken"),
        ]),
      );
      // The same file twice at once: one imports it, the other finds it done.
      const twice = [row("D-1"), row("D-2")];
      const both = await Promise.all([
        importing(twice, keeper),
        importing(twice, admin),
      ]);
      assert.deepEqual(both.map(({ status }) => status).sort(), [201, 409]);
      assert.equal(
        await db.asset.count({
          where: { organizationId: ours.id, codeKey: { in: ["d-1", "d-2"] } },
        }),
        2,
      );
      // Whoever stops managing inventory while the file waits imports nothing.
      const demoted = await newMember(db, ours.id, "EncargadoMaterial");
      const assets = await db.asset.count();
      const file = await workbook([row("R-1")]);
      const answered = await whileLocked(
        db,
        ours.id,
        (tx) =>
          tx.user.updateMany({
            where: { accountId: demoted.id },
            data: { role: "Consulta" },
          }),
        () => upload("imports", file, demoted),
      );
      await answers(answered, 403);
      assert.equal(await db.asset.count(), assets);

      // A large import holds the organization for longer than the 5 s a
      // transaction is given unless it asks for more: what else waits for it
      // meanwhile is not lost.
      const spare = await newMember(db, ours.id, "Consulta");
      const { id: spareId } = await db.user.findFirstOrThrow({
        where: { accountId: spare.id },
      });
      const writes = [
        ["POST", "categories", { group: "MaterialMenor", name: "Después" }],
        ["POST", "places", { name: "Después" }],
        ["POST", "people", { name: "Después", rut: "9.876.543-3" }],
        ["PATCH", `members/${spareId}`, { role: "Operador" }],
        [
          "POST",
          "invitations",
          { email: "despues@example.test", role: "Consulta" },
        ],
      ];
      const waited = await whileLocked(
        db,
        ours.id,
        () => sleep(5500),
        () =>
          Promise.all(
            writes.map(([method, route, body]) =>
              send(method, route, admin, { body }),
            ),
          ),
      );
      assert.deepEqual(
        waited.map(({ status }) => status),
        [201, 201, 201, 200, 202],
      );

      // --- A cell with no value to read, or one the database refuses, is an
      // error of its row: nothing is stored without it, and nothing breaks.
      const lost = (ref) => `<c r="${ref}" t="e"><f>NA()</f><v>#N/A</v></c>`;
      const unread = handWritten(
        sheetRow(
          1,
          ...COLUMNS.map((name, at) => cell(`${LETTERS[at]}1`, name)),
        ) +
          sheetRow(
            2,
            cell("A2", "E-1"),
            cell("B2", "Hacha"),
            cell("C2", "Herramientas"),
            cell("D2", BAY),
            lost("E2"),
            cell("H2", "OPERATIVO"),
            lost("N2"),
          ),
      );
      const unreadErrors = [
        error(2, "marca", "invalid"),
        error(2, "asignado_a_rut", "invalid"),
      ];
      const nul = [
        row("a_x0000_b", { nombre: "Hacha" }),
        inside("Z-1", "a_x0000_b"),
        row("Z-2", { nombre: "a_x0000_b", categoria: "a_x0000_b" }),
      ];
      const nulErrors = [
        error(2, "codigo", "invalid"),
        error(3, "contenedor_codigo", "invalid"),
        error(4, "nombre", "invalid"),
        error(4, "categoria", "invalid"),
      ];
      await nothingChanged(async () => {
        for (const [file, errors] of [
          [unread, unreadErrors],
          [await workbook(nul), nulErrors],
        ]) {
          const reviewed = await answers(
            await upload("imports/review", file),
            200,
          );
          assert.deepEqual(reviewed.errors, errors);
          const refused = await answers(await upload("imports", file), 409);
          assert.deepEqual(refused.errors, errors);
        }
      });

      // --- S3.10, S4.9: 1,000 rows, and the retry of what is done.
      const many = Array.from({ length: 1000 }, (_, at) => {
        if (at < 10)
          return row(`MIL-CARRO-${at}`, { categoria: "Carro bomba" });
        return inside(`MIL-${at}`, `MIL-CARRO-${at % 10}`, {
          asignado_a_rut: "12345678-5",
        });
      });
      const total = { assets: 1000, assignments: 990, inCarts: 990 };
      assert.deepEqual(await review(many), { summary: total, errors: [] });
      const started = Date.now();
      assert.deepEqual(await answers(await importing(many), 201), {
        summary: total,
      });
      const took = Date.now() - started;
      console.log(`Imported 1,000 rows and 990 assignments in ${took} ms`);
      assert.ok(took < 30_000, `${took} ms is not well within 60 s`);
      assert.equal(
        await db.asset.count({
          where: { organizationId: ours.id, code: { startsWith: "MIL-" } },
        }),
        1000,
      );
      assert.equal(
        await db.assignment.count({ where: { organizationId: ours.id } }),
        992,
      );
      await nothingChanged(async () => {
        const retried = await answers(await importing(many), 409);
        assert.deepEqual(
          retried.errors,
          many.map((_, at) => error(at + 2, "codigo", "code_taken")),
        );
      });
    });
    console.log("PASS inventory import");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((failure) => {
  console.error(failure);
  process.exitCode = 1;
});
