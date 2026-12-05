const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/inventario";
const shared = load("common/display-name.ts");
const domain = () =>
  load(`${MODULE}/dominio/category.ts`, {
    "../../../common/display-name": shared,
  });

const STARTING = [
  ["MaterialMayor", "Carro bomba"],
  ["MaterialMayor", "Carro escala"],
  ["MaterialMayor", "Unidad de rescate"],
  ["MaterialMayor", "Vehículo"],
  ["MaterialMenor", "Pitón"],
  ["MaterialMenor", "Manguera"],
  ["MaterialMenor", "Motobomba"],
  ["MaterialMenor", "Generador"],
  ["EppEra", "ERA"],
  ["EppEra", "Cilindro"],
  ["EppEra", "Máscara"],
  ["EppEra", "Casco"],
  ["EppEra", "Uniforme estructural"],
];

test("a category belongs to one of exactly three groups", () => {
  const { ASSET_GROUPS, isAssetGroup } = domain();
  assert.deepEqual(Object.values(plain(ASSET_GROUPS)), [
    "MaterialMayor",
    "MaterialMenor",
    "EppEra",
  ]);
  for (const group of Object.values(ASSET_GROUPS))
    assert.equal(isAssetGroup(group), true);
  for (const other of [
    "materialmayor",
    "Material Mayor",
    "",
    "toString",
    undefined,
    null,
    1,
    ["EppEra"],
  ])
    assert.equal(isAssetGroup(other), false, String(other));
});

test("categories are named by the rule shared with places", () => {
  const { categoryName, categoryNameKey } = domain();
  assert.equal(categoryName, shared.displayName);
  assert.equal(categoryNameKey, shared.displayNameKey);
});

test("the starting list is seeded in the transaction it is given", async () => {
  const rules = domain();
  const { seedStartingCategories } = load(
    `${MODULE}/aplicacion/starting-categories.ts`,
    { "../dominio/category": rules },
  );
  const written = [];
  await seedStartingCategories(
    { category: { createMany: async (args) => written.push(args) } },
    "org-1",
  );
  assert.equal(written.length, 1);
  assert.deepEqual(
    plain(written[0].data),
    STARTING.map(([group, name]) => ({
      organizationId: "org-1",
      group,
      name,
      nameKey: name.toLowerCase(),
    })),
  );
  const lost = new Error("no seeding");
  await assert.rejects(
    seedStartingCategories(
      {
        category: {
          createMany: async () => {
            throw lost;
          },
        },
      },
      "org-1",
    ),
    (error) => error === lost,
  );
});

class NotAnInventoryManager extends Error {}

function service(categories = [], assets = [], assignments = []) {
  const fake = fakeDatabase({
    category: categories,
    asset: assets,
    assignment: assignments,
  });
  const actorRole = { manages: true };
  const loaded = load(`${MODULE}/aplicacion/categories.ts`, {
    ...fake.modules,
    "../dominio/category": domain(),
    "../../organizaciones": {
      lockOrganization: async (_tx, organizationId) => {
        fake.log.push(["lock", organizationId]);
      },
      assertStillManagesInventory: async (_tx, organizationId, accountId) => {
        fake.log.push(["recheck", organizationId, accountId]);
        if (!actorRole.manages) throw new NotAnInventoryManager();
      },
    },
  });
  const { CategoryGroupInUse } = loaded;
  return { ...fake, ...loaded, actorRole, errors: { CategoryGroupInUse } };
}

const row = (id, name, group = "EppEra", organizationId = "org-1") => ({
  id,
  organizationId,
  group,
  name,
  nameKey: name.toLowerCase(),
});
const actor = { organizationId: "org-1", actorAccountId: "account-1" };
const steps = (log) => log.map(([step]) => step);

test("creating a category stores its trimmed name and records it", async () => {
  const { db, createCategory, tables, audit, log, transactions } = service();
  const created = await createCategory(db, {
    ...actor,
    group: "MaterialMenor",
    name: "  Escala Manual ",
  });
  assert.deepEqual(plain(created), {
    id: "new-1",
    group: "MaterialMenor",
    name: "Escala Manual",
  });
  assert.deepEqual(plain(tables.category), [
    {
      id: "new-1",
      organizationId: "org-1",
      group: "MaterialMenor",
      name: "Escala Manual",
      nameKey: "escala manual",
    },
  ]);
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "category.created",
      entityId: "new-1",
      after: { name: "Escala Manual", group: "MaterialMenor" },
    },
  ]);
  // The name is checked only once the organization is locked.
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "category.findFirst",
    "category.create",
    "audit",
  ]);
  assert.equal(transactions[0].isolationLevel, "ReadCommitted");
});

test("a category name is unique in the organization, ignoring case", async () => {
  const { db, createCategory, CategoryNameTaken, tables, audit } = service([
    row("c1", "Máscara"),
  ]);
  for (const name of ["Máscara", "MÁSCARA", " máscara "])
    await assert.rejects(
      createCategory(db, { ...actor, group: "MaterialMenor", name }),
      (error) => error instanceof CategoryNameTaken,
      name,
    );
  assert.equal(tables.category.length, 1);
  assert.deepEqual(audit, []);
});

