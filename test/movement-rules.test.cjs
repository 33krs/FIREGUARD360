const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const rules = () => load("modules/movimientos/dominio/movement.ts");

const OP = "11111111-1111-4111-8111-111111111111";
const PERSON = "22222222-2222-4222-8222-222222222222";
const PLACE = "33333333-3333-4333-8333-333333333333";
const OTHER_PLACE = "44444444-4444-4444-8444-444444444444";
const CART = "55555555-5555-4555-8555-555555555555";
const TODAY = "2026-12-04";

/** The identifier reader of the application: a lowercase UUID or nothing. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value) =>
  typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
const read = (sent) => rules().readMovement(sent, { id });

/** An asset as a movement sees it. */
const asset = (record = {}) => ({
  state: "OPERATIVO",
  isCart: false,
  assigned: false,
  placeId: PLACE,
  containerId: null,
  ...record,
});
const person = (record = {}) => ({ active: true, ...record });

test("U-05: only an operative asset that nobody holds is assigned, and only to an active person", () => {
  const { assignmentRefusal } = rules();
  assert.equal(assignmentRefusal(asset(), person()), null);
  // In maintenance or retired.
  assert.equal(
    assignmentRefusal(asset({ state: "EN_MANTENCION" }), person()),
    "Only an operative asset can be assigned",
  );
  assert.equal(
    assignmentRefusal(asset({ state: "DE_BAJA" }), person()),
    "Only an operative asset can be assigned",
  );
  // Already held.
  assert.equal(
    assignmentRefusal(asset({ assigned: true }), person()),
    "The asset is already assigned",
  );
  // A cart is moved, not lent.
  assert.equal(
    assignmentRefusal(asset({ isCart: true }), person()),
    "A cart cannot be assigned",
  );
  // An inactive person receives nothing new.
  assert.equal(
    assignmentRefusal(asset(), person({ active: false })),
    "An inactive person cannot receive material",
  );
  // The asset is looked at before the person.
  assert.equal(
    assignmentRefusal(
      asset({ state: "EN_MANTENCION", assigned: true }),
      person({ active: false }),
    ),
    "Only an operative asset can be assigned",
  );
});

test("U-05: only an assigned asset comes back, and an assigned or retired one is not transferred", () => {
  const { returnRefusal, transferRefusal } = rules();
  const to = { placeId: OTHER_PLACE, containerId: null };
  assert.equal(returnRefusal(asset({ assigned: true })), null);
  assert.equal(returnRefusal(asset()), "The asset is not assigned");
  assert.equal(transferRefusal(asset(), to), null);
  // In maintenance it can still be moved.
  assert.equal(transferRefusal(asset({ state: "EN_MANTENCION" }), to), null);
  assert.equal(
    transferRefusal(asset({ state: "DE_BAJA" }), to),
    "A decommissioned asset cannot be transferred",
  );
  assert.equal(
    transferRefusal(asset({ assigned: true }), to),
    "An assigned asset cannot be transferred until it is returned",
  );
  // To where it already is, in a place or inside a cart.
  assert.equal(
    transferRefusal(asset(), { placeId: PLACE, containerId: null }),
    "The asset is already there",
  );
  assert.equal(
    transferRefusal(asset({ placeId: null, containerId: CART }), {
      placeId: null,
      containerId: CART,
    }),
    "The asset is already there",
  );
  // From a cart to the place the cart is in is a move: it leaves the cart.
  assert.equal(
    transferRefusal(asset({ placeId: null, containerId: CART }), {
      placeId: PLACE,
      containerId: null,
    }),
    null,
  );
});

test("a movement is read from an operation, a kind and what that kind uses", () => {
  assert.deepEqual(
    plain(
      read({
        operationId: OP.toUpperCase(),
        kind: "assignment",
        personId: PERSON,
        dueOn: "2026-12-04",
        note: "  Para la guardia  ",
        // Anything else that was sent is ignored.
        organizationId: "x",
        id: "y",
      }),
    ),
    {
      kind: "assignment",
      operationId: OP,
      personId: PERSON,
      dueOn: "2026-12-04",
      note: "Para la guardia",
    },
  );
  assert.deepEqual(
    plain(read({ operationId: OP, kind: "assignment", personId: PERSON })),
    {
      kind: "assignment",
      operationId: OP,
      personId: PERSON,
      dueOn: null,
      note: null,
    },
  );
  assert.deepEqual(
    plain(
      read({
        operationId: OP,
        kind: "return",
        placeId: PLACE,
        dueOn: null,
        personId: null,
        note: null,
      }),
    ),
    {
      kind: "return",
      operationId: OP,
      to: { placeId: PLACE, containerId: null },
      note: null,
    },
  );
  // A return that names nothing keeps the asset where it was.
  assert.deepEqual(plain(read({ operationId: OP, kind: "return" })), {
    kind: "return",
    operationId: OP,
    to: null,
    note: null,
  });
  assert.deepEqual(
    plain(read({ operationId: OP, kind: "transfer", containerId: CART })),
    {
      kind: "transfer",
      operationId: OP,
      to: { placeId: null, containerId: CART },
      note: null,
    },
  );
});

