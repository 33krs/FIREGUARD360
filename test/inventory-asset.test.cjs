const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/inventario";
const shared = load("common/display-name.ts");
const domain = () =>
  load(`${MODULE}/dominio/asset.ts`, {
    "../../../common/display-name": shared,
  });
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const qrTokens = load(`${MODULE}/dominio/qr-token.ts`, {
  "node:crypto": crypto,
});
const assetList = load(`${MODULE}/dominio/asset-list.ts`, {
  "node:buffer": require("node:buffer"),
});
const assetDecommission = load(`${MODULE}/dominio/asset-decommission.ts`, {
  "./asset": domain(),
});
const cartRules = () => load(`${MODULE}/dominio/cart.ts`);

/** Every value of `cases` is refused for that field. */
function refuses(field, cases) {
  const { assetValues } = domain();
  for (const value of cases)
    assert.equal(
      assetValues({ [field]: value }),
      null,
      `${field}: ${JSON.stringify(value)} (${typeof value})`,
    );
}

/** Each value sent is stored as the second of its pair. */
function stores(field, cases) {
  const { assetValues } = domain();
  for (const [sent, stored] of cases)
    assert.deepEqual(
      plain(assetValues({ [field]: sent })),
      { [field]: stored },
      `${field}: ${JSON.stringify(sent)}`,
    );
}

test("a code is letters, numbers and - _ . / up to 50 characters", () => {
  const { assetCode } = domain();
  for (const [typed, stored] of [
    ["BX-04", "BX-04"],
    ["bx-04", "bx-04"],
    ["  BX-04 \n", "BX-04"],
    ["Ab_9./-", "Ab_9./-"],
    ["áéíóúüñÁÉÍÓÚÜÑ", "áéíóúüñÁÉÍÓÚÜÑ"],
    // Typed apart, stored composed.
    ["Piña-ü", "Piña-ü"],
    ["x".repeat(50), "x".repeat(50)],
    ["ñ".repeat(50), "ñ".repeat(50)],
    ["-", "-"],
  ])
    assert.equal(assetCode(typed), stored, JSON.stringify(typed));
  for (const typed of [
    "",
    "   ",
    "x".repeat(51),
    "BX 04",
    "BX\t04",
    "BX\n04",
    "BX#04",
    "BX+04",
    "BX:04",
    "BX\\04",
    "à",
    "ç",
    "ß",
    "Α",
    "Ａ",
    "٤",
    "BX\u000004",
    "BX​04",
    "\ud800",
    "BX-\u{1F692}",
  ])
    assert.equal(assetCode(typed), null, JSON.stringify(typed));
});

test("codes that differ only in case share a key", () => {
  const { assetCodeKey } = domain();
  assert.equal(assetCodeKey("BX-04"), "bx-04");
  assert.equal(assetCodeKey("PIÑA-Ü"), assetCodeKey("piña-ü"));
  assert.equal(assetCodeKey("ÁRBOL"), "árbol");
  assert.notEqual(assetCodeKey("arbol"), assetCodeKey("árbol"));
});

test("a date is a real calendar day from year 1000 to 9999", () => {
  const { calendarDate } = domain();
  for (const day of [
    "1000-01-01",
    "9999-12-31",
    "2024-02-29",
    "2000-02-29",
    "2026-04-30",
    "2026-01-31",
  ])
    assert.equal(calendarDate(day), day);
  for (const other of [
    "2023-02-29",
    "1900-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-00-10",
    "2026-01-00",
    "2026-01-32",
    "0999-12-31",
    "0000-01-01",
    "10000-01-01",
    "+002026-01-01",
    "2026-1-1",
    "2026/01/01",
    "01-01-2026",
    "2026-01-01T00:00:00Z",
    " 2026-01-01",
    "2026-01-01\n",
    "2026-01-01\u0000",
    "２０２６-01-01",
    "",
  ])
    assert.equal(calendarDate(other), null, JSON.stringify(other));
});

test("the fields sent are read as they are stored, and nothing else", () => {
  const { assetValues } = domain();
  assert.deepEqual(plain(assetValues({})), {});
  assert.deepEqual(plain(assetValues([])), {});
  const sent = {
    code: " BX-04 ",
    name: "  Pitón   de 38 ",
    state: "EN_MANTENCION",
    brand: "Elkhart",
    model: "Chief",
    serialNumber: "SN 1",
    acquisitionDate: "2020-03-01",
    expiryDate: "2030-03-01",
    cost: 150000,
    usefulLifeMonths: 120,
    residualValue: 1000,
  };
  assert.deepEqual(plain(assetValues(sent)), {
    ...sent,
    code: "BX-04",
    name: "Pitón de 38",
  });
  // Identifiers are read where the organization is known, the rest ignored.
  assert.deepEqual(
    plain(
      assetValues({
        id: "x",
        organizationId: "org-2",
        categoryId: "c",
        placeId: "p",
        codeKey: "y",
        deletedAt: null,
        createdAt: "2020-01-01",
      }),
    ),
    {},
  );
});

test("optional fields are emptied by null, required ones are not", () => {
  for (const field of ["code", "name", "state"]) refuses(field, [null]);
  for (const field of [
    "brand",
    "model",
    "serialNumber",
    "acquisitionDate",
    "expiryDate",
    "cost",
    "usefulLifeMonths",
  ])
    stores(field, [[null, null]]);
  // An empty residual value is 0.
  stores("residualValue", [[null, 0]]);
});

test("names and codes of the wrong type or form are refused", () => {
  refuses("code", ["", "a b", 3, true, {}, ["BX"]]);
  for (const field of ["name", "brand", "model", "serialNumber"]) {
    refuses(field, [
      "",
      "   ",
      "two\nlines",
      "nul\u0000",
      "\ud800",
      "​",
      "x".repeat(101),
      3,
      false,
      {},
      ["x"],
    ]);
    stores(field, [["x".repeat(100), "x".repeat(100)]]);
  }
});

test("only OPERATIVO and EN_MANTENCION can be set", () => {
  stores("state", [
    ["OPERATIVO", "OPERATIVO"],
    ["EN_MANTENCION", "EN_MANTENCION"],
  ]);
  refuses("state", [
    "DE_BAJA",
    "operativo",
    "Operativo",
    "toString",
    "",
    1,
    ["OPERATIVO"],
  ]);
});

test("amounts are whole pesos from 0 to 999999999999", () => {
  for (const field of ["cost", "residualValue"]) {
    stores(field, [
      [0, 0],
      [1, 1],
      [999_999_999_999, 999_999_999_999],
    ]);
    refuses(field, [
      -1,
      0.5,
      1.0000001,
      1_000_000_000_000,
      1e300,
      Infinity,
      NaN,
      "10",
      "",
      true,
      {},
      [10],
    ]);
  }
});

test("a useful life is a whole number of months above zero", () => {
  stores("usefulLifeMonths", [
    [1, 1],
    [2_147_483_647, 2_147_483_647],
  ]);
  refuses("usefulLifeMonths", [0, -1, 1.5, 2_147_483_648, 1e300, "12", true]);
});

test("a date field takes a date as text", () => {
  for (const field of ["acquisitionDate", "expiryDate"])
    refuses(field, ["2023-02-29", "", 20200101, {}, ["2020-01-01"]]);
});

test("the residual value is at most the cost, and 0 without one", () => {
  const { amountsAgree } = domain();
  for (const [cost, residual, agree] of [
    [null, 0, true],
    [null, 1, false],
    [0, 0, true],
    [0, 1, false],
    [10, 10, true],
    [10, 11, false],
    [10, 0, true],
  ])
    assert.equal(amountsAgree(cost, residual), agree, `${cost} ${residual}`);
});

class NotAnInventoryManager extends Error {}
class PlaceNotFound extends Error {}
class CategoryNotFound extends Error {}

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const OTHER_CATEGORY = "22222222-2222-4222-8222-222222222222";
const PLACE = "33333333-3333-4333-8333-33333333333a";
const OTHER_PLACE = "44444444-4444-4444-8444-444444444444";
const FOREIGN = "55555555-5555-4555-8555-555555555555";
/** A category of Material Mayor, the group of the carts. */
const MAYOR = "66666666-6666-4666-8666-666666666666";

/**
 * What maintenance offers to keep the state of an asset in step with its orders,
 * as the module has it.
 */
const maintenance = () =>
  load("modules/mantenciones/aplicacion/state.ts", {
    "../dominio/order": load("modules/mantenciones/dominio/order.ts", {
      "node:buffer": require("node:buffer"),
      "./dates": load("modules/mantenciones/dominio/dates.ts"),
    }),
  });

/**
 * `held` has what the movements, the orders and the inspections keep: the
 * assignments, open or closed, the movements, the orders and the inspections,
 * which only block a deletion or a baja.
 */
