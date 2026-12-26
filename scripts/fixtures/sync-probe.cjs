if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What the app did without signal and sends later. The API under test connects
// as the user row-level security restricts.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);

const HOUR = 3600;
const DAY = 24 * HOUR;

/** Whether a moment is that many seconds ago, give or take a slow machine. */
const isAgo = (moment, seconds) =>
  Math.abs(Date.now() - new Date(moment).getTime() - seconds * 1000) < 60_000;

const dayAgo = (days) =>
  new Date(Date.now() - days * DAY * 1000).toISOString().slice(0, 10);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = await db.organization.create({
      data: { name: "upsilon (sync)" },
    });
    const member = await newMember(db, organization.id, "Administrador");
    const { emailCanonical: email } = await db.account.update({
      where: { id: member.id },
      data: { passwordHash: await hashPassword("the-sync-password") },
    });

    await withApp(async (call) => {
      const signIn = await call("POST", "/login/token", {
        origin: "",
        body: { email, password: "the-sync-password" },
      });
      const { token } = await signIn.json();
      const app = { origin: "", authorization: `Bearer ${token}` };

      const at = `/organizations/${organization.id}`;
      const make = async (method, address, body) => {
        const made = await call(method, `${at}${address}`, { ...member, body });
        assert.ok(made.ok, `${address} ${made.status}`);
        return made.json();
      };
      const read = async (address) => make("GET", address);
      const { place } = await make("POST", "/places", { name: "Cuartel" });
      const { category } = await make("POST", "/categories", {
        group: "EppEra",
        name: "ERA (sync)",
      });
      const newAsset = async (code) =>
        (
          await make("POST", "/assets", {
            code,
            name: `Equipo ${code}`,
            categoryId: category.id,
            placeId: place.id,
            state: "OPERATIVO",
          })
        ).asset;
      const { person } = await make("POST", "/people", {
        name: "Persona (sync)",
        rut: "11111111-1",
      });
      const checklist = `/maintenance/checklists/${category.id}`;
      await make("PUT", checklist, {
        items: [{ text: "Sin daños", critical: true }],
      });

      const movementsOf = (asset) => `/assets/${asset.id}/movements`;
      const send = (address, body, who = app) =>
        call("POST", `${at}${address}`, { ...who, body });
      const handover = (changes) => ({
        operationId: randomUUID(),
        kind: "assignment",
        personId: person.id,
        ...changes,
      });
      const takenBack = (changes) => ({
        operationId: randomUUID(),
        kind: "return",
        ...changes,
      });

      // A handover and the return of it, both done without signal: each says
      // what was the last movement the phone knew.
      const mask = await newAsset("SYNC-1");
      const given = handover({ secondsAgo: HOUR, after: null });
      assert.equal((await send(movementsOf(mask), given)).status, 201);
      let history = await read(movementsOf(mask));
      assert.ok(
        isAgo(history.movements[0].recordedAt, HOUR),
        history.movements[0].recordedAt,
      );
      assert.ok(isAgo(history.holder.since, HOUR), history.holder.since);
      const back = takenBack({
        secondsAgo: HOUR / 2,
        after: given.operationId,
      });
      assert.equal((await send(movementsOf(mask), back)).status, 201);
      history = await read(movementsOf(mask));
      assert.ok(isAgo(history.movements[0].recordedAt, HOUR / 2));
      // The arrival is kept too.
      const stored = await db.movement.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          operationId: back.operationId,
        },
      });
      assert.ok(isAgo(stored.createdAt, 0));
      assert.ok(isAgo(stored.occurredAt, HOUR / 2));
      // Sent again, later, it is the same one.
      const again = { ...back, secondsAgo: HOUR };
      assert.equal((await send(movementsOf(mask), again)).status, 200);

      // The asset moved after what the phone knew: it is not applied.
      for (const after of [null, given.operationId, randomUUID()]) {
        const late = handover({ secondsAgo: 60, after });
        const refused = await send(movementsOf(mask), late);
        assert.equal(refused.status, 409);
        assert.equal(
          (await refused.json()).message,
          "The asset has moved since",
        );
      }
      assert.equal((await read(movementsOf(mask))).movements.length, 2);

      // What is recorded at once carries no time and no `after`.
      assert.equal(
        (await send(movementsOf(mask), handover(), member)).status,
        201,
      );
      history = await read(movementsOf(mask));
      assert.ok(isAgo(history.movements[0].recordedAt, 0));

      // Only a queued request says when, and only the app queues.
      const spare = await newAsset("SYNC-2");
      for (const changes of [
        { secondsAgo: HOUR },
        { secondsAgo: HOUR, after: "x" },
        { secondsAgo: -1, after: null },
        { secondsAgo: 1.5, after: null },
        { secondsAgo: "60", after: null },
        { secondsAgo: null, after: null },
        { secondsAgo: 30 * DAY + 1, after: null },
      ]) {
        const refused = await send(movementsOf(spare), handover(changes));
        assert.equal(refused.status, 400, JSON.stringify(changes));
      }
      const fromWeb = handover({ secondsAgo: 60, after: null });
      assert.equal(
        (await send(movementsOf(spare), fromWeb, member)).status,
        400,
      );
      assert.equal((await read(movementsOf(spare))).movements.length, 0);

      // The day it is due back is checked against the day it was handed over.
      const dated = handover({
        secondsAgo: 3 * DAY,
        after: null,
        dueOn: dayAgo(1),
      });
      assert.equal((await send(movementsOf(spare), dated)).status, 201);

      // An inspection done without signal is dated when it was done.
      const inspections = "/maintenance/inspections";
      const inspected = (changes) => ({
        operationId: randomUUID(),
        assetId: spare.id,
        version: 1,
        results: [{ answer: "CUMPLE" }],
        ...changes,
      });
      const old = inspected({ secondsAgo: 2 * DAY });
      const answer = await send(inspections, old);
      assert.equal(answer.status, 201);
      const { inspection } = await answer.json();
      const { signedAt } = inspection.signature;
      assert.ok(isAgo(signedAt, 2 * DAY), signedAt);
      const kept = await db.inspection.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          operationId: old.operationId,
        },
      });
      assert.ok(isAgo(kept.receivedAt, 0));
      // Recorded at once, nothing arrives later.
      const now = inspected();
      assert.equal((await send(inspections, now, member)).status, 201);
      const direct = await db.inspection.findFirstOrThrow({
        where: {
          organizationId: organization.id,
          operationId: now.operationId,
        },
      });
      assert.equal(direct.receivedAt, null);
      for (const changes of [
        { secondsAgo: -1 },
        { secondsAgo: "60" },
        { secondsAgo: 30 * DAY + 1 },
      ]) {
        const refused = await send(inspections, inspected(changes));
        assert.equal(refused.status, 400, JSON.stringify(changes));
      }
      const webQueued = inspected({ secondsAgo: 60 });
      assert.equal((await send(inspections, webQueued, member)).status, 400);
    });
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