test("a movement that is malformed, or uses what its kind does not, is not read", () => {
  const ok = { operationId: OP, kind: "transfer", placeId: PLACE };
  assert.notEqual(read(ok), null);
  for (const sent of [
    [],
    {},
    { ...ok, operationId: undefined },
    { ...ok, operationId: "nope" },
    { ...ok, operationId: 7 },
    { ...ok, kind: undefined },
    { ...ok, kind: "ASIGNACION" },
    { ...ok, kind: "Transfer" },
    // A transfer names one place or one cart.
    { ...ok, placeId: undefined },
    { ...ok, placeId: null },
    { ...ok, containerId: CART },
    { ...ok, placeId: "nope" },
    { ...ok, placeId: 3 },
    // It has no person and no day to bring it back.
    { ...ok, personId: PERSON },
    { ...ok, dueOn: "2026-12-05" },
    // An assignment needs a person and keeps the asset where it is.
    { operationId: OP, kind: "assignment" },
    { operationId: OP, kind: "assignment", personId: null },
    { operationId: OP, kind: "assignment", personId: "nope" },
    { operationId: OP, kind: "assignment", personId: PERSON, placeId: PLACE },
    {
      operationId: OP,
      kind: "assignment",
      personId: PERSON,
      containerId: CART,
    },
    // A return names a place or a cart, or neither.
    { operationId: OP, kind: "return", placeId: PLACE, containerId: CART },
    { operationId: OP, kind: "return", personId: PERSON },
    { operationId: OP, kind: "return", dueOn: "2026-12-05" },
    // The note is text.
    { ...ok, note: 3 },
    { ...ok, note: "" },
    { ...ok, note: "   " },
    { ...ok, note: "a\u0000b" },
    { ...ok, note: "x".repeat(501) },
  ])
    assert.equal(read(sent), null, JSON.stringify(sent));
});

test("the due day is a day that exists", () => {
  const assign = (dueOn) =>
    read({ operationId: OP, kind: "assignment", personId: PERSON, dueOn });
  assert.equal(assign(TODAY).dueOn, TODAY);
  assert.equal(assign("2026-12-05").dueOn, "2026-12-05");
  assert.equal(assign("9999-12-31").dueOn, "9999-12-31");
  // Whether it is behind us is decided only for a movement that is new: a
  // retry of one recorded earlier must be read whatever day it is.
  assert.equal(assign("2026-12-03").dueOn, "2026-12-03");
  assert.equal(assign(null).dueOn, null);
  for (const dueOn of [
    "1000-00-01",
    "2027-02-29",
    "2026-13-01",
    "2026-1-5",
    "05-12-2026",
    "2026-12-05T00:00:00Z",
    20261205,
    ["2026-12-05"],
  ])
    assert.equal(assign(dueOn), null, JSON.stringify(dueOn));
});

test("only an assignment can be due before today, and not a new one", () => {
  const { isPastDue } = rules();
  const assign = (dueOn) =>
    read({ operationId: OP, kind: "assignment", personId: PERSON, dueOn });
  assert.equal(isPastDue(assign("2026-12-03"), TODAY), true);
  assert.equal(isPastDue(assign("1000-01-01"), TODAY), true);
  // Today counts: the day is not before it.
  assert.equal(isPastDue(assign(TODAY), TODAY), false);
  assert.equal(isPastDue(assign("2026-12-05"), TODAY), false);
  assert.equal(isPastDue(assign(null), TODAY), false);
  // The other kinds have no day.
  for (const sent of [
    { operationId: OP, kind: "return" },
    { operationId: OP, kind: "transfer", placeId: PLACE },
  ])
    assert.equal(isPastDue(read(sent), TODAY), false, sent.kind);
});

