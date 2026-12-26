const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/movimientos";
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const domain = load(`${MODULE}/dominio/movement.ts`);

class AssetNotFound extends Error {}
class PersonNotFound extends Error {}
class PlaceNotFound extends Error {}
class NotACart extends Error {}
class NotAMovementRecorder extends Error {}

const OP = "11111111-1111-4111-8111-111111111111";
const OP2 = "11111111-1111-4111-8111-111111111112";
const ANA = "22222222-2222-4222-8222-222222222222";
const BEA = "22222222-2222-4222-8222-222222222223";
const INACTIVE = "22222222-2222-4222-8222-222222222224";
const FOREIGN = "22222222-2222-4222-8222-222222222225";
const BAY = "33333333-3333-4333-8333-333333333333";
const YARD = "33333333-3333-4333-8333-333333333334";
const CART = "55555555-5555-4555-8555-555555555555";
const MAYOR = "66666666-6666-4666-8666-666666666666";
const MINOR = "66666666-6666-4666-8666-666666666667";
const NOW = new Date("2026-12-04T15:00:00.000Z");
const clock = () => NOW;

const actor = { organizationId: "org-1", actorAccountId: "account-1" };
const steps = (log) => log.map(([step]) => step);

/** An asset as the database holds it. */
const asset = (id, record = {}, organizationId = "org-1") => ({
  id,
  organizationId,
  categoryId: MINOR,
  state: "OPERATIVO",
  placeId: BAY,
  containerId: null,
  deletedAt: null,
  ...record,
});
const person = (id, active = true, organizationId = "org-1") => ({
  id,
  organizationId,
  name: `Persona ${id}`,
  rut: "12345678-5",
  active,
  userId: null,
});
/** A movement as the database holds it. */
const stored = (id, record = {}) => ({
  id,
  organizationId: "org-1",
  operationId: id,
  kind: "ASIGNACION",
  assetId: "a1",
  personId: ANA,
  fromPlaceId: null,
  fromContainerId: null,
  toPlaceId: null,
  toContainerId: null,
  dueOn: null,
  note: null,
  actorAccountId: "account-9",
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  ...record,
});
const assignmentRow = (id, record = {}) => ({
  id: `assignment-${id}`,
  organizationId: "org-1",
  assetId: "a1",
  personId: ANA,
  openedById: id,
  closedById: null,
  dueOn: null,
  ...record,
});