test("an unusable name opens no transaction", async () => {
  const { db, createCategory, updateCategory, InvalidCategoryName, ...fake } =
    service([row("c1", "Casco")]);
  for (const attempt of [
    () => createCategory(db, { ...actor, group: "EppEra", name: "  " }),
    () => updateCategory(db, { ...actor, categoryId: "c1", name: "a\nb" }),
  ])
    await assert.rejects(
      attempt(),
      (error) => error instanceof InvalidCategoryName,
    );
  assert.deepEqual(fake.transactions, []);
  assert.deepEqual(fake.audit, []);
});

test("renaming or regrouping a category records what it was", async () => {
  const { db, updateCategory, tables, audit, log } = service([
    row("c1", "Casco"),
  ]);
  const renamed = await updateCategory(db, {
    ...actor,
    categoryId: "c1",
    name: " Casco forestal ",
  });
  assert.deepEqual(plain(renamed), {
    id: "c1",
    group: "EppEra",
    name: "Casco forestal",
  });
  assert.equal(tables.category[0].nameKey, "casco forestal");
  assert.deepEqual(log.slice(0, 2), [
    ["lock", "org-1"],
    ["recheck", "org-1", "account-1"],
  ]);
  await updateCategory(db, {
    ...actor,
    categoryId: "c1",
    group: "MaterialMenor",
  });
  assert.equal(tables.category[0].group, "MaterialMenor");
  assert.equal(tables.category[0].name, "Casco forestal");
  // Only the case changes: its own key is not a conflict.
  await updateCategory(db, {
    ...actor,
    categoryId: "c1",
    name: "CASCO forestal",
  });
  assert.equal(tables.category[0].name, "CASCO forestal");
  const entry = (before, after) => ({
    ...actor,
    action: "category.updated",
    entityId: "c1",
    before: { name: before[0], group: before[1] },
    after: { name: after[0], group: after[1] },
  });
  assert.deepEqual(audit, [
    entry(["Casco", "EppEra"], ["Casco forestal", "EppEra"]),
    entry(["Casco forestal", "EppEra"], ["Casco forestal", "MaterialMenor"]),
    entry(
      ["Casco forestal", "MaterialMenor"],
      ["CASCO forestal", "MaterialMenor"],
    ),
  ]);
});

test("a category keeps the group its carts and what is inside them need", async () => {
  const assetIn = (id, categoryId, containerId = null, deletedAt = null) => ({
    id,
    organizationId: "org-1",
    categoryId,
    containerId,
    deletedAt,
  });
  const categories = () => [
    row("kind-cart", "Carro", "MaterialMayor"),
    row("kind-thing", "Manguera", "MaterialMenor"),
    row("kind-free", "Casco", "EppEra"),
  ];
  const assets = (deletedAt = null) => [
    assetIn("cart", "kind-cart"),
    assetIn("thing", "kind-thing", "cart", deletedAt),
  ];
  const { db, updateCategory, errors, tables, audit } = service(
    categories(),
    assets(),
  );
  const refused = (categoryId, group, reason) =>
    assert.rejects(
      updateCategory(db, { ...actor, categoryId, group }),
      (error) =>
        error instanceof errors.CategoryGroupInUse &&
        reason.test(error.message),
      `${categoryId} to ${group}`,
    );
  // Carts that hold something stay Material Mayor, and what is inside is not.
  await refused("kind-cart", "MaterialMenor", /must stay Material Mayor/);
  await refused("kind-cart", "EppEra", /must stay Material Mayor/);
  await refused("kind-thing", "MaterialMayor", /cannot be Material Mayor/);
  assert.deepEqual(
    tables.category.map(({ group }) => group),
    ["MaterialMayor", "MaterialMenor", "EppEra"],
  );
  assert.deepEqual(audit, []);
  // A rename is not a change of group, and a category with none of either is free.
  await updateCategory(db, {
    ...actor,
    categoryId: "kind-cart",
    name: "Carros",
  });
  await updateCategory(db, {
    ...actor,
    categoryId: "kind-free",
    group: "MaterialMayor",
  });
  await updateCategory(db, {
    ...actor,
    categoryId: "kind-free",
    group: "MaterialMenor",
  });
  assert.equal(tables.category[0].name, "Carros");
  // What was deleted inside a cart does not hold anything.
  const emptied = service(categories(), assets(new Date(0)));
  await emptied.updateCategory(emptied.db, {
    ...actor,
    categoryId: "kind-cart",
    group: "MaterialMenor",
  });
  await emptied.updateCategory(emptied.db, {
    ...actor,
    categoryId: "kind-thing",
    group: "MaterialMayor",
  });
  assert.deepEqual(
    emptied.tables.category.map(({ group }) => group),
    ["MaterialMenor", "MaterialMayor", "EppEra"],
  );
});

