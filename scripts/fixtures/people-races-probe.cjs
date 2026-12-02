if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// People: requests that overlap never leave a RUT twice, a member twice, a
// change by someone who just lost the right, or a link to a member who is gone
// (S1, S3, S4, S9).
const assert = require("node:assert/strict");
const path = require("node:path");
const console = require("node:console");
const { setTimeout: sleep } = require("node:timers/promises");
const { newMember, withApp, withTrigger } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

/** A valid RUT: the body and its module 11 digit, written here on purpose. */
function rutOf(body) {
  let sum = 0;
  let factor = 2;
  for (const digit of String(body).split("").reverse()) {
    sum += Number(digit) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const check = 11 - (sum % 11);
  return `${body}-${check === 11 ? "0" : check === 10 ? "K" : check}`;
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const { id: organization } = await db.organization.create({
      data: { name: "people races" },
    });
    const admin = await newMember(db, organization, "Administrador");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const memberId = async (who) =>
      (
        await db.user.findFirstOrThrow({
          where: { organizationId: organization, accountId: who.id },
        })
      ).id;
    let last = 30000000;
    const rut = () => rutOf(++last);

    await withApp(async (call) => {
      const send = async (method, route, who, body) => {
        const response = await call(
          method,
          `/organizations/${organization}/${route}`,
          { cookie: who.cookie, body },
        );
        return { status: response.status, body: await response.json() };
      };
      const add = async (extra = {}) =>
        (
          await send("POST", "people", keeper, {
            name: "Ana",
            rut: rut(),
            ...extra,
          })
        ).body.person;
      const newMemberId = async () =>
        memberId(await newMember(db, organization, "Operador"));
      const slow = (first, second) =>
        withTrigger(
          db,
          { table: "AuditEvent", body: "PERFORM pg_sleep(1); RETURN NEW;" },
          async () => {
            const running = first();
            await sleep(300);
            return Promise.all([running, second()]);
          },
        );

      // S1: three creates of one RUT at once, one wins.
      for (let round = 0; round < 5; round += 1) {
        const taken = rut();
        const results = await Promise.all(
          [keeper, keeper, admin].map((who) =>
            send("POST", "people", who, { name: "Ana", rut: taken }),
          ),
        );
        assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
        assert.equal(
          await db.person.count({
            where: { organizationId: organization, rut: taken },
          }),
          1,
        );
      }

      // S3: two people and a new one claim one member at once, one wins.
      for (let round = 0; round < 5; round += 1) {
        const member = await newMemberId();
        const [one, two] = [await add(), await add()];
        const results = await Promise.all([
          send("PATCH", `people/${one.id}`, keeper, { userId: member }),
          send("PATCH", `people/${two.id}`, keeper, { userId: member }),
          send("POST", "people", admin, {
            name: "Ana",
            rut: rut(),
            userId: member,
          }),
        ]);
        assert.deepEqual(
          results.filter((r) => r.status === 409).map((r) => r.body.message),
          Array(2).fill("That member is already linked to another person"),
        );
        assert.equal(
          results.filter((r) => [200, 201].includes(r.status)).length,
          1,
        );
        assert.equal(await db.person.count({ where: { userId: member } }), 1);
      }

      // S3: a member removed while they are being linked. Whoever comes first,
      // the person stays, unlinked, and the member is gone.
      const afterwards = async (person, member) => {
        assert.equal(
          (await db.person.findUniqueOrThrow({ where: { id: person.id } }))
            .userId,
          null,
        );
        assert.equal(await db.user.count({ where: { id: member } }), 0);
      };
      {
        const [member, person] = [await newMemberId(), await add()];
        const results = await slow(
          () =>
            send("PATCH", `people/${person.id}`, keeper, { userId: member }),
          () => send("DELETE", `members/${member}`, admin),
        );
        assert.deepEqual(
          results.map((r) => r.status),
          [200, 200],
        );
        await afterwards(person, member);
      }
      {
        const [member, person] = [await newMemberId(), await add()];
        const results = await slow(
          () => send("DELETE", `members/${member}`, admin),
          () =>
            send("PATCH", `people/${person.id}`, keeper, { userId: member }),
        );
        assert.deepEqual(
          results.map((r) => r.status),
          [200, 404],
        );
        await afterwards(person, member);
      }
      for (let round = 0; round < 12; round += 1) {
        const [member, person] = [await newMemberId(), await add()];
        const delays = [0, 5, 20, 60];
        const [link, removal] = await Promise.all([
          sleep(delays[round % 4]).then(() =>
            send("PATCH", `people/${person.id}`, keeper, { userId: member }),
          ),
          sleep(delays[(round >> 2) % 4]).then(() =>
            send("DELETE", `members/${member}`, admin),
          ),
        ]);
        assert.equal(removal.status, 200, JSON.stringify(removal.body));
        assert.ok([200, 404].includes(link.status), JSON.stringify(link.body));
        await afterwards(person, member);
      }

      // S4: a manager removed or demoted while their create waits cannot finish it.
      for (const change of [
        (id) => send("DELETE", `members/${id}`, admin),
        (id) => send("PATCH", `members/${id}`, admin, { role: "Operador" }),
      ]) {
        const manager = await newMember(db, organization, "EncargadoMaterial");
        const managerId = await memberId(manager);
        const taken = rut();
        const [changed, created] = await slow(
          () => change(managerId),
          () => send("POST", "people", manager, { name: "Late", rut: taken }),
        );
        assert.equal(changed.status, 200);
        assert.equal(created.status, 403);
        assert.equal(
          await db.person.count({
            where: { rut: taken, organizationId: organization },
          }),
          0,
        );
      }
    });
    console.log("people races: ok");
  } finally {
    await db.$disconnect();
  }
  process.exitCode = 0;
})();