function service({
  assets = [],
  people = [],
  movements = [],
  assignments = [],
}) {
  let clockTick = 0;
  const fake = fakeDatabase(
    {
      asset: [
        asset("a1"),
        asset("a2", { placeId: YARD }),
        asset("a3", { state: "EN_MANTENCION" }),
        asset("a4", { state: "DE_BAJA" }),
        asset(CART, { categoryId: MAYOR }),
        asset("a6", {}, "org-2"),
        asset("a7", { deletedAt: new Date(0) }),
        ...assets,
      ],
      person: [
        person(ANA),
        person(BEA),
        person(INACTIVE, false),
        person(FOREIGN, true, "org-2"),
        ...people,
      ],
      movement: movements,
      assignment: assignments,
    },
    {
      // What the database fills in: each movement is stamped as it is
      // inserted, and what a kind does not use is empty.
      movement: () => ({
        personId: null,
        fromPlaceId: null,
        fromContainerId: null,
        toPlaceId: null,
        toContainerId: null,
        dueOn: null,
        note: null,
        createdAt: new Date(NOW.getTime() + ++clockTick * 1000),
      }),
    },
  );
  const { log } = fake;
  const state = { records: true, move: undefined };
  const loaded = load(`${MODULE}/aplicacion/movements.ts`, {
    ...fake.modules,
    "../../../common/organization-scope": {
      ...fake.modules["../../../common/organization-scope"],
      canonicalOrganizationId,
    },
    "../../../common/clock": load("common/clock.ts"),
    "../../../common/queued": load("common/queued.ts"),
    "../dominio/movement": domain,
    "../../inventario": {
      AssetNotFound,
      readAssetPlacement: async (tx, organizationId, assetId) => {
        log.push(["asset.read", assetId]);
        const row = await tx.asset.findFirst({
          where: { id: assetId, organizationId, deletedAt: null },
        });
        if (!row) throw new AssetNotFound();
        return {
          id: row.id,
          categoryId: row.categoryId,
          state: row.state,
          placeId: row.placeId,
          containerId: row.containerId,
          isCart: row.categoryId === MAYOR,
        };
      },
      // The rules of where an asset can be are inventario's; here it only
      // changes where the asset is, or refuses.
      moveAsset: async (tx, _organizationId, held, to) => {
        log.push(["move", held.id, plain(to)]);
        if (state.move) throw state.move;
        await tx.asset.update({ where: { id: held.id }, data: to });
      },
      readAssetLabels: async (tx, organizationId, ids) =>
        (await tx.asset.findMany({ where: { organizationId } })).filter(
          ({ id }) => ids.includes(id),
        ),
    },
    "../../discrepancias": {
      ...load("modules/discrepancias/dominio/discrepancy.ts"),
      assertNotRefusedBefore: async () => {},
      keepForReview: async () => false,
    },
    "../../organizaciones": {
      PersonNotFound,
      lockOrganization: async (_tx, organizationId) => {
        log.push(["lock", organizationId]);
      },
      assertStillRecordsMovements: async (_tx, organizationId, accountId) => {
        log.push(["recheck", organizationId, accountId]);
        if (!state.records) throw new NotAMovementRecorder();
      },
      findPerson: async (tx, organizationId, personId) => {
        const row = await tx.person.findFirst({
          where: { id: personId, organizationId },
        });
        if (!row) throw new PersonNotFound();
        return row;
      },
    },
  });
  return { ...fake, ...loaded, state, log };
}

const assign = (record = {}) => ({
  operationId: OP,
  kind: "assignment",
  personId: ANA,
  ...record,
});
const input = (assetId, fields) => ({ ...actor, assetId, fields });
const kinds = ["movement.create", "assignment.create", "assignment.update"];

test("assigning an asset records the movement and the assignment, and leaves the asset where it is", async () => {
  const { db, recordMovement, tables, audit, log, transactions } = service({});
  const answered = await recordMovement(
    db,
    input(
      "a1",
      assign({
        dueOn: "2026-12-10",
        note: "  Para la guardia ",
        placeId: null,
      }),
    ),
    clock,
  );
  assert.deepEqual(plain(answered), {
    recorded: true,
    movement: {
      id: "new-1",
      operationId: OP,
      kind: "assignment",
      assetId: "a1",
      personId: ANA,
      from: null,
      to: null,
      dueOn: "2026-12-10",
      note: "Para la guardia",
      recordedAt: "2026-12-04T15:00:01.000Z",
    },
  });
  assert.deepEqual(plain(tables.movement), [
    {
      id: "new-1",
      organizationId: "org-1",
      operationId: OP,
      kind: "ASIGNACION",
      assetId: "a1",
      personId: ANA,
      // An assignment leaves the asset where it is: it has no from or to.
      fromPlaceId: null,
      fromContainerId: null,
      toPlaceId: null,
      toContainerId: null,
      dueOn: "2026-12-10T00:00:00.000Z",
      note: "Para la guardia",
      actorAccountId: "account-1",
      createdAt: "2026-12-04T15:00:01.000Z",
    },
  ]);
  assert.deepEqual(plain(tables.assignment), [
    {
      id: "new-2",
      organizationId: "org-1",
      assetId: "a1",
      personId: ANA,
      openedById: "new-1",
      dueOn: "2026-12-10T00:00:00.000Z",
    },
  ]);
  // Where it is does not change: it keeps its place, as the asset was.
  assert.equal(tables.asset[0].placeId, BAY);
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "movement.assigned",
      entityId: "new-1",
      after: { assetId: "a1", personId: ANA, dueOn: "2026-12-10" },
    },
  ]);
  // Never the note, which is free text: it may name people.
  assert.equal(JSON.stringify(audit).includes("guardia"), false);
  // Locked and authorized again, the retry looked for, then the asset, who
  // holds it and who the person is, then written and recorded.
  assert.deepEqual(
    steps(log).filter((step) => !["asset.findFirst"].includes(step)),
    [
      "lock",
      "recheck",
      "movement.findFirst",
      "asset.read",
      "assignment.findFirst",
      "person.findFirst",
      "movement.create",
      "assignment.create",
      "audit",
    ],
  );
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60_000, timeout: 60_000 },
  ]);
});

