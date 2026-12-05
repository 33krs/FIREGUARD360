const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/organizaciones";
const shared = load("common/display-name.ts");
const domain = () =>
  load(`${MODULE}/dominio/place.ts`, {
    "../../../common/display-name": shared,
  });

test("places are named by the rule shared with categories", () => {
  const { placeName, placeNameKey } = domain();
  assert.equal(placeName, shared.displayName);
  assert.equal(placeNameKey, shared.displayNameKey);
});

test("a place is within itself and every place below it, nothing else", () => {
  const { isWithin } = domain();
  // a > b > c, and d apart.
  const parents = new Map([
    ["a", null],
    ["b", "a"],
    ["c", "b"],
    ["d", null],
  ]);
  for (const inside of ["a", "b", "c"])
    assert.equal(isWithin(parents, inside, "a"), true, inside);
  assert.equal(isWithin(parents, "c", "b"), true);
  assert.equal(isWithin(parents, "a", "b"), false);
  assert.equal(isWithin(parents, "d", "a"), false);
  assert.equal(isWithin(parents, "a", "d"), false);
  // Data that already loops ends instead of running forever.
  const looped = new Map([
    ["x", "y"],
    ["y", "x"],
  ]);
  assert.equal(isWithin(looped, "x", "z"), false);
});

const row = (id, name, parentId = null, organizationId = "org-1") => ({
  id,
  organizationId,
  parentId,
  name,
  nameKey: name.toLowerCase(),
});

class NotAnInventoryManager extends Error {}

function service(places = []) {
  const fake = fakeDatabase({ place: places });
  const actorRole = { manages: true };
  const loaded = load(`${MODULE}/aplicacion/places.ts`, {
    ...fake.modules,
    "../dominio/place": domain(),
    "./organization-lock": {
      lockOrganization: async (_tx, organizationId) => {
        fake.log.push(["lock", organizationId]);
      },
    },
    "./inventory-manager": {
      assertStillManagesInventory: async (_tx, organizationId, accountId) => {
        fake.log.push(["recheck", organizationId, accountId]);
        if (!actorRole.manages) throw new NotAnInventoryManager();
      },
    },
  });
  return { ...fake, ...loaded, actorRole };
}

const actor = { organizationId: "org-1", actorAccountId: "account-1" };
const steps = (log) => log.map(([step]) => step);
// Cuartel > Bodega > Estante, and a separate root.
const tree = () => [
  row("p1", "Cuartel"),
  row("p2", "Bodega", "p1"),
  row("p3", "Estante", "p2"),
  row("p4", "Carro"),
  row("x1", "Ajeno", null, "org-2"),
];

test("a place can be required to be of the organization", async () => {
  const { db, modules, assertPlaceExists, PlaceNotFound } = service(tree());
  const { inOrganization } = modules["../../../common/organization-scope"];
  await inOrganization(db, "org-1", async (tx) => {
    await assertPlaceExists(tx, "org-1", "p2");
    for (const placeId of ["x1", "missing"])
      await assert.rejects(
        assertPlaceExists(tx, "org-1", placeId),
        (error) => error instanceof PlaceNotFound,
        placeId,
      );
  });
});

test("creating a root or a child stores it and records it", async () => {
  const { db, createPlace, tables, audit, log, transactions } = service();
  const root = await createPlace(db, {
    ...actor,
    name: " Cuartel ",
    parentId: null,
  });
  assert.deepEqual(plain(root), {
    id: "new-1",
    parentId: null,
    name: "Cuartel",
  });
  const child = await createPlace(db, {
    ...actor,
    name: "Bodega",
    parentId: "new-1",
  });
  assert.deepEqual(plain(child), {
    id: "new-2",
    parentId: "new-1",
    name: "Bodega",
  });
  assert.deepEqual(
    plain(tables.place),
    [
      ["new-1", null, "Cuartel"],
      ["new-2", "new-1", "Bodega"],
    ].map(([id, parentId, name]) => ({
      id,
      organizationId: "org-1",
      parentId,
      name,
      nameKey: name.toLowerCase(),
    })),
  );
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "place.created",
      entityId: "new-1",
      after: { name: "Cuartel", parentId: null },
    },
    {
      ...actor,
      action: "place.created",
      entityId: "new-2",
      after: { name: "Bodega", parentId: "new-1" },
    },
  ]);
  assert.deepEqual(log.slice(0, 2), [
    ["lock", "org-1"],
    ["recheck", "org-1", "account-1"],
  ]);
  assert.equal(transactions[0].isolationLevel, "ReadCommitted");
});