test("the note and the due day follow the rules of the baja", () => {
  // The reason of a baja and the note of a movement share their limits, and so
  // do the days: one rule, written once in inventario and once here, because a
  // domain does not reach into another module. This keeps the two the same.
  const inventario = load("modules/inventario/dominio/asset-decommission.ts", {
    "./asset": load("modules/inventario/dominio/asset.ts", {
      "../../../common/display-name": load("common/display-name.ts"),
    }),
  });
  const asset = load("modules/inventario/dominio/asset.ts", {
    "../../../common/display-name": load("common/display-name.ts"),
  });
  const { noteText, calendarDay } = rules();
  for (const text of [
    "Para la guardia",
    "  espacios  ",
    "Primero\nSegundo",
    "a".repeat(500),
    "a".repeat(501),
    "🔥".repeat(500),
    "🔥".repeat(501),
    "Pitón",
    "",
    "   ",
    "\n\n",
    "​",
    "a\u0000b",
    "a\tb",
    "a\rb",
    "a b",
    "a\ud800b",
  ])
    assert.equal(
      noteText(text),
      inventario.readDecommission({
        decommissionedOn: "2026-03-04",
        decommissionReason: text,
      })?.decommissionReason ?? null,
      JSON.stringify(text),
    );
  for (const day of [
    "2026-03-04",
    "2024-02-29",
    "2023-02-29",
    "2026-02-30",
    "2026-13-01",
    "0999-12-31",
    "1000-01-01",
    "9999-12-31",
    "10000-01-01",
    "2026-3-4",
    "",
    " 2026-03-04",
  ])
    assert.equal(
      calendarDay(day),
      asset.calendarDate(day),
      JSON.stringify(day),
    );
});

const stored = (record = {}) => ({
  kind: "ASIGNACION",
  assetId: "a1",
  personId: PERSON,
  fromPlaceId: null,
  fromContainerId: null,
  toPlaceId: null,
  toContainerId: null,
  dueOn: "2026-12-10",
  note: "Para la guardia",
  ...record,
});

test("I-07: a retry is the same request when it asks for what was recorded", () => {
  const { isSameRequest } = rules();
  const assignment = read({
    operationId: OP,
    kind: "assignment",
    personId: PERSON,
    dueOn: "2026-12-10",
    note: "Para la guardia",
  });
  assert.equal(isSameRequest(stored(), assignment, "a1"), true);
  for (const different of [
    stored({ kind: "TRASLADO" }),
    stored({ personId: OTHER_PLACE }),
    stored({ dueOn: "2026-12-11" }),
    stored({ dueOn: null }),
    stored({ note: "Otra" }),
    stored({ note: null }),
  ])
    assert.equal(isSameRequest(different, assignment, "a1"), false);
  // Another asset: the route is part of the request.
  assert.equal(isSameRequest(stored(), assignment, "a2"), false);

  const transfer = read({
    operationId: OP,
    kind: "transfer",
    placeId: OTHER_PLACE,
  });
  const moved = stored({
    kind: "TRASLADO",
    personId: null,
    dueOn: null,
    note: null,
    fromPlaceId: PLACE,
    toPlaceId: OTHER_PLACE,
  });
  assert.equal(isSameRequest(moved, transfer, "a1"), true);
  assert.equal(
    isSameRequest({ ...moved, toPlaceId: PLACE }, transfer, "a1"),
    false,
  );
  assert.equal(
    isSameRequest(
      { ...moved, toPlaceId: null, toContainerId: CART },
      transfer,
      "a1",
    ),
    false,
  );

  // A return that named nothing went back to where it was kept; asking again
  // for the same is the same request, and asking for another place is not.
  const kept = read({ operationId: OP, kind: "return" });
  const returned = stored({
    kind: "DEVOLUCION",
    personId: null,
    dueOn: null,
    note: null,
    fromPlaceId: PLACE,
    toPlaceId: PLACE,
  });
  assert.equal(isSameRequest(returned, kept, "a1"), true);
  assert.equal(
    isSameRequest({ ...returned, toPlaceId: OTHER_PLACE }, kept, "a1"),
    false,
  );
  const elsewhere = read({
    operationId: OP,
    kind: "return",
    placeId: OTHER_PLACE,
  });
  assert.equal(
    isSameRequest({ ...returned, toPlaceId: OTHER_PLACE }, elsewhere, "a1"),
    true,
  );
  assert.equal(isSameRequest(returned, elsewhere, "a1"), false);
});

test("the kinds are named in the API and kept under their Spanish names", () => {
  const { STORED_KINDS, KIND_NAMES } = rules();
  assert.deepEqual(plain(STORED_KINDS), {
    assignment: "ASIGNACION",
    return: "DEVOLUCION",
    transfer: "TRASLADO",
  });
  assert.deepEqual(plain(KIND_NAMES), {
    ASIGNACION: "assignment",
    DEVOLUCION: "return",
    TRASLADO: "transfer",
  });
});