test("U-05: an asset that cannot be assigned, or a person who cannot receive it, changes nothing", async () => {
  const held = service({
    movements: [stored("m1")],
    assignments: [assignmentRow("m1")],
  });
  const { db, recordMovement, tables, audit, log } = held;
  const before = plain(tables);
  const attempt = (assetId, record) =>
    recordMovement(db, input(assetId, assign(record)), clock);
  const refused = (message) => (error) =>
    error instanceof held.MovementRefused && error.message === message;
  // In maintenance, retired, held already, a cart.
  await assert.rejects(
    attempt("a3"),
    refused("Only an operative asset can be assigned"),
  );
  await assert.rejects(
    attempt("a4"),
    refused("Only an operative asset can be assigned"),
  );
  await assert.rejects(attempt("a1"), refused("The asset is already assigned"));
  await assert.rejects(attempt(CART), refused("A cart cannot be assigned"));
  // An inactive person.
  await assert.rejects(
    attempt("a2", { personId: INACTIVE }),
    refused("An inactive person cannot receive material"),
  );
  // What is not of the organization, or not there, is not found.
  for (const assetId of ["a6", "a7", "missing"])
    await assert.rejects(
      attempt(assetId),
      (error) => error instanceof AssetNotFound,
    );
  for (const personId of [FOREIGN, "22222222-2222-4222-8222-2222222222ff"])
    await assert.rejects(
      attempt("a2", { personId }),
      (error) => error instanceof PersonNotFound,
    );
  assert.deepEqual(plain(tables), before);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).some((step) => kinds.includes(step)));
});

test("what cannot be read opens no transaction", async () => {
  const { db, recordMovement, InvalidMovement, tables, audit, transactions } =
    service({});
  for (const fields of [
    {},
    assign({ operationId: "nope" }),
    assign({ personId: undefined }),
    assign({ kind: "lend" }),
    assign({ dueOn: "2026-02-30" }),
    assign({ note: "x".repeat(501) }),
    assign({ placeId: BAY }),
  ])
    await assert.rejects(
      recordMovement(db, input("a1", fields), clock),
      (error) => error instanceof InvalidMovement,
      JSON.stringify(fields),
    );
  assert.deepEqual(transactions, []);
  assert.deepEqual(plain(tables.movement), []);
  assert.deepEqual(audit, []);
  // Today counts: the day is not before it.
  const today = await recordMovement(
    db,
    input("a1", assign({ dueOn: "2026-12-04" })),
    clock,
  );
  assert.equal(today.movement.dueOn, "2026-12-04");
});

test("S9.2: a new assignment is not due before today, and records nothing when it is", async () => {
  const { db, recordMovement, InvalidMovement, tables, audit, log } = service(
    {},
  );
  await assert.rejects(
    recordMovement(db, input("a1", assign({ dueOn: "2026-12-03" })), clock),
    (error) => error instanceof InvalidMovement,
  );
  assert.deepEqual(plain(tables.movement), []);
  assert.deepEqual(plain(tables.assignment), []);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).some((step) => kinds.includes(step)));
});

