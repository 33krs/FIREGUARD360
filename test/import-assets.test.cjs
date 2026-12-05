const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/importacion";
const names = load("common/display-name.ts");
const shared = {
  "../../../common/display-name": names,
  "../../../common/chilean-rut": load("common/chilean-rut.ts"),
};
const sheet = load(`${MODULE}/dominio/sheet.ts`);
const rowRules = load(`${MODULE}/dominio/row.ts`, {
  ...shared,
  "./sheet": sheet,
});
// The rules of the other modules are the real ones: only their domain.
const assetRules = load("modules/inventario/dominio/asset.ts", {
  "../../../common/display-name": names,
});
const cartRules = load("modules/inventario/dominio/cart.ts");
const inventoryRules = { ...assetRules, ...cartRules };
const { assignmentRefusal } = load("modules/movimientos/dominio/movement.ts");
const checks = load(`${MODULE}/aplicacion/check-rows.ts`, {
  "../../inventario": inventoryRules,
  "../../movimientos": { assignmentRefusal },
  "../dominio/row": rowRules,
});

const category = (id, name, group) => ({
  id,
  nameKey: name.toLowerCase(),
  group,
});
const place = (id, name, parentId = null) => ({
  id,
  parentId,
  nameKey: name.toLowerCase(),
});
const held = (code, record = {}) => ({
  id: `id-${code}`,
  codeKey: code.toLowerCase(),
  categoryId: "c-menor",
  state: "OPERATIVO",
  containerId: null,
  ...record,
});
const person = (id, rut, active = true) => ({ id, rut, active });

const ANA = "12345678-5";
const OLD = "11111111-1";
const existing = (assets = []) => ({
  categories: [
    category("c-menor", "Herramientas", "MaterialMenor"),
    category("c-mayor", "Carro bomba", "MaterialMayor"),
  ],
  places: [
    place("p-central", "Cuartel Central"),
    place("p-sala", "Sala de Máquinas", "p-central"),
    place("p-estante", "Estante 3", "p-sala"),
    place("p-otro", "Estante 3"),
  ],
  assets,
  people: [person("u-ana", ANA), person("u-old", OLD, false)],
});

/** A row of the sheet with what a creation needs, and what a test changes. */
const cells = (change = {}) => ({
  codigo: "BX-01",
  nombre: "Hacha",
  categoria: "Herramientas",
  ubicacion: "Cuartel Central",
  estado: "OPERATIVO",
  ...change,
});
const check = (rows, assets) => {
  const read = rows.map((one, at) =>
    rowRules.readRow({ row: at + 2, cells: one }),
  );
  return checks.checkRows(read, existing(assets));
};
/** The errors of a sheet as `row column reason`. */
const errorsOf = (rows, assets) =>
  plain(check(rows, assets).errors).map(
    ({ row, column, reason }) => `${row} ${column} ${reason}`,
  );

test("a sheet with nothing wrong says what to create and to assign", () => {
  const checked = check(
    [
      // Inside a cart that is further down the file.
      cells({
        codigo: "BX-01",
        ubicacion: null,
        contenedor_codigo: "carro-9",
      }),
      cells({
        codigo: "CARRO-9",
        categoria: "carro  BOMBA",
        ubicacion: "cuartel central >  SALA  de Máquinas > estante 3",
      }),
      cells({
        codigo: "BX-02",
        ubicacion: null,
        contenedor_codigo: " b-1 ",
        asignado_a_rut: "12.345.678-5",
        costo_clp: "1500",
        valor_residual_clp: 100,
        fecha_adquisicion: "01/03/2020",
        marca: "Elkhart",
        vida_util_meses: 12,
      }),
    ],
    [held("B-1", { categoryId: "c-mayor" })],
  );
  assert.deepEqual(plain(checked), {
    summary: { assets: 3, assignments: 1, inCarts: 2 },
    errors: [],
    assets: [
      {
        fields: {
          code: "BX-01",
          name: "Hacha",
          state: "OPERATIVO",
          categoryId: "c-menor",
        },
        cartAt: 1,
      },
      {
        fields: {
          code: "CARRO-9",
          name: "Hacha",
          state: "OPERATIVO",
          categoryId: "c-mayor",
          placeId: "p-estante",
        },
      },
      {
        fields: {
          code: "BX-02",
          name: "Hacha",
          state: "OPERATIVO",
          brand: "Elkhart",
          acquisitionDate: "2020-03-01",
          cost: 1500,
          usefulLifeMonths: 12,
          residualValue: 100,
          categoryId: "c-menor",
          containerId: "id-B-1",
        },
      },
    ],
    assignments: [{ at: 2, personId: "u-ana" }],
  });
});

