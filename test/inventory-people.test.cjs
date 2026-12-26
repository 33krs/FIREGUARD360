const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/organizaciones";
const shared = load("common/display-name.ts");
const rut = load("common/chilean-rut.ts");
const domain = () =>
  load(`${MODULE}/dominio/person.ts`, {
    "../../../common/display-name": shared,
    "../../../common/chilean-rut": rut,
  });

test("a person is named by the shared rule and identified by a canonical RUT", () => {
  const { personName, personNameKey, personRut } = domain();
  assert.equal(personName, shared.displayName);
  assert.equal(personNameKey, shared.displayNameKey);
  assert.equal(personRut, rut.canonicalRut);
});

const row = (id, name, rutValue, extra = {}) => ({
  id,
  organizationId: "org-1",
  name,
  nameKey: name.toLowerCase(),
  rut: rutValue,
  active: true,
  userId: null,
  ...extra,
});
const member = (id, organizationId = "org-1") => ({ id, organizationId });

class NotAnInventoryManager extends Error {}

function service(people = [], users = []) {
  const fake = fakeDatabase({ person: people, user: users });
  const actorRole = { manages: true };
  const loaded = load(`${MODULE}/aplicacion/people.ts`, {
    ...fake.modules,
    "../dominio/person": domain(),
    "./organization-lock": {
      lockOrganization: async (_tx, organizationId) => {
        fake.log.push(["lock", organizationId]);
      },
    },
    "./administrator": { assertStillAdministrator: async () => {} },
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
const VIEW = ["id", "name", "rut", "active", "userId"];
const PEOPLE = () => [
  row("p1", "Ana Rojas", "12345678-5"),
  row("p2", "Beatriz Soto", "76123451-K", { active: false, userId: "u1" }),
  // Another organization's person, with the RUT p1 has.
  {
    ...row("x1", "Ajena", "12345678-5"),
    organizationId: "org-2",
  },
];
const USERS = () => [member("u1"), member("u2"), member("u9", "org-2")];

test("the registry lists the people of the organization with what the screens need", async () => {
  const { db, listPeople, log } = service(PEOPLE(), USERS());
  const people = await listPeople(db, "org-1");
  assert.deepEqual(
    plain(people).map((person) => Object.keys(person).sort()),
    [[...VIEW].sort(), [...VIEW].sort()],
  );
  assert.deepEqual(
    plain(people).map(({ id }) => id),
    ["p1", "p2"],
  );
  // Ordered as the places are: by the name as compared, then by identifier.
  assert.deepEqual(log[0], [
    "person.findMany",
    {
      orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    },
  ]);
});

test("creating a person keeps the RUT canonical, the name composed and records who did it", async () => {
  const { db, createPerson, tables, audit, log } = service([], USERS());
  const person = await createPerson(db, {
    ...actor,
    name: "  Carla   Núñez ",
    rut: "12.345.678-5",
    userId: null,
  });
  assert.deepEqual(plain(person), {
    id: "new-1",
    name: "Carla Núñez",
    rut: "12345678-5",
    active: true,
    userId: null,
  });
  assert.deepEqual(plain(tables.person), [
    {
      id: "new-1",
      organizationId: "org-1",
      name: "Carla Núñez",
      nameKey: "carla núñez",
      rut: "12345678-5",
      active: true,
      userId: null,
    },
  ]);
  // Locked, authorized again, then written and recorded.
  assert.deepEqual(
    steps(log).filter((step) => !step.includes(".find")),
    ["lock", "recheck", "person.create", "audit"],
  );
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "person.created",
      entityId: "new-1",
      after: { active: true, userId: null },
    },
  ]);
});

test("a person may be one of the members of the organization", async () => {
  const { db, createPerson, tables, audit } = service([], USERS());
  const person = await createPerson(db, {
    ...actor,
    name: "Diego",
    rut: "76.123.451-k",
    userId: "u2",
  });
  assert.equal(person.userId, "u2");
  assert.equal(person.rut, "76123451-K");
  assert.deepEqual(audit[0].after, { active: true, userId: "u2" });
  assert.equal(tables.person[0].userId, "u2");
});