function service(assets = [], places, held = {}, defaults) {
  const own = (id, organizationId = "org-1") => ({ id, organizationId });
  const fake = fakeDatabase(
    {
      asset: assets,
      assignment: held.assignments ?? [],
      movement: held.movements ?? [],
      workOrder: held.orders ?? [],
      inspection: held.inspections ?? [],
      category: [
        { ...own(CATEGORY), group: "MaterialMenor" },
        { ...own(OTHER_CATEGORY), group: "EppEra" },
        { ...own(MAYOR), group: "MaterialMayor" },
        { ...own(FOREIGN, "org-2"), group: "MaterialMenor" },
      ],
      place: places ?? [own(PLACE), own(OTHER_PLACE), own(FOREIGN, "org-2")],
    },
    defaults,
  );
  const actorRole = { manages: true };
  const loaded = load(`${MODULE}/aplicacion/assets.ts`, {
    ...fake.modules,
    "../../../common/organization-scope": {
      ...fake.modules["../../../common/organization-scope"],
      canonicalOrganizationId,
    },
    "../dominio/asset": domain(),
    "../dominio/asset-list": assetList,
    "../dominio/asset-decommission": assetDecommission,
    "../dominio/cart": cartRules(),
    "../../../common/clock": load("common/clock.ts"),
    "../dominio/qr-token": qrTokens,
    "./categories": { CategoryNotFound },
    "../../mantenciones": maintenance(),
    "../../organizaciones": {
      PlaceNotFound,
      lockOrganization: async (_tx, organizationId) => {
        fake.log.push(["lock", organizationId]);
      },
      assertStillManagesInventory: async (_tx, organizationId, accountId) => {
        fake.log.push(["recheck", organizationId, accountId]);
        if (!actorRole.manages) throw new NotAnInventoryManager();
      },
      assertPlaceExists: async (tx, organizationId, placeId) => {
        const place = await tx.place.findFirst({
          where: { id: placeId, organizationId },
        });
        if (!place) throw new PlaceNotFound();
      },
    },
  });
  const {
    InvalidAsset,
    NotACart,
    ContainerNotFound,
    NotContainable,
    CartHasContents,
  } = loaded;
  return {
    ...fake,
    ...loaded,
    actorRole,
    /** Run work in an organization transaction, as the movements do. */
    inTx: (work) =>
      fake.modules["../../../common/organization-scope"].inOrganization(
        fake.db,
        "org-1",
        work,
      ),
    errors: {
      InvalidAsset,
      NotACart,
      ContainerNotFound,
      NotContainable,
      CartHasContents,
    },
  };
}

const actor = { organizationId: "org-1", actorAccountId: "account-1" };
const steps = (log) => log.map(([step]) => step);
const required = {
  code: "BX-04",
  name: "Pitón",
  categoryId: CATEGORY,
  placeId: PLACE,
  state: "OPERATIVO",
};
const empty = {
  containerId: null,
  brand: null,
  model: null,
  serialNumber: null,
  acquisitionDate: null,
  expiryDate: null,
  cost: null,
  usefulLifeMonths: null,
  residualValue: 0,
};
const full = {
  ...required,
  containerId: null,
  brand: "Elkhart",
  model: "Chief",
  serialNumber: "SN-1",
  acquisitionDate: "2020-03-01",
  expiryDate: "2030-12-31",
  cost: 999_999_999_999,
  usefulLifeMonths: 120,
  residualValue: 1000,
};

/** A token a test can tell apart: that of the asset with that identifier. */
const tokenOf = (id) => `${id.padEnd(21, "A")}A`;

/** An asset as the database holds it. */
function row(id, record = {}, organizationId = "org-1") {
  const values = { ...required, ...empty, ...record };
  const day = (text) => text && new Date(`${text}T00:00:00.000Z`);
  return {
    ...values,
    id,
    organizationId,
    qrToken: tokenOf(id),
    codeKey: values.code.toLowerCase(),
    acquisitionDate: day(values.acquisitionDate),
    expiryDate: day(values.expiryDate),
    cost: values.cost === null ? null : BigInt(values.cost),
    residualValue: BigInt(values.residualValue),
    deletedAt: record.deletedAt ?? null,
    createdAt: record.createdAt ?? new Date(0),
    // Only the asset that was retired has them.
    ...(record.decommissionedOn && {
      decommissionedOn: day(record.decommissionedOn),
    }),
  };
}

const without = (record, ...keys) =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key)),
  );

/**
 * The stored columns a test looks at, with dates and bigints readable. The
 * token, which is random, is looked at on its own.
 */
const stored = (asset) =>
  without(
    plain(asset),
    "id",
    "organizationId",
    "deletedAt",
    "createdAt",
    "qrToken",
  );