test("S10.2: a retry is answered after its due day has passed, and another request is still refused", async () => {
  const one = service({});
  const { db, recordMovement, tables, audit, log } = one;
  const fields = assign({ dueOn: "2026-12-04", note: "Guardia" });
  const first = await recordMovement(db, input("a1", fields), clock);
  const written = plain(tables);
  const events = audit.length;
  // Past midnight UTC: the day it was due is now before today.
  const later = () => new Date("2026-12-05T00:00:01.000Z");
  log.length = 0;
  const again = await recordMovement(db, input("a1", fields), later);
  assert.deepEqual(plain(again), { ...plain(first), recorded: false });
  assert.deepEqual(plain(tables), written);
  assert.equal(audit.length, events);
  assert.ok(!steps(log).some((step) => kinds.includes(step)));
  // Another request under the same operation is a conflict, not an invalid
  // one, whatever its day.
  for (const other of [
    { ...fields, note: "Otra" },
    { ...fields, dueOn: "2026-12-01" },
    { ...fields, personId: BEA },
  ])
    await assert.rejects(
      recordMovement(db, input("a1", other), later),
      (error) => error instanceof one.OperationReused,
      JSON.stringify(other),
    );
  // A new operation with that day is not recorded.
  await assert.rejects(
    recordMovement(
      db,
      input("a2", assign({ operationId: OP2, dueOn: "2026-12-04" })),
      later,
    ),
    (error) => error instanceof one.InvalidMovement,
  );
  assert.deepEqual(plain(tables), written);
  assert.equal(audit.length, events);
});

const held = () =>
  service({
    movements: [stored("m1", { note: "Dada" })],
    assignments: [assignmentRow("m1", { dueOn: new Date("2026-12-10") })],
  });
const back = (record = {}) => ({ operationId: OP2, kind: "return", ...record });

test("a return closes the assignment and sends the asset where it is asked", async () => {
  const { db, recordMovement, tables, audit, log } = held();
  const answered = await recordMovement(
    db,
    input("a1", back({ placeId: YARD, note: "Sin novedad" })),
    clock,
  );
  assert.deepEqual(plain(answered), {
    recorded: true,
    movement: {
      id: "new-1",
      kind: "return",
      assetId: "a1",
      // Whose it was: the person of the assignment it closes.
      personId: ANA,
      from: { placeId: BAY, containerId: null },
      to: { placeId: YARD, containerId: null },
      dueOn: null,
      operationId: OP2,
      note: "Sin novedad",
      recordedAt: "2026-12-04T15:00:01.000Z",
    },
  });
  // It moved by the function of inventario, then the movement was written.
  assert.deepEqual(
    log.find(([step]) => step === "move"),
    ["move", "a1", { placeId: YARD, containerId: null }],
  );
  assert.ok(steps(log).indexOf("move") < steps(log).indexOf("movement.create"));
  assert.equal(tables.asset[0].placeId, YARD);
  const { createdAt, ...movement } = plain(tables.movement[1]);
  assert.ok(createdAt);
  assert.deepEqual(movement, {
    id: "new-1",
    organizationId: "org-1",
    operationId: OP2,
    kind: "DEVOLUCION",
    assetId: "a1",
    // The person is the assignment's; a return keeps no day to bring it back.
    personId: null,
    fromPlaceId: BAY,
    fromContainerId: null,
    toPlaceId: YARD,
    toContainerId: null,
    dueOn: null,
    note: "Sin novedad",
    actorAccountId: "account-1",
  });
  // The assignment is closed by this movement, the only thing that changes in it.
  assert.deepEqual(
    log.find(([step]) => step === "assignment.update"),
    [
      "assignment.update",
      { where: { id: "assignment-m1" }, data: { closedById: "new-1" } },
    ],
  );
  assert.equal(tables.assignment[0].closedById, "new-1");
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "movement.returned",
      entityId: "new-1",
      before: { placeId: BAY, containerId: null },
      after: { assetId: "a1", personId: ANA, placeId: YARD, containerId: null },
    },
  ]);
  assert.equal(JSON.stringify(audit).includes("novedad"), false);
});

test("a return that names no place sends the asset back to the place it kept", async () => {
  const { db, recordMovement, tables, log } = held();
  const answered = await recordMovement(db, input("a1", back()), clock);
  assert.deepEqual(plain(answered.movement.from), {
    placeId: BAY,
    containerId: null,
  });
  assert.deepEqual(plain(answered.movement.to), {
    placeId: BAY,
    containerId: null,
  });
  // Nothing to move, but it is closed all the same.
  assert.ok(!steps(log).includes("move"));
  assert.ok(!steps(log).includes("asset.update"));
  assert.equal(tables.assignment[0].closedById, "new-1");
});