test("S9.3: a category of assets someone holds does not become Material Mayor", async () => {
  const asset = (id, categoryId) => ({
    id,
    organizationId: "org-1",
    categoryId,
    containerId: null,
    deletedAt: null,
  });
  const held = (id, assetId, closedById = null) => ({
    id,
    organizationId: "org-1",
    assetId,
    closedById,
  });
  const { db, updateCategory, errors, tables, audit } = service(
    [row("kind-held", "Casco"), row("kind-back", "Linterna")],
    [asset("helmet", "kind-held"), asset("torch", "kind-back")],
    [held("a1", "helmet"), held("a2", "torch", "m2")],
  );
  await assert.rejects(
    updateCategory(db, {
      ...actor,
      categoryId: "kind-held",
      group: "MaterialMayor",
    }),
    (error) =>
      error instanceof errors.CategoryGroupInUse &&
      /assigned assets cannot be Material Mayor/.test(error.message),
  );
  assert.equal(tables.category[0].group, "EppEra");
  assert.deepEqual(audit, []);
  // Another group is not a cart, and what was returned is held by no one.
  await updateCategory(db, {
    ...actor,
    categoryId: "kind-held",
    group: "MaterialMenor",
  });
  await updateCategory(db, {
    ...actor,
    categoryId: "kind-back",
    group: "MaterialMayor",
  });
  assert.deepEqual(
    tables.category.map(({ group }) => group),
    ["MaterialMenor", "MaterialMayor"],
  );
});

test("asking for what a category already has changes nothing", async () => {
  const { db, updateCategory, audit, log } = service([row("c1", "Casco")]);
  const same = await updateCategory(db, {
    ...actor,
    categoryId: "c1",
    name: "Casco",
    group: "EppEra",
  });
  assert.deepEqual(plain(same), { id: "c1", group: "EppEra", name: "Casco" });
  assert.equal(steps(log).includes("category.update"), false);
  assert.deepEqual(audit, []);
});

test("a category cannot take another's name, nor be another organization's", async () => {
  const {
    db,
    updateCategory,
    CategoryNameTaken,
    CategoryNotFound,
    tables,
    audit,
  } = service([
    row("c1", "Casco"),
    row("c2", "Cilindro"),
    row("c3", "Ajena", "EppEra", "org-2"),
  ]);
  await assert.rejects(
    updateCategory(db, { ...actor, categoryId: "c1", name: "cilindro" }),
    (error) => error instanceof CategoryNameTaken,
  );
  for (const categoryId of ["c3", "missing"])
    await assert.rejects(
      updateCategory(db, { ...actor, categoryId, name: "Mía" }),
      (error) => error instanceof CategoryNotFound,
    );
  assert.deepEqual(
    tables.category.map(({ name }) => name),
    ["Casco", "Cilindro", "Ajena"],
  );
  assert.deepEqual(audit, []);
});

test("categories are listed by group and then name", async () => {
  const { db, listCategories, log } = service([row("c1", "Casco")]);
  assert.deepEqual(plain(await listCategories(db, "org-1")), [
    { id: "c1", group: "EppEra", name: "Casco" },
  ]);
  assert.deepEqual(log, [
    ["category.findMany", { orderBy: [{ group: "asc" }, { nameKey: "asc" }] }],
  ]);
});

test("whoever stopped managing inventory changes no category", async () => {
  const { db, createCategory, updateCategory, actorRole, tables, audit, log } =
    service([row("c1", "Casco")]);
  actorRole.manages = false;
  for (const attempt of [
    () => createCategory(db, { ...actor, group: "EppEra", name: "Visor" }),
    () => updateCategory(db, { ...actor, categoryId: "c1", name: "Visor" }),
    // Not even to learn what is there or what is taken.
    () => updateCategory(db, { ...actor, categoryId: "c1", name: "Casco" }),
    () => updateCategory(db, { ...actor, categoryId: "no", name: "Visor" }),
  ])
    await assert.rejects(
      attempt(),
      (error) => error instanceof NotAnInventoryManager,
    );
  assert.deepEqual(plain(tables.category), [row("c1", "Casco")]);
  assert.deepEqual(audit, []);
  assert.deepEqual(
    [...new Set(steps(log))],
    ["lock", "recheck"],
    "nothing is read or written after the refusal",
  );
});

test("the import reads each category by the key of its name", async () => {
  const { db, readCategoryKeys, modules } = service([
    row("c1", "ERA"),
    row("c2", "Carro", "MaterialMayor"),
    row("c3", "Ajena", "EppEra", "org-2"),
  ]);
  const { inOrganization } = modules["../../../common/organization-scope"];
  assert.deepEqual(
    plain(await inOrganization(db, "org-1", (tx) => readCategoryKeys(tx))),
    [
      { id: "c1", nameKey: "era", group: "EppEra" },
      { id: "c2", nameKey: "carro", group: "MaterialMayor" },
    ],
  );
});