test("sibling names are unique ignoring case, roots included", async () => {
  const { db, createPlace, PlaceNameTaken, tables, audit } = service(tree());
  for (const [name, parentId] of [
    ["CUARTEL", null],
    ["carro", null],
    ["bodega", "p1"],
  ])
    await assert.rejects(
      createPlace(db, { ...actor, name, parentId }),
      (error) => error instanceof PlaceNameTaken,
      name,
    );
  assert.equal(tables.place.length, 5);
  assert.deepEqual(audit, []);
  // The same name under another parent, or as another organization's root.
  await createPlace(db, { ...actor, name: "Bodega", parentId: "p4" });
  await createPlace(db, { ...actor, name: "Ajeno", parentId: null });
  assert.equal(tables.place.length, 7);
});

test("a parent must be a place of the same organization", async () => {
  const { db, createPlace, updatePlace, ParentPlaceNotFound, tables, audit } =
    service(tree());
  for (const parentId of ["x1", "missing"])
    for (const attempt of [
      () => createPlace(db, { ...actor, name: "Nuevo", parentId }),
      () => updatePlace(db, { ...actor, placeId: "p4", parentId }),
    ])
      await assert.rejects(
        attempt(),
        (error) => error instanceof ParentPlaceNotFound,
        parentId,
      );
  assert.equal(tables.place.length, 5);
  assert.equal(tables.place[3].parentId, null);
  assert.deepEqual(audit, []);
});

test("a place cannot be moved under itself or a place below it", async () => {
  const { db, updatePlace, PlaceCycle, tables, audit, log } = service(tree());
  for (const [placeId, parentId] of [
    ["p1", "p1"],
    ["p1", "p2"],
    ["p1", "p3"],
    ["p2", "p3"],
  ])
    await assert.rejects(
      updatePlace(db, { ...actor, placeId, parentId }),
      (error) => error instanceof PlaceCycle,
      `${placeId} under ${parentId}`,
    );
  assert.deepEqual(
    tables.place.map(({ parentId }) => parentId),
    [null, "p1", "p2", null, null],
  );
  assert.deepEqual(audit, []);
  // The tree is read only after the organization is locked.
  assert.deepEqual(steps(log).slice(0, 2), ["lock", "recheck"]);
});

test("moving and renaming record where the place was", async () => {
  const { db, updatePlace, tables, audit } = service(tree());
  assert.deepEqual(
    plain(await updatePlace(db, { ...actor, placeId: "p3", parentId: "p4" })),
    { id: "p3", parentId: "p4", name: "Estante" },
  );
  await updatePlace(db, { ...actor, placeId: "p3", parentId: null });
  await updatePlace(db, { ...actor, placeId: "p3", name: " Repisa " });
  assert.deepEqual(plain(tables.place[2]), row("p3", "Repisa"));
  const entry = (before, after) => ({
    ...actor,
    action: "place.updated",
    entityId: "p3",
    before: { name: before[0], parentId: before[1] },
    after: { name: after[0], parentId: after[1] },
  });
  assert.deepEqual(audit, [
    entry(["Estante", "p2"], ["Estante", "p4"]),
    entry(["Estante", "p4"], ["Estante", null]),
    entry(["Estante", null], ["Repisa", null]),
  ]);
});