test("a return of what is not assigned, or to a place that cannot hold it, changes nothing", async () => {
  const one = held();
  const { db, recordMovement, state, tables, audit } = one;
  const before = plain(tables);
  const refused = (message) => (error) =>
    error instanceof one.MovementRefused && error.message === message;
  // Not assigned: never was, or was and came back.
  await assert.rejects(
    recordMovement(db, input("a2", back()), clock),
    refused("The asset is not assigned"),
  );
  // The rules of where an asset can be are inventario's: what it refuses stops
  // the return, and the assignment stays open.
  state.move = new PlaceNotFound();
  await assert.rejects(
    recordMovement(db, input("a1", back({ placeId: FOREIGN })), clock),
    (error) => error instanceof PlaceNotFound,
  );
  state.move = new NotACart();
  await assert.rejects(
    recordMovement(db, input("a1", back({ containerId: CART })), clock),
    (error) => error instanceof NotACart,
  );
  assert.deepEqual(plain(tables), before);
  assert.deepEqual(audit, []);
});

const transfer = (record = {}) => ({
  operationId: OP,
  kind: "transfer",
  placeId: YARD,
  ...record,
});

test("a transfer moves the asset by the one function and records where from and to", async () => {
  const { db, recordMovement, tables, audit, log } = service({});
  const answered = await recordMovement(
    db,
    input("a1", transfer({ note: "A la bodega" })),
    clock,
  );
  assert.deepEqual(plain(answered.movement), {
    id: "new-1",
    operationId: OP,
    kind: "transfer",
    assetId: "a1",
    personId: null,
    from: { placeId: BAY, containerId: null },
    to: { placeId: YARD, containerId: null },
    dueOn: null,
    note: "A la bodega",
    recordedAt: "2026-12-04T15:00:01.000Z",
  });
  assert.deepEqual(
    log
      .filter(([step]) => ["move", "movement.create", "audit"].includes(step))
      .map(([step]) => step),
    ["move", "movement.create", "audit"],
  );
  assert.deepEqual(
    log.find(([step]) => step === "move"),
    ["move", "a1", { placeId: YARD, containerId: null }],
  );
  assert.equal(tables.asset[0].placeId, YARD);
  assert.equal(tables.assignment.length, 0);
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "movement.transferred",
      entityId: "new-1",
      before: { placeId: BAY, containerId: null },
      after: { assetId: "a1", placeId: YARD, containerId: null },
    },
  ]);
  // An asset in maintenance can still be moved.
  const maintenance = await recordMovement(
    db,
    input("a3", transfer({ operationId: OP2 })),
    clock,
  );
  assert.equal(maintenance.recorded, true);
});

test("a transfer into a cart, or out of one, says where from and to", async () => {
  const { db, recordMovement, tables, audit } = service({
    assets: [asset("in-cart", { placeId: null, containerId: CART })],
  });
  const into = await recordMovement(
    db,
    input("a1", transfer({ placeId: undefined, containerId: CART })),
    clock,
  );
  assert.deepEqual(plain([into.movement.from, into.movement.to]), [
    { placeId: BAY, containerId: null },
    { placeId: null, containerId: CART },
  ]);
  const out = await recordMovement(
    db,
    input("in-cart", transfer({ operationId: OP2 })),
    clock,
  );
  assert.deepEqual(plain([out.movement.from, out.movement.to]), [
    { placeId: null, containerId: CART },
    { placeId: YARD, containerId: null },
  ]);
  assert.deepEqual(
    [tables.asset[0], tables.asset.at(-1)].map((row) => [
      row.placeId,
      row.containerId,
    ]),
    [
      [null, CART],
      [YARD, null],
    ],
  );
  assert.equal(audit.length, 2);
});