test("a value a creation refuses is invalid in its column, and a blank one required", () => {
  for (const [change, expected] of [
    [{ codigo: "con espacio" }, "codigo invalid"],
    [{ codigo: "x".repeat(51) }, "codigo invalid"],
    [{ nombre: "x".repeat(101) }, "nombre invalid"],
    [{ marca: "x".repeat(101) }, "marca invalid"],
    [{ modelo: "a\tb" }, "modelo invalid"],
    [{ numero_serie: "x".repeat(101) }, "numero_serie invalid"],
    [{ estado: "Operativo" }, "estado invalid"],
    [{ estado: "DE_BAJA" }, "estado decommissioned"],
    [{ fecha_adquisicion: "31/02/2020" }, "fecha_adquisicion invalid"],
    [{ fecha_vencimiento: "2020-01-01" }, "fecha_vencimiento invalid"],
    [{ costo_clp: "1.000" }, "costo_clp invalid"],
    [{ costo_clp: 1e12 }, "costo_clp invalid"],
    [{ costo_clp: -1 }, "costo_clp invalid"],
    [{ vida_util_meses: 0 }, "vida_util_meses invalid"],
    [{ costo_clp: 5, valor_residual_clp: 6 }, "valor_residual_clp invalid"],
    [{ valor_residual_clp: 1 }, "valor_residual_clp invalid"],
    [{ costo_clp: "x", valor_residual_clp: 1 }, "costo_clp invalid"],
    [{ codigo: null }, "codigo required"],
    [{ nombre: "  " }, "nombre required"],
    [{ categoria: null }, "categoria required"],
    [{ estado: null }, "estado required"],
    [{ ubicacion: null }, "ubicacion required"],
    [{ contenedor_codigo: "B-1" }, "contenedor_codigo two_locations"],
  ])
    assert.deepEqual(
      errorsOf([cells(change)], [held("B-1", { categoryId: "c-mayor" })]),
      [`2 ${expected}`],
      JSON.stringify(change),
    );
});

test("a category or a place the organization does not have is unknown", () => {
  assert.deepEqual(errorsOf([cells({ categoria: "Ropa" })]), [
    "2 categoria unknown_category",
  ]);
  for (const ubicacion of [
    "Bodega",
    // The whole path from a root, not a part of it.
    "Sala de Máquinas",
    "Cuartel Central > Estante 3",
    "Cuartel Central > Sala de Máquinas > Estante 3 > Caja",
  ])
    assert.deepEqual(
      errorsOf([cells({ ubicacion })]),
      ["2 ubicacion unknown_place"],
      ubicacion,
    );
});

test("a code is taken by a live asset, and repeated within the file, ignoring case", () => {
  assert.deepEqual(errorsOf([cells({ codigo: "bx-01" })], [held("BX-01")]), [
    "2 codigo code_taken",
  ]);
  assert.deepEqual(
    errorsOf([
      cells({ codigo: "Pitón-1" }),
      cells({ codigo: "BX-02" }),
      cells({ codigo: "PITÓN-1" }),
      // The same code written decomposed.
      cells({ codigo: "pitón-1" }),
    ]),
    ["4 codigo code_repeated", "5 codigo code_repeated"],
  );
  assert.deepEqual(
    errorsOf(
      [cells({ codigo: "BX-01" }), cells({ codigo: "BX-01" })],
      [held("BX-01")],
    ),
    ["2 codigo code_taken", "3 codigo code_taken", "3 codigo code_repeated"],
  );
});