test("a move or rename cannot collide with a sibling", async () => {
  const { db, updatePlace, PlaceNameTaken, PlaceNotFound, tables, audit } =
    service([...tree(), row("p5", "Bodega", "p4"), row("p6", "carro", "p1")]);
  for (const change of [
    { placeId: "p5", parentId: "p1" },
    { placeId: "p6", parentId: null },
    { placeId: "p4", name: "CUARTEL" },
  ])
    await assert.rejects(
      updatePlace(db, { ...actor, ...change }),
      (error) => error instanceof PlaceNameTaken,
      JSON.stringify(change),
    );
  for (const placeId of ["x1", "missing"])
    await assert.rejects(
      updatePlace(db, { ...actor, placeId, name: "Mío" }),
      (error) => error instanceof PlaceNotFound,
    );
  assert.deepEqual(
    tables.place.map(({ name, parentId }) => [name, parentId]),
    [
      ["Cuartel", null],
      ["Bodega", "p1"],
      ["Estante", "p2"],
      ["Carro", null],
      ["Ajeno", null],
      ["Bodega", "p4"],
      ["carro", "p1"],
    ],
  );
  assert.deepEqual(audit, []);
});

test("asking for what a place already has changes nothing", async () => {
  const { db, updatePlace, audit, log } = service(tree());
  const same = await updatePlace(db, {
    ...actor,
    placeId: "p2",
    name: "Bodega",
    parentId: "p1",
  });
  assert.deepEqual(plain(same), { id: "p2", parentId: "p1", name: "Bodega" });
  assert.equal(steps(log).includes("place.update"), false);
  assert.deepEqual(audit, []);
});

test("an unusable name opens no transaction", async () => {
  const { db, createPlace, updatePlace, InvalidPlaceName, ...fake } =
    service(tree());
  for (const attempt of [
    () => createPlace(db, { ...actor, name: "  ", parentId: null }),
    () => updatePlace(db, { ...actor, placeId: "p1", name: "a\nb" }),
  ])
    await assert.rejects(
      attempt(),
      (error) => error instanceof InvalidPlaceName,
    );
  assert.deepEqual(fake.transactions, []);
});

test("places are listed flat, with their parents", async () => {
  const { db, listPlaces, log } = service([row("p1", "Cuartel")]);
  assert.deepEqual(plain(await listPlaces(db, "org-1")), [
    { id: "p1", parentId: null, name: "Cuartel" },
  ]);
  assert.deepEqual(log, [
    ["place.findMany", { orderBy: [{ nameKey: "asc" }, { id: "asc" }] }],
  ]);
});

test("the organization lock lets rows keep referencing it", async () => {
  const { lockOrganization } = load(
    `${MODULE}/aplicacion/organization-lock.ts`,
  );
  const sent = [];
  await lockOrganization(
    {
      $queryRaw: async (strings, ...values) =>
        sent.push([strings.join("?").replace(/\s+/g, " ").trim(), values]),
    },
    "org-1",
  );
  assert.deepEqual(plain(sent), [
    [
      'SELECT id FROM "Organization" WHERE id = ?::uuid FOR NO KEY UPDATE',
      ["org-1"],
    ],
  ]);
});

test("whoever stopped managing inventory changes no place", async () => {
  const { db, createPlace, updatePlace, actorRole, tables, audit, log } =
    service(tree());
  actorRole.manages = false;
  for (const attempt of [
    () => createPlace(db, { ...actor, name: "Nuevo", parentId: null }),
    () => updatePlace(db, { ...actor, placeId: "p4", parentId: "p1" }),
    // Not even to learn what is there or what is taken.
    () => updatePlace(db, { ...actor, placeId: "p4", name: "Carro" }),
    () => updatePlace(db, { ...actor, placeId: "x1", name: "Nuevo" }),
  ])
    await assert.rejects(
      attempt(),
      (error) => error instanceof NotAnInventoryManager,
    );
  assert.deepEqual(plain(tables.place), tree());
  assert.deepEqual(audit, []);
  assert.deepEqual(
    [...new Set(steps(log))],
    ["lock", "recheck"],
    "nothing is read or written after the refusal",
  );
});

test("the import reads the whole tree by the keys of the names", async () => {
  const { db, readPlaceTree, modules } = service([
    row("p1", "Cuartel"),
    row("p2", "Sala", "p1"),
    row("x1", "Ajeno", null, "org-2"),
  ]);
  const { inOrganization } = modules["../../../common/organization-scope"];
  assert.deepEqual(
    plain(await inOrganization(db, "org-1", (tx) => readPlaceTree(tx))),
    [
      { id: "p1", parentId: null, nameKey: "cuartel" },
      { id: "p2", parentId: "p1", nameKey: "sala" },
    ],
  );
});