test("U-05: an assigned or retired asset is not transferred, nor to where it already is", async () => {
  const one = service({
    movements: [stored("m1")],
    assignments: [assignmentRow("m1")],
  });
  const { db, recordMovement, state, tables, audit, log } = one;
  const before = plain(tables);
  const refused = (message) => (error) =>
    error instanceof one.MovementRefused && error.message === message;
  await assert.rejects(
    recordMovement(db, input("a1", transfer()), clock),
    refused("An assigned asset cannot be transferred until it is returned"),
  );
  await assert.rejects(
    recordMovement(db, input("a4", transfer()), clock),
    refused("A decommissioned asset cannot be transferred"),
  );
  await assert.rejects(
    recordMovement(db, input("a2", transfer()), clock),
    refused("The asset is already there"),
  );
  // What inventario refuses: a place or a cart that cannot take it.
  state.move = new NotACart();
  await assert.rejects(
    recordMovement(db, input("a2", transfer({ placeId: BAY })), clock),
    (error) => error instanceof NotACart,
  );
  assert.deepEqual(plain(tables), before);
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).some((step) => kinds.includes(step)));
});

test("I-07: a repeated operation answers the movement already recorded and records nothing", async () => {
  const one = service({});
  const { db, recordMovement, tables, audit, log } = one;
  const first = await recordMovement(db, input("a1", assign()), clock);
  assert.equal(first.recorded, true);
  const written = plain(tables);
  const events = audit.length;
  log.length = 0;
  const again = await recordMovement(db, input("a1", assign()), clock);
  assert.deepEqual(plain(again), { ...plain(first), recorded: false });
  assert.deepEqual(plain(tables), written);
  assert.equal(audit.length, events);
  // It looked for the retry and stopped there, with the organization locked.
  assert.deepEqual(steps(log), ["lock", "recheck", "movement.findFirst"]);
  assert.deepEqual(plain(log.at(-1)[1]), { operationId: OP });
  // The asset is held now, which would refuse a new assignment: the retry does not.
  await assert.rejects(
    recordMovement(db, input("a1", assign({ operationId: OP2 })), clock),
    (error) => error instanceof one.MovementRefused,
  );
});

test("I-07: the same operation for another request is refused", async () => {
  const one = service({});
  const { db, recordMovement, tables, audit } = one;
  await recordMovement(db, input("a1", assign({ dueOn: "2026-12-10" })), clock);
  const written = plain(tables);
  const events = audit.length;
  const refused = (error) =>
    error instanceof one.OperationReused &&
    error.message === "That operation was already used for another request";
  for (const [assetId, fields] of [
    ["a1", assign({ dueOn: "2026-12-11" })],
    ["a1", assign({ personId: BEA, dueOn: "2026-12-10" })],
    ["a1", assign({ dueOn: "2026-12-10", note: "Otra" })],
    ["a2", assign({ dueOn: "2026-12-10" })],
    ["a1", transfer()],
  ])
    await assert.rejects(
      recordMovement(db, input(assetId, fields), clock),
      refused,
      JSON.stringify([assetId, fields]),
    );
  assert.deepEqual(plain(tables), written);
  assert.equal(audit.length, events);
  // An operation of another organization is another operation.
  assert.equal(tables.movement.length, 1);
});

test("a retry of a return or a transfer answers the movement and moves nothing", async () => {
  for (const [record, fields] of [
    [held(), back({ placeId: YARD })],
    [service({}), transfer()],
  ]) {
    const { db, recordMovement, tables, audit, log } = record;
    await recordMovement(db, input("a1", fields), clock);
    const written = plain(tables);
    const events = audit.length;
    log.length = 0;
    const again = await recordMovement(db, input("a1", fields), clock);
    assert.equal(again.recorded, false);
    assert.deepEqual(plain(tables), written);
    assert.equal(audit.length, events);
    assert.ok(!steps(log).includes("move"));
  }
});