test("a cart is one that exists or one of the file, and holds what a cart may", () => {
  const inside = (contenedor_codigo, change) =>
    cells({ ubicacion: null, contenedor_codigo, ...change });
  const carts = [
    held("CARRO-1", { categoryId: "c-mayor" }),
    held("HERRAMIENTA"),
    held("BAJA", { categoryId: "c-mayor", state: "DE_BAJA" }),
    held("ADENTRO", { categoryId: "c-mayor", containerId: "id-CARRO-1" }),
    held("TALLER", { categoryId: "c-mayor", state: "EN_MANTENCION" }),
  ];
  for (const [code, expected] of [
    ["CARRO-1", []],
    ["taller", []],
    ["NADA", ["unknown_cart"]],
    ["con espacio", ["invalid"]],
    ["HERRAMIENTA", ["not_a_cart"]],
    ["BAJA", ["not_a_cart"]],
    ["ADENTRO", ["not_a_cart"]],
    // Its own row: it is not Material Mayor.
    ["BX-01", ["not_a_cart"]],
  ])
    assert.deepEqual(
      errorsOf([inside(code)], carts),
      expected.map((reason) => `2 contenedor_codigo ${reason}`),
      code,
    );
  // Material Mayor is not put inside a cart.
  assert.deepEqual(
    errorsOf([inside("CARRO-1", { categoria: "Carro bomba" })], carts),
    ["2 contenedor_codigo cannot_be_inside"],
  );

  const cartRow = (change) =>
    cells({ codigo: "C-2", categoria: "Carro bomba", ...change });
  for (const [cart, expected] of [
    [cartRow(), []],
    [cartRow({ estado: "EN_MANTENCION" }), []],
    [
      cartRow({ categoria: "Herramientas" }),
      ["2 contenedor_codigo not_a_cart"],
    ],
    [
      cartRow({ estado: "DE_BAJA" }),
      ["2 contenedor_codigo not_a_cart", "3 estado decommissioned"],
    ],
    [
      cartRow({ ubicacion: null, contenedor_codigo: "CARRO-1" }),
      [
        "2 contenedor_codigo not_a_cart",
        "3 contenedor_codigo cannot_be_inside",
      ],
    ],
    // Without a category of its own, only the cart's row says what is wrong.
    [cartRow({ categoria: "Ropa" }), ["3 categoria unknown_category"]],
  ])
    assert.deepEqual(errorsOf([inside("C-2"), cart], carts), expected);
});

test("a person is found by RUT, must be active, and the asset must be one to assign", () => {
  for (const [change, expected] of [
    [{ asignado_a_rut: "12.345.678-5" }, []],
    [{ asignado_a_rut: "22222222-2" }, ["unknown_person"]],
    [{ asignado_a_rut: OLD }, ["inactive_person"]],
    [{ asignado_a_rut: "12345678-4" }, ["invalid"]],
    [{ asignado_a_rut: ANA, estado: "EN_MANTENCION" }, ["cannot_be_assigned"]],
    // A cart is not assigned.
    [{ asignado_a_rut: ANA, categoria: "Carro bomba" }, ["cannot_be_assigned"]],
    [
      { asignado_a_rut: OLD, estado: "EN_MANTENCION" },
      ["inactive_person", "cannot_be_assigned"],
    ],
  ])
    assert.deepEqual(
      errorsOf([cells(change)]),
      expected.map((reason) => `2 asignado_a_rut ${reason}`),
      JSON.stringify(change),
    );
});

test("every error of every row is told, by row and then by column", () => {
  const checked = check(
    [
      cells({ codigo: "BX-09" }),
      cells({
        codigo: "BX-01",
        nombre: null,
        categoria: "Ropa",
        ubicacion: "Bodega",
        estado: "ROTO",
        costo_clp: "x",
        asignado_a_rut: "22222222-2",
      }),
      cells({
        codigo: "BX-09",
        ubicacion: null,
        contenedor_codigo: "NADA",
        asignado_a_rut: ANA,
      }),
    ],
    [held("BX-01")],
  );
  assert.deepEqual(
    plain(checked.errors).map(
      ({ row, column, reason }) => `${row} ${column} ${reason}`,
    ),
    [
      "3 codigo code_taken",
      "3 nombre required",
      "3 categoria unknown_category",
      "3 ubicacion unknown_place",
      "3 estado invalid",
      "3 costo_clp invalid",
      "3 asignado_a_rut unknown_person",
      "4 codigo code_repeated",
      "4 contenedor_codigo unknown_cart",
    ],
  );
  // The summary counts the rows with nothing wrong.
  assert.deepEqual(plain(checked.summary), {
    assets: 1,
    assignments: 0,
    inCarts: 0,
  });
});