test("what is not a name or a RUT, or a member of the organization, creates nothing", async () => {
  const {
    db,
    createPerson,
    InvalidPerson,
    LinkedMemberNotFound,
    MemberAlreadyLinked,
    tables,
    audit,
    transactions,
  } = service(PEOPLE(), USERS());
  const make = (input) =>
    createPerson(db, { ...actor, userId: null, ...input });
  for (const input of [
    { name: "", rut: "11111111-1" },
    { name: "   ", rut: "11111111-1" },
    { name: "x".repeat(101), rut: "11111111-1" },
    { name: "Ana", rut: "12.345.678-4" },
    { name: "Ana", rut: "123456785" },
    { name: "Ana", rut: "" },
  ])
    await assert.rejects(
      make(input),
      (error) => error instanceof InvalidPerson,
      JSON.stringify(input),
    );
  // The text is judged before the database is reached.
  assert.deepEqual(transactions, []);
  // A member that does not exist, or is of another organization.
  for (const userId of ["nope", "u9"])
    await assert.rejects(
      make({ name: "Ana", rut: "11111111-1", userId }),
      (error) => error instanceof LinkedMemberNotFound,
      userId,
    );
  // A member who already is a person.
  await assert.rejects(
    make({ name: "Ana", rut: "11111111-1", userId: "u1" }),
    (error) => error instanceof MemberAlreadyLinked,
  );
  assert.equal(tables.person.length, 3);
  assert.deepEqual(audit, []);
});

test("a RUT is of one person in the organization, and free in another", async () => {
  const { db, createPerson, PersonRutTaken, audit } = service(
    PEOPLE(),
    USERS(),
  );
  // Written another way, it is the same RUT.
  for (const written of ["12345678-5", "12.345.678-5", " 12.345.678-5 "])
    await assert.rejects(
      createPerson(db, { ...actor, name: "Otra", rut: written, userId: null }),
      (error) =>
        error instanceof PersonRutTaken &&
        error.message === "A person with that RUT already exists",
      written,
    );
  assert.deepEqual(audit, []);
});

test("the RUT of another organization's person is no obstacle", async () => {
  const other = {
    ...row("x1", "Ajena", "12345678-5"),
    organizationId: "org-2",
  };
  const { db, createPerson, tables } = service([other], USERS());
  const person = await createPerson(db, {
    ...actor,
    name: "Ana",
    rut: "12.345.678-5",
    userId: null,
  });
  assert.equal(person.rut, "12345678-5");
  assert.equal(tables.person.length, 2);
});

test("someone who no longer manages the inventory creates nothing", async () => {
  const { db, createPerson, actorRole, tables, audit } = service([], USERS());
  actorRole.manages = false;
  await assert.rejects(
    createPerson(db, {
      ...actor,
      name: "Ana",
      rut: "12345678-5",
      userId: null,
    }),
    (error) => error instanceof NotAnInventoryManager,
  );
  assert.deepEqual(tables.person, []);
  assert.deepEqual(audit, []);
});

test("changing a person changes only what is asked and names the fields in the record", async () => {
  const { db, updatePerson, tables, audit } = service(PEOPLE(), USERS());
  const change = (input) =>
    updatePerson(db, { ...actor, personId: "p1", ...input });
  assert.deepEqual(plain(await change({ name: " Ana  María " })), {
    id: "p1",
    name: "Ana María",
    rut: "12345678-5",
    active: true,
    userId: null,
  });
  assert.equal(tables.person[0].nameKey, "ana maría");
  await change({ active: false });
  await change({ rut: "11.111.111-1" });
  await change({ userId: "u2" });
  await change({ userId: null });
  assert.deepEqual(
    audit.map(({ action, before, after }) => [action, before, after]),
    [
      [
        "person.updated",
        { active: true, userId: null },
        { active: true, userId: null, changed: ["name"] },
      ],
      [
        "person.updated",
        { active: true, userId: null },
        { active: false, userId: null, changed: ["active"] },
      ],
      [
        "person.updated",
        { active: false, userId: null },
        { active: false, userId: null, changed: ["rut"] },
      ],
      [
        "person.updated",
        { active: false, userId: null },
        { active: false, userId: "u2", changed: ["userId"] },
      ],
      [
        "person.updated",
        { active: false, userId: "u2" },
        { active: false, userId: null, changed: ["userId"] },
      ],
    ],
  );
  // No record holds a name or a RUT: they could not be anonymized later.
  const written = JSON.stringify(audit);
  for (const personal of ["Ana", "María", "12345678", "11111111"])
    assert.equal(written.includes(personal), false, personal);
});