test("creating an asset stores its columns and records it", async () => {
  const { db, createAsset, tables, audit, log, transactions } = service();
  const created = await createAsset(db, {
    ...actor,
    fields: {
      ...full,
      code: " BX-04 ",
      placeId: PLACE.toUpperCase(),
      organizationId: "org-2",
      codeKey: "intruder",
      deletedAt: "2020-01-01",
    },
  });
  assert.deepEqual(plain(created), { id: "new-1", ...full });
  // In the order the API answers them.
  assert.deepEqual(Object.keys(created), [
    "id",
    "code",
    "name",
    "categoryId",
    "placeId",
    "containerId",
    "state",
    "brand",
    "model",
    "serialNumber",
    "acquisitionDate",
    "expiryDate",
    "cost",
    "usefulLifeMonths",
    "residualValue",
  ]);
  assert.deepEqual(stored(tables.asset[0]), {
    ...full,
    codeKey: "bx-04",
    searchKey: "bx-04 piton sn-1",
    acquisitionDate: "2020-03-01T00:00:00.000Z",
    expiryDate: "2030-12-31T00:00:00.000Z",
    cost: "999999999999n",
    residualValue: "1000n",
  });
  assert.equal(tables.asset[0].organizationId, "org-1");
  assert.equal("deletedAt" in tables.asset[0], false);
  assert.deepEqual(audit, [
    { ...actor, action: "asset.created", entityId: "new-1", after: full },
  ]);
  // The code is checked only once the organization is locked.
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "category.findFirst",
    "place.findFirst",
    "asset.findFirst",
    "asset.create",
    "audit",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("optional fields start empty and the residual value at 0", async () => {
  const { db, createAsset, audit } = service();
  const bare = { id: "new-1", ...required, ...empty };
  assert.deepEqual(
    plain(await createAsset(db, { ...actor, fields: required })),
    bare,
  );
  const nulls = Object.fromEntries(
    Object.keys(empty).map((key) => [key, null]),
  );
  assert.deepEqual(
    plain(
      await createAsset(db, {
        ...actor,
        fields: { ...required, ...nulls, code: "BX-05" },
      }),
    ),
    { ...bare, id: "new-2", code: "BX-05" },
  );
  assert.deepEqual(audit[0].after, { ...required, ...empty });
});

test("an incomplete or unusable asset opens no transaction", async () => {
  const { db, createAsset, InvalidAsset, transactions, audit } = service();
  const attempts = [
    ...Object.keys(required).flatMap((field) => [
      without(required, field),
      { ...required, [field]: null },
    ]),
    { ...required, code: "a b" },
    { ...required, state: "DE_BAJA" },
    { ...required, categoryId: "nope" },
    { ...required, placeId: 3 },
    { ...required, cost: "10" },
    { ...required, cost: 10, residualValue: 11 },
    { ...required, residualValue: 1 },
    { ...required, cost: null, residualValue: 1 },
  ];
  for (const fields of attempts)
    await assert.rejects(
      createAsset(db, { ...actor, fields }),
      (error) => error instanceof InvalidAsset,
      JSON.stringify(fields),
    );
  assert.deepEqual(transactions, []);
  assert.deepEqual(audit, []);
});

test("the category and the place must be of the organization", async () => {
  const { db, createAsset, updateAsset, tables, audit } = service([row("a1")]);
  for (const [fields, refusal] of [
    [{ categoryId: FOREIGN }, CategoryNotFound],
    [{ placeId: FOREIGN }, PlaceNotFound],
  ]) {
    await assert.rejects(
      createAsset(db, {
        ...actor,
        fields: { ...required, code: "BX-05", ...fields },
      }),
      (error) => error instanceof refusal,
    );
    // An edit cannot name a place at all: see "the edit of an asset leaves its place".
    if (!("placeId" in fields))
      await assert.rejects(
        updateAsset(db, { ...actor, assetId: "a1", fields }),
        (error) => error instanceof refusal,
      );
  }
  assert.equal(tables.asset.length, 1);
  assert.deepEqual(audit, []);
});

test("a code is unique among the assets not deleted, ignoring case", async () => {
  const { db, createAsset, AssetCodeTaken, tables, audit } = service([
    row("a1"),
    row("a2", { code: "BX-05", deletedAt: new Date(0) }),
    row("a3", { code: "BX-06" }, "org-2"),
  ]);
  for (const code of ["BX-04", "bx-04", " Bx-04 "])
    await assert.rejects(
      createAsset(db, { ...actor, fields: { ...required, code } }),
      (error) =>
        error instanceof AssetCodeTaken &&
        error.message === "An asset with that code already exists",
      code,
    );
  assert.deepEqual(audit, []);
  // A deleted asset's code, and one only another organization uses, are free.
  for (const code of ["bx-05", "BX-06"])
    await createAsset(db, { ...actor, fields: { ...required, code } });
  assert.equal(tables.asset.length, 5);
});

test("an update changes only what is sent and records before and after", async () => {
  const { db, updateAsset, tables, audit, log, transactions } = service([
    row("a1", full),
  ]);
  const updated = await updateAsset(db, {
    ...actor,
    assetId: "a1",
    fields: { name: " Pitón de 38 ", brand: null, model: "Chief 2" },
  });
  const after = {
    ...full,
    name: "Pitón de 38",
    brand: null,
    model: "Chief 2",
  };
  assert.deepEqual(plain(updated), { id: "a1", ...after });
  assert.deepEqual(stored(tables.asset[0]), {
    ...after,
    codeKey: "bx-04",
    searchKey: "bx-04 piton de 38 sn-1",
    acquisitionDate: "2020-03-01T00:00:00.000Z",
    expiryDate: "2030-12-31T00:00:00.000Z",
    cost: "999999999999n",
    residualValue: "1000n",
  });
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "asset.updated",
      entityId: "a1",
      before: full,
      after,
    },
  ]);
  // Neither the category nor the place changed, so neither is looked up.
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "asset.findFirst",
    "asset.findFirst",
    "asset.update",
    "audit",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("an update recategorizes an asset and empties its optional fields", async () => {
  const { db, updateAsset, tables } = service([row("a1", full)]);
  const nulls = Object.fromEntries(
    Object.keys(without(empty, "containerId")).map((key) => [key, null]),
  );
  assert.deepEqual(
    plain(
      await updateAsset(db, {
        ...actor,
        assetId: "a1",
        fields: { ...nulls, categoryId: OTHER_CATEGORY },
      }),
    ),
    {
      id: "a1",
      ...required,
      ...empty,
      categoryId: OTHER_CATEGORY,
    },
  );
  assert.equal(tables.asset[0].cost, null);
  assert.equal(tables.asset[0].expiryDate, null);
  assert.equal(tables.asset[0].residualValue, 0n);
});

test("every rule applies to the asset an update would leave", async () => {
  const { db, updateAsset, InvalidAsset, tables, audit } = service([
    row("a1", { cost: 100, residualValue: 50 }),
    row("a2", { code: "BX-05" }),
  ]);
  const before = plain(tables.asset);
  for (const [assetId, fields] of [
    ["a1", { cost: 49 }],
    ["a1", { cost: null }],
    ["a1", { residualValue: 101 }],
    ["a2", { residualValue: 1 }],
    // Nothing to change, or a value that cannot be.
    ["a1", {}],
    ["a1", { organizationId: "org-2", id: "a9" }],
    ["a1", { code: null }],
    ["a1", { name: null }],
    ["a1", { categoryId: null }],
    ["a1", { placeId: null }],
    ["a1", { state: null }],
    ["a1", { state: "DE_BAJA" }],
    ["a1", { categoryId: "nope" }],
  ])
    await assert.rejects(
      updateAsset(db, { ...actor, assetId, fields }),
      (error) => error instanceof InvalidAsset,
      JSON.stringify(fields),
    );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
  // Together they agree.
  await updateAsset(db, {
    ...actor,
    assetId: "a1",
    fields: { cost: null, residualValue: null },
  });
  assert.equal(tables.asset[0].cost, null);
});

test("asking for what an asset already has changes nothing", async () => {
  const { db, updateAsset, audit, log } = service([row("a1", full)]);
  const same = await updateAsset(db, {
    ...actor,
    assetId: "a1",
    fields: {
      ...without(full, "placeId", "containerId"),
      code: " BX-04 ",
      categoryId: CATEGORY.toUpperCase(),
    },
  });
  assert.deepEqual(plain(same), { id: "a1", ...full });
  assert.deepEqual(steps(log), ["lock", "recheck", "asset.findFirst"]);
  assert.deepEqual(audit, []);
});

test("an update cannot take another's code, only change its own case", async () => {
  const { db, updateAsset, AssetCodeTaken, tables } = service([
    row("a1"),
    row("a2", { code: "BX-05" }),
  ]);
  await assert.rejects(
    updateAsset(db, { ...actor, assetId: "a1", fields: { code: "bx-05" } }),
    (error) => error instanceof AssetCodeTaken,
  );
  await updateAsset(db, {
    ...actor,
    assetId: "a1",
    fields: { code: "bx-04" },
  });
  assert.equal(tables.asset[0].code, "bx-04");
});

test("a missing, deleted or foreign asset is not found", async () => {
  const { db, updateAsset, readAsset, AssetNotFound, audit } = service([
    row("a1", { deletedAt: new Date(0) }),
    row("a2", {}, "org-2"),
  ]);
  for (const assetId of ["a1", "a2", "missing"]) {
    await assert.rejects(
      readAsset(db, "org-1", assetId),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
    await assert.rejects(
      updateAsset(db, { ...actor, assetId, fields: { name: "Mía" } }),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
  }
  assert.deepEqual(audit, []);
});

const NEWEST_FIRST = [{ createdAt: "desc" }, { id: "desc" }];
const FIRST_PAGE = {
  where: { deletedAt: null, state: { not: "DE_BAJA" } },
  orderBy: NEWEST_FIRST,
  take: 51,
};

test("the list is the newest 50 assets not deleted nor DE_BAJA", async () => {
  const { db, listAssets, readAsset, log, transactions } = service([
    row("a1", full),
    row("a2", { code: "BX-05", deletedAt: new Date(0) }),
  ]);
  assert.deepEqual(plain(await listAssets(db, "org-1")), {
    assets: [{ id: "a1", ...full }],
    // Where the assets inside a cart are told from, none here.
    containers: [],
    nextCursor: null,
  });
  assert.deepEqual(log, [["asset.findMany", FIRST_PAGE]]);
  // Only the asset read by itself carries the token of its QR.
  assert.deepEqual(plain(await readAsset(db, "org-1", "a1")), {
    id: "a1",
    ...full,
    qrToken: tokenOf("a1"),
  });
  assert.deepEqual(plain(transactions), [
    { maxWait: 60_000, timeout: 60_000 },
    { maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("a full page says where the next one starts, and the last one does not", async () => {
  const crowd = (count) =>
    Array.from({ length: count }, (_, index) =>
      row(idOf(index), {
        code: `C-${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1) - index * 1000),
      }),
    );
  const { decodeCursor } = assetList;
  const idOf = (index) =>
    `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  {
    const { db, listAssets } = service(crowd(51));
    const page = await listAssets(db, "org-1");
    assert.equal(page.assets.length, 50);
    assert.equal(page.assets.at(-1).id, idOf(49));
    // The cursor is where the last asset of the page is, not the one after it.
    const cursor = decodeCursor(page.nextCursor);
    assert.equal(cursor.id, idOf(49));
    assert.equal(
      cursor.createdAt.toISOString(),
      new Date(Date.UTC(2026, 0, 1) - 49 * 1000).toISOString(),
    );
    // Neither the moment nor anything else of the row leaks into an asset.
    assert.equal("createdAt" in page.assets[0], false);
  }
  {
    const { db, listAssets } = service(crowd(50));
    assert.equal((await listAssets(db, "org-1")).nextCursor, null);
  }
});

test("the list can be searched and filtered", async () => {
  const { db, listAssets, log } = service();
  await listAssets(db, "org-1", {
    q: "  Pitón   DE ",
    categoryId: CATEGORY.toUpperCase(),
    state: "EN_MANTENCION",
    unknown: "ignored",
  });
  assert.deepEqual(log, [
    [
      "asset.findMany",
      {
        ...FIRST_PAGE,
        where: {
          deletedAt: null,
          state: "EN_MANTENCION",
          categoryId: CATEGORY,
          AND: [
            { searchKey: { contains: "piton" } },
            { searchKey: { contains: "de" } },
          ],
        },
      },
    ],
  ]);
  // Blank is no search, and DE_BAJA is listed when it is asked for.
  log.length = 0;
  await listAssets(db, "org-1", { q: "   ", state: "DE_BAJA" });
  assert.deepEqual(log, [
    [
      "asset.findMany",
      { ...FIRST_PAGE, where: { deletedAt: null, state: "DE_BAJA" } },
    ],
  ]);
});

test("filtering by a place includes the places inside it", async () => {
  const INNER = "66666666-6666-4666-8666-666666666666";
  const DEEP = "77777777-7777-4777-8777-777777777777";
  const place = (id, parentId, organizationId = "org-1") => ({
    id,
    parentId,
    organizationId,
  });
  const { db, listAssets, log } = service(
    [],
    [
      place(PLACE, null),
      place(INNER, PLACE),
      place(DEEP, INNER),
      place(OTHER_PLACE, null),
      // Another organization's place with the same parent is not reached.
      place(FOREIGN, PLACE, "org-2"),
    ],
  );
  await listAssets(db, "org-1", { placeId: PLACE });
  // The last query is the list itself; the one before looks for carts.
  const [name, query] = log
    .filter(([step]) => step === "asset.findMany")
    .at(-1);
  assert.equal(name, "asset.findMany");
  assert.deepEqual(query.where.placeId.in.toSorted(), [PLACE, INNER, DEEP]);
  // A place that is not of the organization lists nothing, and says no more.
  log.length = 0;
  await listAssets(db, "org-1", { placeId: FOREIGN });
  assert.deepEqual(log[1][1].where.placeId, { in: [] });
});

test("the next page goes on from the cursor, whatever else is the same", async () => {
  const { encodeCursor } = assetList;
  const createdAt = new Date("2026-03-04T05:06:07.089Z");
  // The log keeps what was asked as plain data, which writes a date as text.
  const moment = createdAt.toISOString();
  const { db, listAssets, log } = service();
  await listAssets(db, "org-1", {
    cursor: encodeCursor(createdAt, PLACE),
    q: "x",
  });
  assert.deepEqual(log[0][1].where.AND, [
    { searchKey: { contains: "x" } },
    {
      OR: [
        { createdAt: { lt: moment } },
        { createdAt: moment, id: { lt: PLACE } },
      ],
    },
  ]);
});

test("a list that cannot be asked for opens no transaction", async () => {
  const { db, listAssets, InvalidAsset, transactions } = service();
  for (const query of [
    { q: "a".repeat(101) },
    { q: "a b c d e f g h i" },
    { q: ["a", "b"] },
    { q: 1 },
    { categoryId: "x" },
    { categoryId: ["x"] },
    { placeId: "not-an-id" },
    { state: "BAJA" },
    { state: ["OPERATIVO"] },
    { state: "" },
    { cursor: "x" },
    { cursor: ["x"] },
  ])
    await assert.rejects(
      listAssets(db, "org-1", query),
      (error) => error instanceof InvalidAsset,
      JSON.stringify(query),
    );
  assert.deepEqual(transactions, []);
});

test("whoever stopped managing inventory changes no asset", async () => {
  const { db, createAsset, updateAsset, actorRole, tables, audit, log } =
    service([row("a1")]);
  actorRole.manages = false;
  for (const attempt of [
    () => createAsset(db, { ...actor, fields: { ...required, code: "BX-05" } }),
    () => updateAsset(db, { ...actor, assetId: "a1", fields: { name: "x" } }),
    // Not even to learn what is there or what is taken.
    () => createAsset(db, { ...actor, fields: required }),
    () => updateAsset(db, { ...actor, assetId: "no", fields: { name: "x" } }),
  ])
    await assert.rejects(
      attempt(),
      (error) => error instanceof NotAnInventoryManager,
    );
  assert.equal(tables.asset.length, 1);
  assert.deepEqual(audit, []);
  assert.deepEqual(
    [...new Set(steps(log))],
    ["lock", "recheck"],
    "nothing is read or written after the refusal",
  );
});

/** Make the next writes of an asset fail, as the database would. */
function failing(tx, operation, errors) {
  const write = tx.asset[operation];
  const tried = [];
  tx.asset[operation] = async (args) => {
    tried.push(args.data.qrToken);
    const error = errors.shift();
    if (error) throw error;
    return write(args);
  };
  return tried;
}

const taken = () =>
  Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

test("creating an asset gives it a token of its own", async () => {
  const { db, createAsset, tables, audit } = service();
  for (const code of ["BX-04", "BX-05"])
    await createAsset(db, {
      ...actor,
      // A client cannot choose it.
      fields: { ...required, code, qrToken: tokenOf("mine") },
    });
  const tokens = tables.asset.map(({ qrToken }) => qrToken);
  for (const token of tokens) {
    assert.equal(qrTokens.readQrToken(token), token);
    assert.notEqual(token, tokenOf("mine"));
    assert.ok(!JSON.stringify(audit).includes(token), "the audit has it");
  }
  assert.notEqual(tokens[0], tokens[1]);
});

test("an update keeps the token, and neither answers nor records it", async () => {
  const { db, updateAsset, tables, audit } = service([row("a1")]);
  const updated = await updateAsset(db, {
    ...actor,
    assetId: "a1",
    fields: { name: "Otro", qrToken: tokenOf("mine") },
  });
  assert.equal(tables.asset[0].qrToken, tokenOf("a1"));
  assert.equal("qrToken" in updated, false);
  assert.ok(!JSON.stringify(audit).includes("qrToken"));
});

test("a new token replaces the old one and is recorded without it", async () => {
  const { db, regenerateQrToken, tables, audit, log, transactions } = service([
    row("a1", full),
    row("a2", { code: "BX-05" }),
  ]);
  const answered = await regenerateQrToken(db, { ...actor, assetId: "a1" });
  const token = tables.asset[0].qrToken;
  assert.equal(qrTokens.readQrToken(token), token);
  assert.notEqual(token, tokenOf("a1"));
  assert.deepEqual(plain(answered), { id: "a1", ...full, qrToken: token });
  // Nothing else of this asset, and nothing of the others, changes.
  assert.deepEqual(plain(tables.asset), [
    plain({ ...row("a1", full), qrToken: token }),
    plain(row("a2", { code: "BX-05" })),
  ]);
  assert.deepEqual(audit, [
    { ...actor, action: "asset.qr_regenerated", entityId: "a1" },
  ]);
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "asset.findFirst",
    "asset.update",
    "audit",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("no new token for who may not, a missing asset or one DE_BAJA", async () => {
  const {
    db,
    regenerateQrToken,
    actorRole,
    AssetNotFound,
    AssetDecommissioned,
    tables,
    audit,
  } = service([
    row("a1", { deletedAt: new Date(0) }),
    row("a2", {}, "org-2"),
    row("a3", { code: "BX-05", state: "DE_BAJA" }),
    row("a4", { code: "BX-06" }),
  ]);
  const before = plain(tables.asset);
  const regenerate = (assetId) => regenerateQrToken(db, { ...actor, assetId });
  for (const assetId of ["a1", "a2", "missing"])
    await assert.rejects(
      regenerate(assetId),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
  await assert.rejects(
    regenerate("a3"),
    (error) =>
      error instanceof AssetDecommissioned &&
      error.message === "A decommissioned asset cannot get a new QR",
  );
  actorRole.manages = false;
  await assert.rejects(
    regenerate("a4"),
    (error) => error instanceof NotAnInventoryManager,
  );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
});

test("a token already taken is tried once more with another", async () => {
  for (const [operation, write] of [
    [
      "create",
      (service) =>
        service.createAsset(service.db, {
          ...actor,
          fields: { ...required, code: "BX-05" },
        }),
    ],
    [
      "update",
      (service) =>
        service.regenerateQrToken(service.db, { ...actor, assetId: "a1" }),
    ],
  ]) {
    const once = service([row("a1")]);
    const tried = failing(once.tx, operation, [taken()]);
    const answered = await write(once);
    assert.equal(tried.length, 2, operation);
    assert.notEqual(tried[0], tried[1], operation);
    assert.equal(once.tables.asset.at(-1).qrToken, tried[1], operation);
    // A whole new transaction, and one record.
    assert.equal(once.transactions.length, 2, operation);
    assert.equal(once.audit.length, 1, operation);
    assert.ok(answered.id, operation);

    // Only once, and only for something taken.
    const other = new Error("database down");
    for (const [errors, attempts] of [
      [[taken(), taken(), taken()], 2],
      [[other], 1],
    ]) {
      const twice = service([row("a1")]);
      const [first] = errors;
      const again = errors[1];
      const refused = failing(twice.tx, operation, errors);
      await assert.rejects(
        write(twice),
        (error) => error === (again ?? first),
        operation,
      );
      assert.equal(refused.length, attempts, operation);
      assert.deepEqual(twice.audit, [], operation);
    }
  }
});

const NOW = new Date("2026-03-04T15:00:00.000Z");
const clock = () => NOW;
const baja = {
  decommissionedOn: "2026-03-04",
  decommissionReason: "Dañada en el incendio",
};
/** An asset that was retired, as the database holds it. */
const retired = (id, record = {}) =>
  row(id, { state: "DE_BAJA", ...baja, ...record });

test("a baja retires the asset for good and records who, when and why", async () => {
  const { db, decommissionAsset, tables, audit, log, transactions } = service([
    row("a1", { ...full, state: "EN_MANTENCION" }),
    row("a2", { code: "BX-05" }),
  ]);
  const before = plain(tables.asset[1]);
  const answered = await decommissionAsset(
    db,
    {
      ...actor,
      assetId: "a1",
      fields: { ...baja, state: "OPERATIVO", code: "intruder", id: "a9" },
    },
    clock,
  );
  assert.deepEqual(plain(answered), {
    id: "a1",
    ...full,
    state: "DE_BAJA",
    ...baja,
  });
  // The date and the reason come last, after the fields of every asset.
  assert.deepEqual(Object.keys(answered).slice(-2), Object.keys(baja));
  assert.deepEqual(
    log.find(([step]) => step === "asset.update"),
    [
      "asset.update",
      {
        where: { id: "a1" },
        data: {
          state: "DE_BAJA",
          decommissionedOn: "2026-03-04T00:00:00.000Z",
          decommissionReason: baja.decommissionReason,
        },
      },
    ],
  );
  assert.deepEqual(plain(tables.asset[1]), before);
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "asset.decommissioned",
      entityId: "a1",
      before: { state: "EN_MANTENCION" },
      after: { state: "DE_BAJA", ...baja },
    },
  ]);
  // The asset, whether someone holds it, whether something is inside it, and
  // whether an order of it is open.
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "asset.findFirst",
    "assignment.findFirst",
    "asset.findFirst",
    "workOrder.findFirst",
    "asset.update",
    "audit",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("a baja is dated no later than today in UTC and no earlier than the acquisition", async () => {
  const { db, decommissionAsset, InvalidAsset, tables } = service([
    row("a1", { acquisitionDate: "2020-03-01" }),
    row("a2", { code: "BX-05" }),
    row("a3", { code: "BX-06" }),
    row("a4", { code: "BX-07" }),
  ]);
  const on = (assetId, decommissionedOn, now) =>
    decommissionAsset(
      db,
      { ...actor, assetId, fields: { ...baja, decommissionedOn } },
      () => new Date(now),
    );
  // The day the asset was acquired is the first it can be retired.
  assert.equal(
    (await on("a1", "2020-03-01", NOW)).decommissionedOn,
    "2020-03-01",
  );
  // The server counts the day in UTC: the last instant of one still is it...
  const lastInstant = "2026-03-04T23:59:59.999Z";
  await assert.rejects(
    on("a2", "2026-03-05", lastInstant),
    (error) => error instanceof InvalidAsset,
  );
  assert.equal(tables.asset[1].state, "OPERATIVO");
  assert.equal(
    (await on("a2", "2026-03-04", lastInstant)).decommissionedOn,
    "2026-03-04",
  );
  // ...and the first of the next is the next.
  assert.equal(
    (await on("a3", "2026-03-05", "2026-03-05T00:00:00.000Z")).decommissionedOn,
    "2026-03-05",
  );
  // Long ago is allowed when nothing says when it was acquired.
  assert.equal(
    (await on("a4", "1000-01-01", NOW)).decommissionedOn,
    "1000-01-01",
  );
});

test("a baja that cannot be made changes nothing and says why", async () => {
  const {
    db,
    decommissionAsset,
    actorRole,
    InvalidAsset,
    AssetNotFound,
    AssetDecommissioned,
    tables,
    audit,
    transactions,
  } = service([
    row("a1", { acquisitionDate: "2020-03-01" }),
    row("a2", { code: "BX-05" }, "org-2"),
    row("a3", { code: "BX-06", deletedAt: new Date(0) }),
    retired("a4", { code: "BX-07" }),
  ]);
  const before = plain(tables.asset);
  const decommission = (assetId, fields) =>
    decommissionAsset(db, { ...actor, assetId, fields }, clock);
  // What cannot be read opens no transaction.
  for (const fields of [
    {},
    { decommissionedOn: baja.decommissionedOn },
    { decommissionReason: baja.decommissionReason },
    { ...baja, decommissionedOn: "2026-02-30" },
    { ...baja, decommissionedOn: null },
    { ...baja, decommissionReason: "   " },
    { ...baja, decommissionReason: "x".repeat(501) },
    { ...baja, decommissionReason: 5 },
  ])
    await assert.rejects(
      decommission("a1", fields),
      (error) => error instanceof InvalidAsset,
      JSON.stringify(fields),
    );
  assert.deepEqual(transactions, []);
  // What the asset does not allow is known once it is read.
  for (const decommissionedOn of ["2026-03-05", "2020-02-29"])
    await assert.rejects(
      decommission("a1", { ...baja, decommissionedOn }),
      (error) => error instanceof InvalidAsset,
      decommissionedOn,
    );
  for (const assetId of ["a2", "a3", "missing"])
    await assert.rejects(
      decommission(assetId, baja),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
  // It cannot be done twice, nor undone.
  await assert.rejects(
    decommission("a4", { ...baja, decommissionReason: "Otra razón" }),
    (error) =>
      error instanceof AssetDecommissioned &&
      error.message === "The asset is already decommissioned",
  );
  actorRole.manages = false;
  await assert.rejects(
    decommission("a1", baja),
    (error) => error instanceof NotAnInventoryManager,
  );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
});

test("an asset that was retired is not edited, and says when and why", async () => {
  const {
    db,
    updateAsset,
    readAsset,
    listAssets,
    tables,
    audit,
    AssetDecommissioned,
  } = service([retired("a1"), row("a2", { code: "BX-05" })]);
  const before = plain(tables.asset);
  for (const fields of [
    { name: "Otro" },
    { state: "OPERATIVO" },
    // Not even to say what it already is.
    { name: "Pitón" },
  ])
    await assert.rejects(
      updateAsset(db, { ...actor, assetId: "a1", fields }),
      (error) =>
        error instanceof AssetDecommissioned &&
        error.message === "A decommissioned asset cannot be edited",
      JSON.stringify(fields),
    );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
  // Its page has the day and the reason; the asset in use has neither.
  assert.deepEqual(plain(await readAsset(db, "org-1", "a1")), {
    id: "a1",
    ...required,
    ...empty,
    state: "DE_BAJA",
    ...baja,
    qrToken: tokenOf("a1"),
  });
  const inUse = plain(await readAsset(db, "org-1", "a2"));
  assert.equal("decommissionedOn" in inUse, false);
  assert.equal("decommissionReason" in inUse, false);
  // So does the list, when it is asked for them.
  const listed = plain(await listAssets(db, "org-1", { state: "DE_BAJA" }));
  assert.deepEqual(
    listed.assets.map(({ id }) => id),
    ["a1"],
  );
  assert.equal(listed.assets[0].decommissionedOn, "2026-03-04");
  assert.equal(listed.assets[0].decommissionReason, baja.decommissionReason);
  assert.equal(
    "decommissionedOn" in plain(await listAssets(db, "org-1")).assets[0],
    false,
  );
});

test("deleting an asset removes it from view and records the asset that was", async () => {
  const { db, deleteAsset, tables, audit, log, transactions } = service([
    row("a1", full),
    row("a2", { code: "BX-05" }),
  ]);
  const before = plain(tables.asset[1]);
  await deleteAsset(db, { ...actor, assetId: "a1" }, clock);
  assert.deepEqual(
    log.find(([step]) => step === "asset.update"),
    [
      "asset.update",
      { where: { id: "a1" }, data: { deletedAt: NOW.toISOString() } },
    ],
  );
  assert.equal(tables.asset[0].deletedAt, NOW);
  assert.deepEqual(plain(tables.asset[1]), before);
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "asset.deleted",
      entityId: "a1",
      before: full,
    },
  ]);
  // The asset, whether it has any movement, order or inspection, and whether
  // something is inside it.
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "asset.findFirst",
    "movement.findFirst",
    "workOrder.findFirst",
    "inspection.findFirst",
    "asset.findFirst",
    "asset.update",
    "audit",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("an asset is deleted once, by who may, and not after a baja", async () => {
  const {
    db,
    deleteAsset,
    readAsset,
    actorRole,
    AssetNotFound,
    AssetDecommissioned,
    tables,
    audit,
  } = service([
    row("a1"),
    row("a2", { code: "BX-05" }, "org-2"),
    row("a3", { code: "BX-06", deletedAt: new Date(0) }),
    retired("a4", { code: "BX-07" }),
  ]);
  await deleteAsset(db, { ...actor, assetId: "a1" }, clock);
  const afterFirst = plain(tables.asset);
  const first = audit.length;
  for (const assetId of ["a1", "a2", "a3", "missing"])
    await assert.rejects(
      deleteAsset(db, { ...actor, assetId }, clock),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
  // A baja keeps the asset in the history, so it is not what was recorded by mistake.
  await assert.rejects(
    deleteAsset(db, { ...actor, assetId: "a4" }, clock),
    (error) =>
      error instanceof AssetDecommissioned &&
      error.message === "A decommissioned asset cannot be deleted",
  );
  actorRole.manages = false;
  await assert.rejects(
    deleteAsset(db, { ...actor, assetId: "a1" }, clock),
    (error) => error instanceof NotAnInventoryManager,
  );
  assert.deepEqual(plain(tables.asset), afterFirst);
  assert.equal(audit.length, first);
  // It is no longer found.
  await assert.rejects(readAsset(db, "org-1", "a1"), AssetNotFound);
});

// --- Carts: an asset is in a place or inside a cart, one level only.

const CART = "88888888-8888-4888-8888-888888888888";
const OTHER_CART = "99999999-9999-4999-8999-999999999999";
/** A cart, which is an asset of Material Mayor in a place. */
const cart = (record = {}, organizationId = "org-1") =>
  row(CART, { code: "CARRO-1", categoryId: MAYOR, ...record }, organizationId);
/** An asset inside the cart: it has no place of its own. */
const inside = (id, record = {}) =>
  row(id, { placeId: null, containerId: CART, ...record });
const withoutPlace = without(required, "placeId");
/** Move the asset to a place or into a cart, as a movement does. */
const moveInto = (tx, moveAsset, assetId, { placeId, containerId }) =>
  moveAsset(
    tx,
    "org-1",
    { id: assetId, categoryId: CATEGORY },
    { placeId: placeId ?? null, containerId: containerId ?? null },
  );

test("an asset is created inside a cart, with no place of its own", async () => {
  const { db, createAsset, tables, audit, log } = service([cart()]);
  const answered = await createAsset(db, {
    ...actor,
    fields: { ...withoutPlace, code: "BX-05", containerId: CART },
  });
  assert.equal(answered.placeId, null);
  assert.equal(answered.containerId, CART);
  assert.equal(tables.asset[1].placeId, null);
  assert.equal(tables.asset[1].containerId, CART);
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "asset.created",
      entityId: answered.id,
      after: {
        ...required,
        ...empty,
        code: "BX-05",
        placeId: null,
        containerId: CART,
      },
    },
  ]);
  // The cart is looked at before anything is written.
  assert.ok(
    steps(log).indexOf("category.findFirst") <
      steps(log).indexOf("asset.create"),
  );
});

test("an asset is in a place or inside a cart, never both and never neither", async () => {
  const {
    db,
    inTx,
    createAsset,
    moveAsset,
    errors,
    transactions,
    tables,
    audit,
  } = service([cart(), row("a1"), inside("a2", { code: "BX-07" })]);
  for (const fields of [
    { ...required, code: "BX-05", containerId: CART },
    { ...withoutPlace, code: "BX-05" },
    { ...withoutPlace, code: "BX-05", containerId: null },
    { ...required, code: "BX-05", placeId: null },
  ])
    await assert.rejects(
      createAsset(db, { ...actor, fields }),
      (error) => error instanceof errors.InvalidAsset,
      JSON.stringify(fields),
    );
  assert.deepEqual(plain(transactions), []);
  // A move says the same: what it leaves is in one of the two.
  for (const [assetId, to] of [
    ["a1", { placeId: null, containerId: null }],
    ["a1", { placeId: PLACE, containerId: CART }],
    // Taken out of the cart without going to a place.
    ["a2", { placeId: null, containerId: null }],
  ])
    await assert.rejects(
      inTx((tx) =>
        moveAsset(tx, "org-1", { id: assetId, categoryId: CATEGORY }, to),
      ),
      (error) => error instanceof errors.InvalidAsset,
      JSON.stringify(to),
    );
  assert.equal(tables.asset.length, 3);
  assert.equal(tables.asset[1].placeId, PLACE);
  assert.equal(tables.asset[2].containerId, CART);
  assert.deepEqual(audit, []);
});

test("a cart is a live Material Mayor asset of the organization, in a place", async () => {
  for (const [assets, refusal] of [
    [[cart({ categoryId: CATEGORY })], "NotACart"],
    [[cart({ state: "DE_BAJA" })], "NotACart"],
    [[cart({ placeId: null, containerId: OTHER_CART })], "NotACart"],
    [[cart({ deletedAt: new Date(0) })], "ContainerNotFound"],
    [[cart({}, "org-2")], "ContainerNotFound"],
    [[], "ContainerNotFound"],
  ]) {
    const { db, inTx, createAsset, moveAsset, errors, tables, audit } = service(
      [...assets, row("a1")],
    );
    await assert.rejects(
      createAsset(db, {
        ...actor,
        fields: { ...withoutPlace, code: "BX-05", containerId: CART },
      }),
      (error) => error instanceof errors[refusal],
      refusal,
    );
    await assert.rejects(
      inTx((tx) => moveInto(tx, moveAsset, "a1", { containerId: CART })),
      (error) => error instanceof errors[refusal],
      refusal,
    );
    assert.equal(tables.asset.length, assets.length + 1);
    assert.equal(tables.asset.at(-1).placeId, PLACE);
    assert.deepEqual(audit, []);
  }
});

test("filtering by a place also finds what is inside the carts there, and the list says which cart", async () => {
  const ELSEWHERE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const { db, listAssets, log } = service([
    cart(),
    row(ELSEWHERE, {
      code: "CARRO-2",
      categoryId: MAYOR,
      placeId: OTHER_PLACE,
    }),
    inside("a1", { code: "BX-05" }),
    row("a2", { code: "BX-06" }),
  ]);
  const answered = plain(await listAssets(db, "org-1", { placeId: PLACE }));
  // The list is the query that filters by state; what is inside has no place
  // to match, so it is found through its cart.
  const listQuery = () =>
    log.find(([step, asked]) => step === "asset.findMany" && asked.where.state);
  const [, query] = listQuery();
  assert.deepEqual(plain(query.where.OR), [
    { placeId: { in: [PLACE] } },
    { containerId: { in: [CART] } },
  ]);
  // The cart of what is listed comes with it, to say where each one is.
  assert.deepEqual(answered.containers, [
    { id: CART, code: "CARRO-1", name: "Pitón", placeId: PLACE },
  ]);
  // The carts of other places hold nothing that is looked for here.
  assert.ok(!JSON.stringify(query.where).includes(ELSEWHERE));
  // Without a place, nothing is looked for in carts: one query, as before.
  log.length = 0;
  await listAssets(db, "org-1", { containerId: CART });
  assert.deepEqual(steps(log), ["asset.findMany", "asset.findMany"]);
  assert.equal(listQuery()[1].where.containerId, CART);
});

test("a move puts an asset in a place or inside a cart, leaving it in one of the two", async () => {
  const { inTx, moveAsset, tables, log } = service([cart(), row("a1")]);
  const move = (to) => inTx((tx) => moveInto(tx, moveAsset, "a1", to));
  await move({ containerId: CART });
  assert.deepEqual(
    [tables.asset[1].placeId, tables.asset[1].containerId],
    [null, CART],
  );
  await move({ placeId: OTHER_PLACE });
  assert.deepEqual(
    [tables.asset[1].placeId, tables.asset[1].containerId],
    [OTHER_PLACE, null],
  );
  // Only the location is written, and nothing is recorded here: that is the
  // movement's to do.
  assert.deepEqual(
    log.filter(([step]) => step === "asset.update"),
    [
      [
        "asset.update",
        { where: { id: "a1" }, data: { placeId: null, containerId: CART } },
      ],
      [
        "asset.update",
        {
          where: { id: "a1" },
          data: { placeId: OTHER_PLACE, containerId: null },
        },
      ],
    ],
  );
  assert.ok(!steps(log).includes("audit"));
});

test("a move needs a place of the organization", async () => {
  const { inTx, moveAsset, tables } = service([row("a1")]);
  await assert.rejects(
    inTx((tx) => moveInto(tx, moveAsset, "a1", { placeId: FOREIGN })),
    (error) => error instanceof PlaceNotFound,
  );
  assert.equal(tables.asset[0].placeId, PLACE);
});

test("Material Mayor is never put inside a cart, and a cart never inside another", async () => {
  const {
    db,
    inTx,
    createAsset,
    moveAsset,
    updateAsset,
    errors,
    tables,
    audit,
  } = service([
    cart(),
    row("a1", { code: "BX-06", categoryId: MAYOR }),
    inside("a2", { code: "BX-07" }),
  ]);
  const refused = (promise) =>
    assert.rejects(promise, (error) => error instanceof errors.NotContainable);
  await refused(
    createAsset(db, {
      ...actor,
      fields: {
        ...withoutPlace,
        code: "BX-05",
        categoryId: MAYOR,
        containerId: CART,
      },
    }),
  );
  // Moving a cart into another, and a category of Material Mayor to what is inside.
  await refused(
    inTx((tx) =>
      moveAsset(
        tx,
        "org-1",
        { id: "a1", categoryId: MAYOR },
        { placeId: null, containerId: CART },
      ),
    ),
  );
  await refused(
    updateAsset(db, { ...actor, assetId: "a2", fields: { categoryId: MAYOR } }),
  );
  assert.equal(tables.asset.length, 3);
  assert.deepEqual(audit, []);
});

test("a cart that has contents stays in Material Mayor", async () => {
  const withContents = service([cart(), inside("a1", { code: "BX-05" })]);
  await assert.rejects(
    withContents.updateAsset(withContents.db, {
      ...actor,
      assetId: CART,
      fields: { categoryId: CATEGORY },
    }),
    (error) => error instanceof withContents.errors.CartHasContents,
  );
  assert.equal(withContents.tables.asset[0].categoryId, MAYOR);
  // What was deleted inside it is not contents, and an empty cart changes.
  for (const assets of [
    [cart()],
    [cart(), inside("a1", { deletedAt: new Date(0) })],
  ]) {
    const empty = service(assets);
    await empty.updateAsset(empty.db, {
      ...actor,
      assetId: CART,
      fields: { categoryId: CATEGORY },
    });
    assert.equal(empty.tables.asset[0].categoryId, CATEGORY);
  }
});

test("a baja takes what is inside a cart out to the cart's place, in the same change", async () => {
  const { db, decommissionAsset, tables, audit, log } = service([
    cart({ placeId: OTHER_PLACE }),
    inside("a1", { code: "BX-05" }),
  ]);
  await decommissionAsset(db, { ...actor, assetId: "a1", fields: baja }, clock);
  assert.deepEqual(
    log.find(([step]) => step === "asset.update"),
    [
      "asset.update",
      {
        where: { id: "a1" },
        data: {
          state: "DE_BAJA",
          decommissionedOn: "2026-03-04T00:00:00.000Z",
          decommissionReason: baja.decommissionReason,
          containerId: null,
          placeId: OTHER_PLACE,
        },
      },
    ],
  );
  assert.deepEqual(
    [tables.asset[1].placeId, tables.asset[1].containerId],
    [OTHER_PLACE, null],
  );
  assert.deepEqual(
    audit.map(({ before, after }) => [before, after]),
    [
      [
        { state: "OPERATIVO", containerId: CART },
        { state: "DE_BAJA", ...baja, containerId: null, placeId: OTHER_PLACE },
      ],
    ],
  );
});

test("a cart with contents is not retired nor deleted until it is emptied", async () => {
  const { db, decommissionAsset, deleteAsset, errors, tables, audit, log } =
    service([cart(), inside("a1", { code: "BX-05" })]);
  for (const act of [
    () =>
      decommissionAsset(db, { ...actor, assetId: CART, fields: baja }, clock),
    () => deleteAsset(db, { ...actor, assetId: CART }, clock),
  ])
    await assert.rejects(
      act(),
      (error) => error instanceof errors.CartHasContents,
    );
  assert.equal(tables.asset[0].state, "OPERATIVO");
  assert.equal(tables.asset[0].deletedAt, null);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).includes("asset.update"));
  // Emptied, by taking out or deleting what was inside, it can be either.
  for (const emptied of [
    { deletedAt: new Date(0) },
    { placeId: PLACE, containerId: null },
  ]) {
    const one = service([cart(), inside("a1", { code: "BX-05", ...emptied })]);
    await one.decommissionAsset(
      one.db,
      { ...actor, assetId: CART, fields: baja },
      clock,
    );
    assert.equal(one.tables.asset[0].state, "DE_BAJA");
    const two = service([cart(), inside("a1", { code: "BX-05", ...emptied })]);
    await two.deleteAsset(two.db, { ...actor, assetId: CART }, clock);
    assert.equal(two.tables.asset[0].deletedAt, NOW);
  }
});

// --- Movements: where an asset is changes with a transfer, never with an edit.

const PERSON = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** What is held now: the asset is with the person, until a movement closes it. */
const assignment = (assetId, record = {}) => ({
  id: `assignment-${assetId}`,
  organizationId: "org-1",
  assetId,
  personId: PERSON,
  openedById: `movement-${assetId}`,
  closedById: null,
  ...record,
});
const movement = (assetId, record = {}) => ({
  id: `movement-${assetId}`,
  organizationId: "org-1",
  assetId,
  kind: "ASIGNACION",
  ...record,
});

test("the edit of an asset leaves its place: a place or a cart is refused, whatever else is sent", async () => {
  const { db, updateAsset, errors, transactions, tables, audit } = service([
    cart(),
    row("a1", full),
    inside("a2", { code: "BX-05" }),
  ]);
  const before = plain(tables.asset);
  for (const fields of [
    { placeId: OTHER_PLACE },
    { placeId: PLACE },
    { placeId: null },
    { containerId: CART },
    { containerId: null },
    { name: "Otro", placeId: OTHER_PLACE },
    { name: "Otro", containerId: CART },
  ])
    for (const assetId of ["a1", "a2"])
      await assert.rejects(
        updateAsset(db, { ...actor, assetId, fields }),
        (error) => error instanceof errors.InvalidAsset,
        `${assetId} ${JSON.stringify(fields)}`,
      );
  // Refused as read, so nothing was opened, written or recorded.
  assert.deepEqual(plain(transactions), []);
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
});

test("an asset that is assigned is not retired until it comes back", async () => {
  const held = service([row("a1"), row("a2", { code: "BX-05" })], undefined, {
    assignments: [
      assignment("a1"),
      // One that came back is history, not a hold.
      assignment("a2", { closedById: "movement-back" }),
    ],
  });
  const before = plain(held.tables.asset);
  await assert.rejects(
    held.decommissionAsset(
      held.db,
      { ...actor, assetId: "a1", fields: baja },
      clock,
    ),
    (error) =>
      error instanceof held.AssetAssigned &&
      error.message ===
        "An assigned asset cannot be decommissioned until it is returned",
  );
  assert.deepEqual(plain(held.tables.asset), before);
  assert.deepEqual(held.audit, []);
  assert.ok(!steps(held.log).includes("asset.update"));
  // Back, it is retired as any other.
  const answered = await held.decommissionAsset(
    held.db,
    { ...actor, assetId: "a2", fields: baja },
    clock,
  );
  assert.equal(answered.state, "DE_BAJA");
  assert.equal(held.audit.length, 1);
});

test("S9.3: an assigned asset does not become Material Mayor, the group of the carts, until it comes back", async () => {
  const held = service(
    [row("a1"), row("a2", { code: "BX-05" }), row("a3", { code: "BX-06" })],
    undefined,
    {
      assignments: [
        assignment("a1"),
        // One that came back is history, not a hold.
        assignment("a2", { closedById: "movement-back" }),
      ],
    },
  );
  const { db, updateAsset, tables, audit, log } = held;
  const before = plain(tables.asset);
  await assert.rejects(
    updateAsset(db, {
      ...actor,
      assetId: "a1",
      fields: { name: "Otro", categoryId: MAYOR },
    }),
    (error) =>
      error instanceof held.AssetAssigned &&
      error.message ===
        "An assigned asset cannot change to Material Mayor until it is returned",
  );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).includes("asset.update"));
  // What it did before still holds: a held asset changes to a category that is
  // not Material Mayor, and is edited as any other.
  const changed = await updateAsset(db, {
    ...actor,
    assetId: "a1",
    fields: { categoryId: OTHER_CATEGORY },
  });
  assert.equal(changed.categoryId, OTHER_CATEGORY);
  await updateAsset(db, { ...actor, assetId: "a1", fields: { name: "Otro" } });
  // An asset that came back, or never was held, becomes Material Mayor.
  for (const assetId of ["a2", "a3"]) {
    const became = await updateAsset(db, {
      ...actor,
      assetId,
      fields: { categoryId: MAYOR },
    });
    assert.equal(became.categoryId, MAYOR, assetId);
  }
});

test("an asset with any movement is not deleted, assigned or not", async () => {
  const history = service(
    [row("a1"), row("a2", { code: "BX-05" })],
    undefined,
    {
      movements: [movement("a1", { kind: "TRASLADO" })],
      assignments: [assignment("a2")],
    },
  );
  history.tables.movement.push(movement("a2"));
  const before = plain(history.tables.asset);
  for (const assetId of ["a1", "a2"])
    await assert.rejects(
      history.deleteAsset(history.db, { ...actor, assetId }, clock),
      (error) =>
        error instanceof history.AssetHasMovements &&
        error.message ===
          "An asset with movements cannot be deleted: it stays in the history",
      assetId,
    );
  assert.deepEqual(plain(history.tables.asset), before);
  assert.deepEqual(history.audit, []);
  assert.ok(!steps(history.log).includes("asset.update"));
});

test("a movement reads where an asset is and whether it is a cart", async () => {
  const { inTx, readAssetPlacement, AssetNotFound } = service([
    row("a1", { state: "EN_MANTENCION" }),
    cart({ placeId: OTHER_PLACE }),
    inside("a2", { code: "BX-05" }),
    row("a3", { code: "BX-06", deletedAt: new Date(0) }),
    row("a4", { code: "BX-07" }, "org-2"),
  ]);
  const read = (assetId) =>
    inTx(async (tx) => plain(await readAssetPlacement(tx, "org-1", assetId)));
  assert.deepEqual(await read("a1"), {
    id: "a1",
    categoryId: CATEGORY,
    state: "EN_MANTENCION",
    placeId: PLACE,
    containerId: null,
    isCart: false,
  });
  assert.deepEqual(await read(CART), {
    id: CART,
    categoryId: MAYOR,
    state: "OPERATIVO",
    placeId: OTHER_PLACE,
    containerId: null,
    isCart: true,
  });
  assert.deepEqual(await read("a2"), {
    id: "a2",
    categoryId: CATEGORY,
    state: "OPERATIVO",
    placeId: null,
    containerId: CART,
    isCart: false,
  });
  // Deleted, of another organization, or not there.
  for (const assetId of ["a3", "a4", "missing"])
    await assert.rejects(
      read(assetId),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
});

test("the assets a person holds are named by code and name", async () => {
  const { inTx, readAssetLabels } = service([
    row("a1", { name: "Pitón" }),
    row("a2", { code: "BX-05", name: "Hacha" }),
    row("a3", { code: "BX-06" }, "org-2"),
  ]);
  assert.deepEqual(
    await inTx(async (tx) =>
      plain(await readAssetLabels(tx, "org-1", ["a2", "a1", "a3"])),
    ),
    [
      { id: "a1", code: "BX-04", name: "Pitón" },
      { id: "a2", code: "BX-05", name: "Hacha" },
    ],
  );
  assert.deepEqual(
    plain(await inTx((tx) => readAssetLabels(tx, "org-1", []))),
    [],
  );
});

test("a cart is a Material Mayor asset in a place, not retired, and holds no Material Mayor", () => {
  const { canHold, isContainable, isCartGroup } = cartRules();
  const cart = {
    group: "MaterialMayor",
    state: "OPERATIVO",
    containerId: null,
  };
  assert.equal(canHold(cart), true);
  assert.equal(canHold({ ...cart, state: "EN_MANTENCION" }), true);
  for (const other of [
    { group: "MaterialMenor" },
    { group: "EppEra" },
    { group: undefined },
    { state: "DE_BAJA" },
    // One level only: what is inside another holds nothing.
    { containerId: "another" },
  ])
    assert.equal(canHold({ ...cart, ...other }), false, JSON.stringify(other));
  assert.equal(isCartGroup("MaterialMayor"), true);
  assert.equal(isContainable("MaterialMayor"), false);
  for (const group of ["MaterialMenor", "EppEra"]) {
    assert.equal(isCartGroup(group), false);
    assert.equal(isContainable(group), true);
  }
});

const batch = (...assets) =>
  assets.map(([fields, cartAt]) => ({ fields, cartAt }));

/** A service whose new assets get identifiers as the database gives them. */
function batching(assets) {
  let added = 0;
  return service(
    assets,
    undefined,
    {},
    {
      asset: () => ({
        id: `77777777-7777-4777-8777-${String(++added).padStart(12, "0")}`,
      }),
    },
  );
}

test("several assets are created at once, a cart before what goes inside it", async () => {
  const { inTx, createAssets, tables, audit, log } = batching();
  const ids = await inTx((tx) =>
    createAssets(
      tx,
      actor,
      batch(
        [{ ...withoutPlace, code: "BX-05" }, 1],
        [{ ...required, code: "CARRO-9", categoryId: MAYOR }],
        [{ ...required, code: "BX-06" }],
      ),
    ),
  );
  assert.equal(tables.asset.length, 3);
  // The identifiers are in the order the assets were given.
  const [inside, held, alone] = plain(ids).map((id) =>
    tables.asset.find((asset) => asset.id === id),
  );
  assert.deepEqual(
    [inside.code, held.code, alone.code],
    ["BX-05", "CARRO-9", "BX-06"],
  );
  assert.equal(inside.containerId, held.id);
  assert.equal(inside.placeId, null);
  assert.equal(held.placeId, PLACE);
  assert.deepEqual(stored(alone), {
    ...required,
    ...empty,
    code: "BX-06",
    codeKey: "bx-06",
    searchKey: "bx-06 piton",
    residualValue: "0n",
  });
  const tokens = tables.asset.map(({ qrToken }) => qrToken);
  assert.equal(new Set(tokens).size, 3);
  for (const token of tokens) assert.equal(qrTokens.readQrToken(token), token);
  // Each is recorded as a creation, all in one statement.
  assert.equal(steps(log).filter((step) => step === "audit.many").length, 1);
  assert.ok(!steps(log).includes("audit"));
  assert.deepEqual(
    audit.find(({ entityId }) => entityId === inside.id),
    {
      ...actor,
      action: "asset.created",
      entityId: inside.id,
      after: {
        ...required,
        ...empty,
        code: "BX-05",
        placeId: null,
        containerId: held.id,
      },
    },
  );
  assert.equal(audit.length, 3);
  assert.ok(tokens.every((token) => !JSON.stringify(audit).includes(token)));
});

test("each of several assets keeps the rules of a single creation", async () => {
  const run = (assets) => {
    const made = batching([row("a1"), cart()]);
    return {
      ...made,
      attempt: made.inTx((tx) => made.createAssets(tx, actor, assets)),
    };
  };
  const one = (fields) => batch([{ ...required, code: "BX-05", ...fields }]);
  for (const [assets, name] of [
    [one({ name: " " }), "InvalidAsset"],
    [one({ cost: 1, residualValue: 2 }), "InvalidAsset"],
    [one({ state: "DE_BAJA" }), "InvalidAsset"],
    [one({ categoryId: FOREIGN }), "CategoryNotFound"],
    [one({ placeId: FOREIGN }), "PlaceNotFound"],
    [one({ code: "bx-04" }), "AssetCodeTaken"],
    // The second of the batch finds the code of the first taken.
    [
      batch([{ ...required, code: "BX-05" }], [{ ...required, code: "bx-05" }]),
      "AssetCodeTaken",
    ],
    [batch([{ ...withoutPlace, categoryId: MAYOR }, 0]), "InvalidAsset"],
    [
      batch(
        [{ ...required, code: "BX-05" }],
        [{ ...withoutPlace, code: "BX-06" }, 0],
      ),
      "NotACart",
    ],
    [
      batch(
        [{ ...required, code: "C-9", categoryId: MAYOR }],
        [{ ...withoutPlace, code: "C-10", categoryId: MAYOR }, 0],
      ),
      "NotContainable",
    ],
    // What is itself inside a cart holds nothing.
    [
      batch(
        [{ ...withoutPlace, code: "BX-05", containerId: CART }],
        [{ ...withoutPlace, code: "BX-06" }, 0],
      ),
      "NotACart",
    ],
  ]) {
    const { attempt, audit } = run(assets);
    await assert.rejects(
      attempt,
      (error) => error.constructor.name === name,
      `${name}: ${JSON.stringify(assets)}`,
    );
    assert.deepEqual(audit, []);
  }
});

test("the assets that hold a code are found by its key, but not deleted ones", async () => {
  const { inTx, findAssetsByCode, log } = service([
    row("a1"),
    row("a2", { code: "Pitón-1", state: "EN_MANTENCION" }),
    row("a3", { code: "BX-05", deletedAt: new Date(0) }),
    row("a4", { code: "BX-06" }, "org-2"),
  ]);
  assert.deepEqual(
    plain(
      await inTx((tx) =>
        findAssetsByCode(tx, "org-1", [
          "bx-04",
          "PITÓN-1",
          "BX-05",
          "BX-06",
          "bx-04",
        ]),
      ),
    ),
    [
      {
        id: "a1",
        codeKey: "bx-04",
        categoryId: CATEGORY,
        state: "OPERATIVO",
        containerId: null,
      },
      {
        id: "a2",
        codeKey: "pitón-1",
        categoryId: CATEGORY,
        state: "EN_MANTENCION",
        containerId: null,
      },
    ],
  );
  const asked = log.length;
  assert.deepEqual(
    plain(await inTx((tx) => findAssetsByCode(tx, "org-1", []))),
    [],
  );
  assert.equal(log.length, asked);
});

test("a write that finds a unique value taken runs once more, and only once", async () => {
  const { onceMoreIfTaken } = service();
  for (const [errors, runs, answer] of [
    [[], 1, "done"],
    [[taken()], 2, "done"],
    [[taken(), taken()], 2, "P2002"],
    [[new Error("down")], 1, "down"],
  ]) {
    let ran = 0;
    const result = await onceMoreIfTaken(async () => {
      ran += 1;
      const error = errors.shift();
      if (error) throw error;
      return "done";
    }).catch((error) => error.code ?? error.message);
    assert.equal(ran, runs);
    assert.equal(result, answer);
  }
});

// --- Maintenance: the state of an asset follows its orders.

const REASON = "Activo registrado en mantención";
/** An order of an asset, open unless it says otherwise. */
const order = (assetId, record = {}, organizationId = "org-1") => ({
  id: `order-${assetId}`,
  organizationId,
  assetId,
  kind: "CORRECTIVA",
  status: "ABIERTA",
  ...record,
});

test("S7.7: an asset created in maintenance opens a corrective order with a fixed reason, in the same change", async () => {
  const { db, createAsset, tables, audit, log } = service();
  const created = await createAsset(db, {
    ...actor,
    fields: { ...required, state: "EN_MANTENCION" },
  });
  assert.equal(created.state, "EN_MANTENCION");
  assert.deepEqual(plain(tables.workOrder), [
    {
      id: "new-2",
      organizationId: "org-1",
      assetId: "new-1",
      kind: "CORRECTIVA",
      reason: REASON,
      openedByAccountId: "account-1",
    },
  ]);
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "asset.created",
      entityId: "new-1",
      after: { ...required, ...empty, state: "EN_MANTENCION" },
    },
    {
      ...actor,
      action: "work_order.opened",
      entityId: "new-2",
      after: {
        assetId: "new-1",
        kind: "CORRECTIVA",
        planId: null,
        assetState: "EN_MANTENCION",
      },
    },
  ]);
  assert.deepEqual(steps(log).slice(-4), [
    "asset.create",
    "audit",
    "workOrder.create",
    "audit",
  ]);
});

test("S7.7: an asset created in operation opens no order", async () => {
  const { db, createAsset, tables, audit, log } = service();
  await createAsset(db, { ...actor, fields: required });
  assert.deepEqual(tables.workOrder, []);
  assert.equal(audit.length, 1);
  assert.ok(!steps(log).includes("workOrder.create"));
});

test("S7.7: each asset created in maintenance with others opens an order, recorded with the rest", async () => {
  const { inTx, createAssets, tables, audit, log } = batching();
  const ids = await inTx((tx) =>
    createAssets(
      tx,
      actor,
      batch(
        [{ ...required, code: "BX-05" }],
        [{ ...required, code: "BX-06", state: "EN_MANTENCION" }],
        [{ ...required, code: "BX-07", state: "EN_MANTENCION" }],
      ),
    ),
  );
  const [operative, first, second] = plain(ids);
  assert.deepEqual(
    plain(tables.workOrder).map(({ assetId, kind, reason }) => [
      assetId,
      kind,
      reason,
    ]),
    [
      [first, "CORRECTIVA", REASON],
      [second, "CORRECTIVA", REASON],
    ],
  );
  assert.ok(tables.workOrder.every(({ assetId }) => assetId !== operative));
  // All of it in one statement, each order after the asset that has it.
  assert.equal(steps(log).filter((step) => step === "audit.many").length, 1);
  assert.deepEqual(
    audit.map(({ action, after }) => [action, after.assetId ?? null]),
    [
      ["asset.created", null],
      ["asset.created", null],
      ["work_order.opened", first],
      ["asset.created", null],
      ["work_order.opened", second],
    ],
  );
});

test("S7.7: the edit of an asset does not change its state: another one is refused, and what it has is not", async () => {
  const { db, updateAsset, InvalidAsset, tables, audit } = service([
    row("a1"),
    row("a2", { code: "BX-05", state: "EN_MANTENCION" }),
  ]);
  const before = plain(tables.asset);
  for (const [assetId, state] of [
    ["a1", "EN_MANTENCION"],
    ["a2", "OPERATIVO"],
  ])
    for (const fields of [{ state }, { name: "Otro nombre", state }])
      await assert.rejects(
        updateAsset(db, { ...actor, assetId, fields }),
        (error) => error instanceof InvalidAsset,
        `${assetId} ${JSON.stringify(fields)}`,
      );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
  // Sending the state it has is not changing it.
  const same = await updateAsset(db, {
    ...actor,
    assetId: "a2",
    fields: { name: "Otro nombre", state: "EN_MANTENCION" },
  });
  assert.equal(same.name, "Otro nombre");
  assert.equal(same.state, "EN_MANTENCION");
  assert.equal(audit.length, 1);
});

test("S7.6: an asset with an open order is not retired until it is closed", async () => {
  const { db, decommissionAsset, AssetHasOpenWorkOrder, tables, audit } =
    service(
      [
        row("a1", { acquisitionDate: "2020-03-01" }),
        row("a2", { code: "BX-05", acquisitionDate: "2020-03-01" }),
        row("a3", { code: "BX-06", acquisitionDate: "2020-03-01" }),
      ],
      undefined,
      {
        orders: [
          order("a1"),
          order("a2", { status: "REALIZADA", id: "o2" }),
          order("a2", { status: "ANULADA", id: "o3" }),
          // Another organization's order is not this asset's.
          order("a3", {}, "org-2"),
        ],
      },
    );
  const decommission = (assetId) =>
    decommissionAsset(db, { ...actor, assetId, fields: baja }, clock);
  await assert.rejects(
    decommission("a1"),
    (error) =>
      error instanceof AssetHasOpenWorkOrder &&
      error.message ===
        "An asset with an open work order cannot be decommissioned until it is closed",
  );
  assert.equal(tables.asset[0].state, "OPERATIVO");
  assert.deepEqual(audit, []);
  // What was carried out or cancelled is history, not a reason to wait.
  for (const assetId of ["a2", "a3"]) {
    const retiredAsset = await decommission(assetId);
    assert.equal(retiredAsset.state, "DE_BAJA", assetId);
  }
});

test("S7.6: an asset with an inspection is not deleted, even one that opened no order", async () => {
  const { db, deleteAsset, AssetHasInspections, tables, audit, log } = service(
    [row("a1"), row("a2", { code: "BX-05" }), row("a3", { code: "BX-06" })],
    undefined,
    {
      inspections: [
        { id: "i1", organizationId: "org-1", assetId: "a1" },
        { id: "i2", organizationId: "org-2", assetId: "a2" },
      ],
    },
  );
  const before = plain(tables.asset);
  await assert.rejects(
    deleteAsset(db, { ...actor, assetId: "a1" }, clock),
    (error) =>
      error instanceof AssetHasInspections &&
      error.message ===
        "An asset with inspections cannot be deleted: it stays in the history",
  );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).includes("asset.update"));
  // An inspection of another organization says nothing about this asset.
  for (const assetId of ["a2", "a3"])
    await deleteAsset(db, { ...actor, assetId }, clock);
  assert.ok(tables.asset[1].deletedAt && tables.asset[2].deletedAt);
});

test("S6, S7.6: an asset with any order is not deleted, whether it is open or not", async () => {
  const { db, deleteAsset, AssetHasWorkOrders, tables, audit, log } = service(
    [
      row("a1"),
      row("a2", { code: "BX-05" }),
      row("a3", { code: "BX-06" }),
      row("a4", { code: "BX-07" }),
    ],
    undefined,
    {
      orders: [
        order("a1"),
        order("a2", { status: "REALIZADA", id: "o2" }),
        order("a3", {}, "org-2"),
      ],
    },
  );
  const before = plain(tables.asset);
  for (const assetId of ["a1", "a2"])
    await assert.rejects(
      deleteAsset(db, { ...actor, assetId }, clock),
      (error) =>
        error instanceof AssetHasWorkOrders &&
        error.message ===
          "An asset with work orders cannot be deleted: it stays in the history",
      assetId,
    );
  assert.deepEqual(plain(tables.asset), before);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).includes("asset.update"));
  // One with no orders of its own is deleted as before.
  for (const assetId of ["a3", "a4"])
    await deleteAsset(db, { ...actor, assetId }, clock);
  assert.ok(tables.asset[2].deletedAt && tables.asset[3].deletedAt);
});