test("the codes and the RUT the rows name are the ones to look up", () => {
  const read = [
    cells({ asignado_a_rut: "12.345.678-5" }),
    cells({ codigo: null, contenedor_codigo: "C-1", asignado_a_rut: "x" }),
  ].map((one, at) => rowRules.readRow({ row: at + 2, cells: one }));
  assert.deepEqual(plain(checks.namedBy(read)), {
    codes: ["BX-01", "C-1"],
    ruts: [ANA],
  });
});

test("only what can be a code is looked up", () => {
  // A control character or half of a character is in no code.
  const read = [
    cells({ codigo: "a\u0001b", ubicacion: null, contenedor_codigo: "C 1" }),
    cells({ codigo: "\ud800", ubicacion: null, contenedor_codigo: " C-2 " }),
  ].map((one, at) => rowRules.readRow({ row: at + 2, cells: one }));
  assert.deepEqual(plain(checks.namedBy(read)).codes, ["C-2"]);
  assert.deepEqual(
    plain(checks.checkRows(read, existing()).errors).map(
      ({ row, column, reason }) => [row, column, reason],
    ),
    [
      [2, "codigo", "invalid"],
      [2, "contenedor_codigo", "invalid"],
      [3, "codigo", "invalid"],
      [3, "contenedor_codigo", "unknown_cart"],
    ],
  );
});

class NotAnInventoryManager extends Error {}

/** The use case over a transaction that only keeps what was asked of it. */
function service({ assets = [], taken = 0 } = {}) {
  const fake = fakeDatabase({});
  const { log } = fake;
  const state = { manages: true, taken };
  const writes = [];
  const has = existing(assets);
  const read = (name, value) => async () => {
    log.push([name]);
    return value;
  };
  const loaded = load(`${MODULE}/aplicacion/import-assets.ts`, {
    ...fake.modules,
    "node:crypto": crypto,
    "../../inventario": {
      readCategoryKeys: read("categories", has.categories),
      findAssetsByCode: async (_tx, organizationId, codes) => {
        log.push(["assets", organizationId, plain(codes)]);
        return has.assets;
      },
      createAssets: async (_tx, author, list) => {
        log.push(["create"]);
        writes.push(["create", plain(author), plain(list)]);
        return list.map((_, at) => `asset-${at}`);
      },
      onceMoreIfTaken: async (write) => {
        try {
          return await write();
        } catch (error) {
          if (error.code !== "P2002") throw error;
          return write();
        }
      },
    },
    "../../movimientos": {
      recordAssignment: async (_tx, input) => {
        log.push(["assign"]);
        if (state.taken-- > 0)
          throw Object.assign(new Error("taken"), { code: "P2002" });
        writes.push(["assign", plain(input)]);
      },
    },
    "../../organizaciones": {
      lockOrganization: async (_tx, organizationId) => {
        log.push(["lock", organizationId]);
      },
      assertStillManagesInventory: async (_tx, organizationId, accountId) => {
        log.push(["recheck", organizationId, accountId]);
        if (!state.manages) throw new NotAnInventoryManager();
      },
      readPlaceTree: read("places", has.places),
      findPeopleByRut: async (_tx, organizationId, ruts) => {
        log.push(["people", organizationId, plain(ruts)]);
        return has.people;
      },
    },
    "../dominio/row": rowRules,
    "./check-rows": checks,
  });
  return { ...fake, ...loaded, state, writes };
}

const actor = { organizationId: "org-1", actorAccountId: "account-1" };
const rowsOf = (...list) =>
  list.map((one, at) => ({ row: at + 2, cells: cells(one) }));
const steps = (log) => log.map(([step]) => step);
const options = {
  isolationLevel: "ReadCommitted",
  maxWait: 60_000,
  timeout: 60_000,
};