test("whoever stopped recording movements records nothing, even a retry", async () => {
  const one = service({});
  const { db, recordMovement, state, tables, audit, log } = one;
  await recordMovement(db, input("a1", assign()), clock);
  const written = plain(tables);
  const events = audit.length;
  state.records = false;
  for (const fields of [
    assign({ operationId: OP2 }),
    assign(),
    transfer({ operationId: OP2 }),
  ])
    await assert.rejects(
      recordMovement(db, input("a2", fields), clock),
      (error) => error instanceof NotAMovementRecorder,
    );
  assert.deepEqual(plain(tables), written);
  assert.equal(audit.length, events);
  // Locked first, so someone demoted meanwhile cannot finish.
  assert.deepEqual(steps(log).slice(-2), ["lock", "recheck"]);
});

test("the history of an asset says who holds it and what was done, newest first", async () => {
  const one = service({
    movements: [
      stored("m1", {
        dueOn: new Date("2026-12-10"),
        note: "Dada",
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
      }),
      stored("m2", {
        kind: "DEVOLUCION",
        personId: null,
        fromPlaceId: BAY,
        toPlaceId: YARD,
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
      }),
      stored("m3", {
        kind: "ASIGNACION",
        personId: BEA,
        dueOn: null,
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
      }),
      stored("m4", {
        kind: "TRASLADO",
        personId: null,
        fromPlaceId: YARD,
        toContainerId: CART,
        createdAt: new Date("2026-12-03T11:00:00.000Z"),
      }),
      stored("x1", { assetId: "a2", personId: INACTIVE }),
    ],
    assignments: [
      assignmentRow("m1", {
        closedById: "m2",
        dueOn: new Date("2026-12-10"),
      }),
      assignmentRow("m3", { personId: BEA }),
    ],
  });
  const { db, listMovements, log } = one;
  const answered = plain(await listMovements(db, "org-1", "a1"));
  assert.deepEqual(answered.holder, {
    personId: BEA,
    since: "2026-12-03T10:00:00.000Z",
    dueOn: null,
  });
  assert.deepEqual(
    answered.movements.map(({ id, kind, personId }) => [id, kind, personId]),
    [
      ["m1", "assignment", ANA],
      ["m2", "return", ANA],
      ["m3", "assignment", BEA],
      ["m4", "transfer", null],
    ],
  );
  // Every field a movement answers, and not the account that recorded it.
  assert.deepEqual(answered.movements[1], {
    id: "m2",
    operationId: "m2",
    kind: "return",
    assetId: "a1",
    personId: ANA,
    from: { placeId: BAY, containerId: null },
    to: { placeId: YARD, containerId: null },
    dueOn: null,
    note: null,
    recordedAt: "2026-12-02T10:00:00.000Z",
  });
  assert.equal(answered.movements[0].dueOn, "2026-12-10");
  assert.equal(answered.movements[0].note, "Dada");
  assert.deepEqual(answered.movements[3].to, {
    placeId: null,
    containerId: CART,
  });
  assert.equal(JSON.stringify(answered).includes("account-9"), false);
  // Asked for newest first, with the identifier to break a tie.
  assert.deepEqual(
    plain(log.find(([step]) => step === "movement.findMany")[1]).orderBy,
    [{ createdAt: "desc" }, { id: "desc" }],
  );
});

test("the history of an asset nobody holds has no holder, and one not found has no history", async () => {
  const { db, listMovements } = service({
    movements: [stored("m1", { kind: "TRASLADO", personId: null })],
  });
  const answered = plain(await listMovements(db, "org-1", "a1"));
  assert.equal(answered.holder, null);
  assert.equal(answered.movements.length, 1);
  assert.deepEqual(plain(await listMovements(db, "org-1", "a2")), {
    holder: null,
    movements: [],
  });
  for (const assetId of ["a6", "a7", "missing"])
    await assert.rejects(
      listMovements(db, "org-1", assetId),
      (error) => error instanceof AssetNotFound,
      assetId,
    );
});

