if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The registry of people over HTTP and in the database. The API under test
// connects as the user row-level security restricts; the owner prepares and
// inspects.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  answers,
  auditOf,
  newMember,
  overlap,
  withApp,
  withTrigger,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const RUT_TAKEN = "A person with that RUT already exists";
const LINKED = "That member is already linked to another person";
// Valid RUTs, by module 11.
const ANA = "12345678-5";
const BEATRIZ = "76123451-K";
const CARLOS = "11111111-1";
const DIEGO = "9999999-3";
const ELENA = "22222222-2";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const organization = await newOrganization("people");
    const other = await newOrganization("people-other");
    const member = (role, organizationId = organization) =>
      newMember(db, organizationId, role);
    const admin = await member("Administrador");
    const keeper = await member("EncargadoMaterial");
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const stranger = await member("Administrador", other);
    /** The member of an organization an account is: what a person links to. */
    const userOf = async (who, organizationId = organization) =>
      (
        await db.user.findFirstOrThrow({
          where: { organizationId, accountId: who.id },
        })
      ).id;

    const base = (organizationId = organization) =>
      `/organizations/${organizationId}`;
    const rows = async () => ({
      people: await db.person.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });
    const nothingChanged = async (use) => {
      const before = await rows();
      await use();
      assert.deepEqual(await rows(), before);
    };
    const events = (entityId) => auditOf(db, entityId);

    await withApp(async (call) => {
      const send = (
        method,
        route,
        body,
        { who = keeper, organizationId = organization, ...options } = {},
      ) =>
        call(method, `${base(organizationId)}/${route}`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const list = async (options) =>
        (await answers(await send("GET", "people", undefined, options), 200))
          .people;
      const add = async (body, options) =>
        (await answers(await send("POST", "people", body, options), 201))
          .person;
      const change = (id, body, options) =>
        send("PATCH", `people/${id}`, body, options);

      // Everyone reads the registry; only those who manage the inventory change it.
      for (const who of [admin, keeper, operator, reader])
        assert.deepEqual(await list({ who }), []);
      await answers(
        await send("GET", "people", undefined, { who: stranger }),
        404,
      );
      await answers(await send("GET", "people", undefined, { who: null }), 403);
      // Names and RUTs are personal data: no one keeps a copy.
      assert.equal(
        (await send("GET", "people")).headers.get("cache-control"),
        "no-store",
      );

      const person = { name: "Ana Rojas", rut: ANA };
      await nothingChanged(async () => {
        for (const who of [operator, reader, null])
          await answers(await send("POST", "people", person, { who }), 403);
        await answers(
          await send("POST", "people", person, { who: stranger }),
          404,
        );
        for (const origin of [null, "https://evil.example.test"])
          await answers(await send("POST", "people", person, { origin }), 403);
        await answers(
          await send("POST", "people", person, { type: "text/plain" }),
          415,
        );
        for (const body of [
          {},
          { name: "Ana" },
          { rut: ANA },
          { name: "", rut: ANA },
          { name: "two\nlines", rut: ANA },
          { name: "x".repeat(101), rut: ANA },
          { name: "​", rut: ANA },
          // Wrong check digit, no hyphen, not text, not a RUT at all.
          { name: "Ana", rut: "12345678-4" },
          { name: "Ana", rut: "123456785" },
          { name: "Ana", rut: 12345678 },
          { name: "Ana", rut: "uno" },
          { ...person, userId: "nope" },
          { ...person, userId: 3 },
        ])
          await answers(
            await send("POST", "people", body),
            400,
            "Invalid request",
          );
      });

      // Creating: the name composed, the RUT without dots, one entry in the log.
      // What is not the caller's to say is ignored: the organization comes from
      // the session, and a new person is active.
      const ana = await add({
        name: "  Ana   Rojas ",
        rut: "12.345.678-5",
        organizationId: other,
        id: "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e",
        active: false,
      });
      assert.deepEqual(ana, {
        id: ana.id,
        name: "Ana Rojas",
        rut: ANA,
        active: true,
        userId: null,
      });
      const { createdAt, ...stored } = await db.person.findUniqueOrThrow({
        where: { id: ana.id },
      });
      assert.ok(createdAt instanceof Date);
      assert.deepEqual(stored, {
        ...ana,
        organizationId: organization,
        nameKey: "ana rojas",
        erasedAt: null,
      });
      const record = (action, id, before, after, actor = keeper) => ({
        organizationId: organization,
        actorAccountId: actor.id,
        action,
        entityType: "Person",
        before,
        after,
      });
      assert.deepEqual(await events(ana.id), [
        record("person.created", ana.id, null, { active: true, userId: null }),
      ]);

      // A RUT is of one person in an organization, however it is written.
      for (const rut of [ANA, "12.345.678-5", " 12.345.678-5"])
        await nothingChanged(async () =>
          answers(
            await send("POST", "people", { name: "Otra", rut }),
            409,
            RUT_TAKEN,
          ),
        );
      // In another organization it is free.
      const abroad = await add(
        { name: "Ana de otra", rut: ANA },
        { who: stranger, organizationId: other },
      );
      assert.equal(abroad.rut, ANA);
      assert.deepEqual(await list({ who: stranger, organizationId: other }), [
        abroad,
      ]);

      // The registry is in order, and holds only this organization's people.
      const beatriz = await add({ name: "beatriz Soto", rut: "76.123.451-k" });
      const carlos = await add({ name: "Carlos Pérez", rut: CARLOS });
      assert.deepEqual(await list({ who: reader }), [ana, beatriz, carlos]);

      // Changing: only what is sent, and the same again changes nothing.
      const rename = await answers(
        await change(ana.id, { name: " Ana  María Rojas " }),
        200,
      );
      assert.deepEqual(rename.person, { ...ana, name: "Ana María Rojas" });
      assert.equal(
        (await db.person.findUniqueOrThrow({ where: { id: ana.id } })).nameKey,
        "ana maría rojas",
      );
      await nothingChanged(async () => {
        for (const body of [
          { name: "Ana María Rojas" },
          { rut: "12.345.678-5" },
          { active: true },
          { userId: null },
        ])
          assert.deepEqual(
            (await answers(await change(ana.id, body), 200)).person,
            { ...ana, name: "Ana María Rojas" },
          );
      });
      // Out of use, and back.
      assert.equal(
        (await answers(await change(ana.id, { active: false }), 200)).person
          .active,
        false,
      );
      assert.deepEqual(
        (await list({ who: reader })).map(({ active }) => active),
        [false, true, true],
      );
      await answers(await change(ana.id, { active: true }), 200);
      assert.deepEqual(await events(ana.id), [
        record("person.created", ana.id, null, { active: true, userId: null }),
        record(
          "person.updated",
          ana.id,
          { active: true, userId: null },
          { active: true, userId: null, changed: ["name"] },
        ),
        record(
          "person.updated",
          ana.id,
          { active: true, userId: null },
          { active: false, userId: null, changed: ["active"] },
        ),
        record(
          "person.updated",
          ana.id,
          { active: false, userId: null },
          { active: true, userId: null, changed: ["active"] },
        ),
      ]);
      // A RUT of another person of the organization is refused; a new one is not.
      await nothingChanged(async () => {
        await answers(await change(ana.id, { rut: BEATRIZ }), 409, RUT_TAKEN);
        for (const body of [
          {},
          { name: " " },
          { name: 3 },
          { rut: "12345678-4" },
          { rut: null },
          { active: "no" },
          { active: null },
          { userId: "nope" },
        ])
          await answers(await change(ana.id, body), 400, "Invalid request");
        for (const who of [operator, reader, null])
          await answers(await change(ana.id, { active: false }, { who }), 403);
        // A person of another organization does not exist for this one.
        await answers(await change(abroad.id, { active: false }), 404);
        await answers(
          await change("6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e", {
            active: false,
          }),
          404,
        );
        await answers(await change("nope", { active: false }), 404);
      });
      assert.equal(
        (await answers(await change(carlos.id, { rut: DIEGO }), 200)).person
          .rut,
        DIEGO,
      );
      await answers(await change(carlos.id, { rut: CARLOS }), 200);

      // The link with a member: one person per member, of the same organization.
      const adminUser = await userOf(admin);
      const keeperUser = await userOf(keeper);
      const linked = await answers(
        await change(ana.id, { userId: adminUser.toUpperCase() }),
        200,
      );
      assert.equal(linked.person.userId, adminUser);
      await nothingChanged(async () => {
        await answers(
          await change(beatriz.id, { userId: adminUser }),
          409,
          LINKED,
        );
        await answers(
          await send("POST", "people", {
            name: "Otro",
            rut: DIEGO,
            userId: adminUser,
          }),
          409,
          LINKED,
        );
        // A member of another organization, and one that does not exist.
        for (const userId of [
          await userOf(stranger, other),
          "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e",
        ])
          for (const attempt of [
            () => change(beatriz.id, { userId }),
            () => send("POST", "people", { name: "Otro", rut: DIEGO, userId }),
          ])
            await answers(await attempt(), 404);
      });
      // The same person is still linked to the same member: no change.
      await answers(await change(ana.id, { userId: adminUser }), 200);
      const diego = await add({
        name: "Diego",
        rut: DIEGO,
        userId: keeperUser,
      });
      assert.equal(diego.userId, keeperUser);
      assert.equal(
        (await answers(await change(diego.id, { userId: null }), 200)).person
          .userId,
        null,
      );
      await answers(await change(diego.id, { userId: keeperUser }), 200);

      // The database holds the same rules, whoever asks.
      await nothingChanged(async () => {
        const insert = (rut, userId = null, organizationId = organization) =>
          db.person.create({
            data: { organizationId, name: "x", nameKey: "x", rut, userId },
          });
        for (const rut of [
          "012345678-5",
          "12.345.678-5",
          "12345678-k",
          "1234567-",
          "-5",
          "",
        ])
          await assert.rejects(insert(rut), /Person_rut_check/, rut);
        await assert.rejects(
          insert("5-0", await userOf(stranger, other)),
          /Person_organizationId_userId_fkey/,
        );
        await assert.rejects(
          insert(ANA),
          /Person_organizationId_rut_key|\("organizationId", "rut"\)/,
        );
        await assert.rejects(
          insert("5-0", adminUser),
          /Person_organizationId_userId_key|\("organizationId", "userId"\)/,
        );
      });

      // The change and its record are written together or not at all.
      await withTrigger(
        db,
        { table: "AuditEvent", body: "RAISE EXCEPTION 'probe';" },
        () =>
          nothingChanged(async () => {
            for (const response of [
              await send("POST", "people", { name: "Elena", rut: ELENA }),
              await change(carlos.id, { name: "Carlos P." }),
            ])
              assert.equal(response.status, 500);
          }),
      );

      // Two requests for one RUT, or for one member: one is written.
      assert.deepEqual(
        await overlap(
          db,
          () => send("POST", "people", { name: "Elena", rut: ELENA }),
          () =>
            send("POST", "people", { name: "Elena B", rut: "22.222.222-2" }),
        ),
        [201, 409],
      );
      const elena = (await list()).find(({ rut }) => rut === ELENA);
      assert.ok(elena);
      const readerUser = await userOf(reader);
      assert.deepEqual(
        await overlap(
          db,
          () => change(elena.id, { userId: readerUser }),
          () => change(carlos.id, { userId: readerUser }),
        ),
        [200, 409],
      );

      // Nothing the log holds could be anonymized later: no name, no RUT.
      const written = JSON.stringify(
        await db.auditEvent.findMany({ where: { entityType: "Person" } }),
      );
      for (const personal of [
        "Ana",
        "Rojas",
        "Beatriz",
        "Soto",
        "Carlos",
        "Diego",
        "Elena",
        "12345678",
        "76123451",
        "11111111",
        "9999999",
        "22222222",
      ])
        assert.equal(written.includes(personal), false, personal);

      // Removing a member keeps the person, and clears the link.
      const leaving = await member("Consulta");
      const leavingUser = await userOf(leaving);
      const franRut = "10000000-8";
      const kept = await add({
        name: "Fran",
        rut: franRut,
        userId: leavingUser,
      });
      assert.equal(kept.userId, leavingUser);
      const removed = await call("DELETE", `${base()}/members/${leavingUser}`, {
        cookie: admin.cookie,
      });
      await answers(removed, 200);
      assert.equal(await db.user.count({ where: { id: leavingUser } }), 0);
      assert.deepEqual(
        (await list({ who: admin })).find(({ id }) => id === kept.id),
        { ...kept, userId: null },
      );
      assert.deepEqual(await events(kept.id), [
        record("person.created", kept.id, null, {
          active: true,
          userId: leavingUser,
        }),
        record(
          "person.updated",
          kept.id,
          { active: true, userId: leavingUser },
          { active: true, userId: null, changed: ["userId"] },
          admin,
        ),
      ]);
      // A member nobody is linked to leaves as before.
      const plain = await member("Consulta");
      await answers(
        await call("DELETE", `${base()}/members/${await userOf(plain)}`, {
          cookie: admin.cookie,
        }),
        200,
      );
    });

    console.log("PASS people");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