test("a review checks against the organization and writes nothing", async () => {
  const { db, reviewImport, log, writes, transactions } = service();
  const reviewed = await reviewImport(db, {
    organizationId: "org-1",
    rows: rowsOf({ asignado_a_rut: ANA }, { categoria: "Ropa" }),
  });
  assert.deepEqual(plain(reviewed), {
    summary: { assets: 1, assignments: 1, inCarts: 0 },
    errors: [
      { row: 3, column: "codigo", reason: "code_repeated" },
      { row: 3, column: "categoria", reason: "unknown_category" },
    ],
  });
  assert.deepEqual(steps(log), ["categories", "places", "assets", "people"]);
  assert.deepEqual(log[2], ["assets", "org-1", ["BX-01", "BX-01"]]);
  assert.deepEqual(log[3], ["people", "org-1", [ANA]]);
  assert.deepEqual(writes, []);
  assert.deepEqual(plain(transactions), [options]);
});

test("an import locks, rechecks and validates again, then creates and assigns", async () => {
  const { db, importAssets, log, writes, transactions } = service();
  const done = await importAssets(db, {
    ...actor,
    rows: rowsOf(
      { codigo: "BX-01", ubicacion: null, contenedor_codigo: "C-9" },
      { codigo: "BX-02", asignado_a_rut: ANA },
      { codigo: "C-9", categoria: "Carro bomba" },
      { codigo: "BX-03", asignado_a_rut: ANA },
    ),
  });
  assert.deepEqual(plain(done), { assets: 4, assignments: 2, inCarts: 1 });
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "categories",
    "places",
    "assets",
    "people",
    "create",
    "assign",
    "assign",
  ]);
  assert.deepEqual(plain(transactions), [options]);
  const [[, author, list], ...assigned] = writes;
  assert.deepEqual(author, actor);
  assert.deepEqual(
    list.map(({ fields, cartAt }) => [fields.code, cartAt ?? null]),
    [
      ["BX-01", 2],
      ["BX-02", null],
      ["C-9", null],
      ["BX-03", null],
    ],
  );
  // Each assignment names the asset its row created, with an operation of
  // its own.
  assert.deepEqual(
    assigned.map(([, input]) => [input.assetId, input.personId]),
    [
      ["asset-1", "u-ana"],
      ["asset-3", "u-ana"],
    ],
  );
  const operations = assigned.map(([, input]) => input.operationId);
  assert.equal(new Set(operations).size, 2);
  for (const [, input] of assigned) {
    assert.match(input.operationId, /^[0-9a-f-]{36}$/);
    assert.equal(input.organizationId, actor.organizationId);
    assert.equal(input.actorAccountId, actor.actorAccountId);
  }
});

test("one refused row means that nothing is written", async () => {
  const { db, importAssets, ImportRefused, writes } = service();
  await assert.rejects(
    importAssets(db, {
      ...actor,
      rows: rowsOf({ asignado_a_rut: ANA }, { codigo: "BX-02", estado: "x" }),
    }),
    (error) => {
      assert.ok(error instanceof ImportRefused);
      assert.deepEqual(plain(error.errors), [
        { row: 3, column: "estado", reason: "invalid" },
      ]);
      return true;
    },
  );
  assert.deepEqual(writes, []);
});

test("whoever stopped managing inventory imports nothing and learns nothing", async () => {
  const { db, importAssets, state, log, writes } = service();
  state.manages = false;
  await assert.rejects(
    importAssets(db, { ...actor, rows: rowsOf({}) }),
    (error) => error instanceof NotAnInventoryManager,
  );
  assert.deepEqual(steps(log), ["lock", "recheck"]);
  assert.deepEqual(writes, []);
});

test("a unique value already taken runs the whole import once more", async () => {
  const { db, importAssets, transactions, log } = service({ taken: 1 });
  await importAssets(db, {
    ...actor,
    rows: rowsOf({ asignado_a_rut: ANA }),
  });
  assert.equal(transactions.length, 2);
  // Validated again, under the lock.
  assert.equal(steps(log).filter((step) => step === "categories").length, 2);
  assert.equal(steps(log).filter((step) => step === "lock").length, 2);
});