test("a person's holdings are what they hold now, with since and the due day", async () => {
  const one = service({
    assets: [asset("a8", { code: "BX-08" })],
    movements: [
      stored("m1", { createdAt: new Date("2026-12-01T10:00:00.000Z") }),
      stored("m2", {
        assetId: "a2",
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
      }),
      stored("m3", {
        assetId: "a8",
        personId: BEA,
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
      }),
    ],
    assignments: [
      assignmentRow("m1", { dueOn: new Date("2026-12-10") }),
      assignmentRow("m2", { assetId: "a2" }),
      assignmentRow("m3", { assetId: "a8", personId: BEA }),
      // What came back is not held.
      assignmentRow("m0", { assetId: "a3", closedById: "m9" }),
    ],
  });
  const { db, listHoldings } = one;
  for (const row of one.tables.asset)
    Object.assign(row, { code: `C-${row.id}`, name: `N-${row.id}` });
  const answered = plain(await listHoldings(db, "org-1", ANA));
  assert.deepEqual(answered, [
    {
      assetId: "a2",
      code: "C-a2",
      name: "N-a2",
      since: "2026-12-02T10:00:00.000Z",
      dueOn: null,
    },
    {
      assetId: "a1",
      code: "C-a1",
      name: "N-a1",
      since: "2026-12-01T10:00:00.000Z",
      dueOn: "2026-12-10",
    },
  ]);
  // An inactive person who holds something still shows it; nobody holds nothing.
  assert.deepEqual(plain(await listHoldings(db, "org-1", INACTIVE)), []);
  assert.deepEqual(
    plain(await listHoldings(db, "org-1", BEA)).map(({ assetId }) => assetId),
    ["a8"],
  );
  for (const personId of [FOREIGN, "22222222-2222-4222-8222-2222222222ff"])
    await assert.rejects(
      listHoldings(db, "org-1", personId),
      (error) => error instanceof PersonNotFound,
      personId,
    );
});

test("an assignment is recorded inside a transaction given, under the same rules", async () => {
  const held = service({
    movements: [stored("m1")],
    assignments: [assignmentRow("m1")],
  });
  const { db, recordAssignment, modules, tables, audit, log } = held;
  const { inOrganization } = modules["../../../common/organization-scope"];
  const record = (assetId, personId = BEA, operationId = OP2) =>
    inOrganization(db, "org-1", (tx) =>
      recordAssignment(tx, {
        ...actor,
        assetId,
        personId,
        operationId,
      }),
    );
  await record("a2");
  assert.deepEqual(plain(tables.movement.at(-1)), {
    id: "new-1",
    organizationId: "org-1",
    operationId: OP2,
    kind: "ASIGNACION",
    assetId: "a2",
    personId: BEA,
    fromPlaceId: null,
    fromContainerId: null,
    toPlaceId: null,
    toContainerId: null,
    dueOn: null,
    note: null,
    actorAccountId: "account-1",
    createdAt: "2026-12-04T15:00:01.000Z",
  });
  assert.deepEqual(plain(tables.assignment.at(-1)), {
    id: "new-2",
    organizationId: "org-1",
    assetId: "a2",
    personId: BEA,
    openedById: "new-1",
    dueOn: null,
  });
  assert.deepEqual(audit, [
    {
      ...actor,
      action: "movement.assigned",
      entityId: "new-1",
      after: { assetId: "a2", personId: BEA, dueOn: null },
    },
  ]);
  // The lock and the role are the caller's, who holds the transaction.
  assert.ok(!steps(log).includes("lock"));
  assert.ok(!steps(log).includes("recheck"));

  const before = plain(tables);
  const refused = (message) => (error) =>
    error instanceof held.MovementRefused && error.message === message;
  await assert.rejects(
    record("a3"),
    refused("Only an operative asset can be assigned"),
  );
  await assert.rejects(record(CART), refused("A cart cannot be assigned"));
  await assert.rejects(record("a1"), refused("The asset is already assigned"));
  await assert.rejects(
    record("a8", INACTIVE),
    (error) => error instanceof AssetNotFound,
  );
  await assert.rejects(
    record("a2", FOREIGN),
    (error) => error instanceof PersonNotFound,
  );
  assert.deepEqual(plain(tables), before);
  assert.equal(audit.length, 1);
});