test("what a person already has changes nothing and records nothing", async () => {
  const { db, updatePerson, audit, log } = service(PEOPLE(), USERS());
  const before = log.length;
  const same = await updatePerson(db, {
    ...actor,
    personId: "p1",
    name: "Ana Rojas",
    rut: "12.345.678-5",
    active: true,
    userId: null,
  });
  assert.equal(same.id, "p1");
  assert.deepEqual(audit, []);
  assert.equal(
    steps(log.slice(before)).some((step) => step === "person.update"),
    false,
  );
});

test("a change that cannot be made leaves the person as it was", async () => {
  const {
    db,
    updatePerson,
    PersonNotFound,
    PersonRutTaken,
    InvalidPerson,
    LinkedMemberNotFound,
    MemberAlreadyLinked,
    tables,
    audit,
  } = service(PEOPLE(), USERS());
  const before = plain(tables.person);
  const change = (input, personId = "p1") =>
    updatePerson(db, { ...actor, personId, ...input });
  await assert.rejects(change({ name: "x" }, "missing"), PersonNotFound);
  // Of another organization.
  await assert.rejects(change({ name: "x" }, "x1"), PersonNotFound);
  await assert.rejects(change({ rut: "76123451-K" }), PersonRutTaken);
  await assert.rejects(change({ rut: "12345678-4" }), InvalidPerson);
  await assert.rejects(change({ name: " " }), InvalidPerson);
  await assert.rejects(change({ userId: "u9" }), LinkedMemberNotFound);
  await assert.rejects(change({ userId: "u1" }), MemberAlreadyLinked);
  assert.deepEqual(plain(tables.person), before);
  assert.deepEqual(audit, []);
});

test("a person keeps their member when they are linked to the same one again", async () => {
  const { db, updatePerson, audit } = service(PEOPLE(), USERS());
  await updatePerson(db, {
    ...actor,
    personId: "p2",
    userId: "u1",
  });
  assert.deepEqual(audit, []);
});

test("a person is found in the organization, and in no other", async () => {
  const { db, findPerson, PersonNotFound, modules } = service(
    PEOPLE(),
    USERS(),
  );
  const { inOrganization } = modules["../../../common/organization-scope"];
  const find = (personId) =>
    inOrganization(db, "org-1", (tx) => findPerson(tx, "org-1", personId));
  assert.deepEqual(plain(await find("p2")), {
    id: "p2",
    name: "Beatriz Soto",
    rut: "76123451-K",
    active: false,
    userId: "u1",
  });
  // Of another organization, or not there.
  for (const personId of ["x1", "missing"])
    await assert.rejects(
      find(personId),
      (error) => error instanceof PersonNotFound,
      personId,
    );
});

test("removing a member clears the link of their person and records it", async () => {
  const { db, unlinkMember, tables, audit, modules } = service(
    PEOPLE(),
    USERS(),
  );
  const { inOrganization } = modules["../../../common/organization-scope"];
  await inOrganization(db, "org-1", async (tx) => {
    await unlinkMember(tx, "org-1", "account-1", "u2");
    // Nobody is linked to u2: nothing to clear.
    assert.deepEqual(audit, []);
    await unlinkMember(tx, "org-1", "account-1", "u1");
  });
  assert.equal(tables.person[1].userId, null);
  assert.equal(tables.person[1].active, false);
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "person.updated",
      entityId: "p2",
      before: { active: false, userId: "u1" },
      after: { active: false, userId: null, changed: ["userId"] },
    },
  ]);
});

test("people are found by their RUT, in the organization and in no other", async () => {
  const people = PEOPLE();
  const { db, findPeopleByRut, modules, log } = service(people, USERS());
  const { inOrganization } = modules["../../../common/organization-scope"];
  const find = (ruts) =>
    inOrganization(db, "org-1", (tx) => findPeopleByRut(tx, "org-1", ruts));
  const ours = people.filter(
    ({ organizationId }) => organizationId === "org-1",
  );
  const theirs = people.filter(
    ({ organizationId }) => organizationId !== "org-1",
  );
  assert.ok(ours.length > 1 && theirs.length > 0);
  assert.deepEqual(
    plain(await find([...people.map(({ rut }) => rut), "1-9"])),
    ours.map(({ id, rut, active }) => ({ id, rut, active })),
  );
  const asked = log.length;
  assert.deepEqual(plain(await find([])), []);
  assert.equal(log.length, asked);
});
