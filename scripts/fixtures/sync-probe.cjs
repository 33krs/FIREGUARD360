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
      const old = inspected({ secondsAgo: 2 * DAY, items: ["Sin daños"] });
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

      // What the state of things refuses is kept for who manages the inventory;
      // what was refused above was not, unless it was done without signal.
      const review = "/discrepancies";
      const open = async () => (await read(review)).discrepancies;
      const before = await open();
      // The three late handovers of the mask.
      assert.equal(before.length, 3);
      assert.deepEqual(
        before.map(({ reason }) => reason),
        Array(3).fill("The asset has moved since"),
      );
      const close = (id, who = member) =>
        send(`${review}/${id}/closure`, {}, who);
      for (const { id } of before) assert.equal((await close(id)).status, 200);
      assert.deepEqual(await open(), []);

      const hose = await newAsset("SYNC-3");
      const taken = handover({ note: "Turno de noche" });
      await make("POST", movementsOf(hose), taken);
      const conflicting = handover({
        secondsAgo: 2 * HOUR,
        after: taken.operationId,
        note: "En el incendio",
      });
      const refused = await send(movementsOf(hose), conflicting);
      assert.equal(refused.status, 409);
      assert.deepEqual(await refused.json(), {
        statusCode: 409,
        error: "Conflict",
        message: "The asset is already assigned",
        kept: true,
      });
      let [entry] = await open();
      assert.equal(entry.kind, "assignment");
      assert.deepEqual(entry.asset, {
        id: hose.id,
        code: "SYNC-3",
        name: "Equipo SYNC-3",
      });
      assert.equal(entry.reason, "The asset is already assigned");
      assert.ok(isAgo(entry.occurredAt, 2 * HOUR), entry.occurredAt);
      assert.ok(isAgo(entry.receivedAt, 0), entry.receivedAt);
      assert.deepEqual(entry.by, { name: null, role: "Administrador" });
      assert.deepEqual(entry.asked, {
        person: "Persona (sync)",
        destination: null,
        dueOn: null,
        note: "En el incendio",
        results: null,
      });
      // Sent again, when it would be applied, it is still refused, and kept once.
      await make("POST", movementsOf(hose), takenBack());
      const resent = await send(movementsOf(hose), {
        ...conflicting,
        secondsAgo: 3 * HOUR,
      });
      assert.equal(resent.status, 409);
      assert.equal((await resent.json()).kept, true);
      assert.equal((await open()).length, 1);
      assert.equal((await read(movementsOf(hose))).movements.length, 2);

      // What it names being gone is kept too; an asset that never was is not.
      const gone = handover({
        secondsAgo: 60,
        after: null,
        personId: randomUUID(),
      });
      const away = await newAsset("SYNC-4");
      const missing = await send(movementsOf(away), gone);
      assert.equal(missing.status, 404);
      assert.equal((await missing.json()).kept, true);
      const nowhere = await send(
        movementsOf({ id: randomUUID() }),
        handover({ secondsAgo: 60, after: null }),
      );
      assert.equal(nowhere.status, 404);
      assert.equal((await nowhere.json()).kept, undefined);
      // Neither is what was refused while recorded at once.
      const atOnce = await send(movementsOf(away), takenBack(), member);
      assert.equal(atOnce.status, 409);
      assert.equal((await atOnce.json()).kept, undefined);
      assert.equal((await open()).length, 2);

      // An inspection refused because the checklist changed keeps what was
      // answered, with the items the app showed.
      await make("PUT", checklist, {
        items: [
          { text: "Sin daños", critical: true },
          { text: "Con precinto", critical: false },
        ],
      });
      const outdated = {
        operationId: randomUUID(),
        assetId: away.id,
        version: 1,
        results: [{ answer: "NO_CUMPLE", note: "Trizado" }],
        items: ["Sin daños"],
        secondsAgo: HOUR,
      };
      const changed = await send(inspections, outdated);
      assert.equal(changed.status, 409);
      assert.equal((await changed.json()).kept, true);
      const entries = await open();
      entry = entries.find(({ kind }) => kind === "inspection");
      assert.equal(entry.asset.code, "SYNC-4");
      assert.deepEqual(entry.asked, {
        person: null,
        destination: null,
        dueOn: null,
        note: null,
        results: [{ text: "Sin daños", answer: "NO_CUMPLE", note: "Trizado" }],
      });
      const resigned = await send(inspections, { ...outdated, version: 2 });
      assert.equal(resigned.status, 409);
      assert.equal((await resigned.json()).kept, true);
      assert.equal((await open()).length, 3);

      // Only who manages the inventory, from the web, reviews them; closing
      // twice records once.
      const operator = await newMember(db, organization.id, "Operador");
      const listed = (who) => call("GET", `${at}${review}`, who);
      assert.equal((await listed(operator)).status, 403);
      assert.equal((await close(entry.id, operator)).status, 403);
      assert.equal((await close(entry.id, app)).status, 403);
      const manager = await newMember(db, organization.id, "EncargadoMaterial");
      assert.equal((await close(entry.id, manager)).status, 200);
      assert.equal((await close(entry.id, manager)).status, 200);
      assert.equal((await close(randomUUID())).status, 404);
      assert.equal((await open()).length, 2);
      const audits = (action) =>
        db.auditEvent.findMany({
          where: { organizationId: organization.id, action },
        });
      assert.equal((await audits("discrepancy.recorded")).length, 6);
      const closures = await audits("discrepancy.closed");
      assert.equal(closures.length, 4);
      assert.ok(!JSON.stringify(closures).includes("Trizado"));
      assert.ok(
        !JSON.stringify(await audits("discrepancy.recorded")).includes(
          "incendio",
        ),
      );
      // Another organization's are not reachable under its own.
      const other = await db.organization.create({
        data: { name: "phi (sync)" },
      });
      const stranger = await newMember(db, other.id, "Administrador");
      const foreign = await call(
        "POST",
        `/organizations/${other.id}${review}/${entries[0].id}/closure`,
        { ...stranger, body: {} },
      );
      assert.equal(foreign.status, 404);

      // The phone learns from the history which movement was the last, even one
      // another recorded, and says it in `after`.
      const cord = await newAsset("SYNC-5");
      await make("POST", movementsOf(cord), handover());
      const known = await (
        await call("GET", `${at}${movementsOf(cord)}`, app)
      ).json();
      const [last] = known.movements;
      const returned = await send(
        movementsOf(cord),
        takenBack({ secondsAgo: 30, after: last.operationId }),
      );
      assert.equal(returned.status, 201);

      // Refused and kept, it is not applied even if it arrives as sent at once.
      const rope = await newAsset("SYNC-6");
      const first = handover();
      await make("POST", movementsOf(rope), first);
      const late = handover({ secondsAgo: 60, after: first.operationId });
      assert.equal((await send(movementsOf(rope), late)).status, 409);
      await make("POST", movementsOf(rope), takenBack());
      const { operationId, kind, personId } = late;
      const online = await send(movementsOf(rope), {
        operationId,
        kind,
        personId,
      });
      assert.equal(online.status, 409);
      assert.equal((await online.json()).kept, true);
      assert.equal((await read(movementsOf(rope))).movements.length, 2);

      // An asset that changed category meanwhile has another checklist, which
      // may have the same version and as many items.
      const categoryWith = async (name, ...texts) => {
        const made = await make("POST", "/categories", {
          group: "EppEra",
          name,
        });
        await make("PUT", `/maintenance/checklists/${made.category.id}`, {
          items: texts.map((text) => ({ text, critical: false })),
        });
        return made.category;
      };
      const harness = await categoryWith("Arneses", "Sin cortes");
      const others = [
        await categoryWith("Mangueras", "Seca"),
        await categoryWith("Escalas", "Recta", "Sin óxido"),
      ];
      for (const [index, next] of others.entries()) {
        const moved = await newAsset(`SYNC-7${index}`);
        const patch = (categoryId) =>
          make("PATCH", `/assets/${moved.id}`, { categoryId });
        await patch(harness.id);
        const queued = {
          operationId: randomUUID(),
          assetId: moved.id,
          version: 1,
          results: [{ answer: "CUMPLE" }],
          items: ["Sin cortes"],
          secondsAgo: HOUR,
        };
        await patch(next.id);
        const answered = await send(inspections, queued);
        assert.equal(answered.status, 409);
        assert.equal((await answered.json()).kept, true);
        assert.equal(
          await db.inspection.count({
            where: { organizationId: organization.id, assetId: moved.id },
          }),
          0,
        );
      }
      // A queued one says which items it answered.
      for (const items of [undefined, "Sin daños", [1], []]) {
        const unsaid = await send(
          inspections,
          inspected({ items, secondsAgo: 1 }),
        );
        assert.equal(unsaid.status, 400, JSON.stringify(items));
      }

      // A return that is refused is kept with where it was to go.
      const pump = await newAsset("SYNC-8");
      await make("POST", movementsOf(pump), handover());
      const [held] = (await read(movementsOf(pump))).movements;
      for (const [status, changes] of [
        [409, { after: null, placeId: place.id, note: "Al cuartel" }],
        [404, { after: held.operationId, placeId: randomUUID() }],
        [409, { after: held.operationId, containerId: mask.id }],
      ]) {
        const lost = await send(
          movementsOf(pump),
          takenBack({ secondsAgo: 60, ...changes }),
        );
        assert.equal(lost.status, status);
        assert.equal((await lost.json()).kept, true);
      }
      const returns = (await open()).filter(
        ({ asset }) => asset.code === "SYNC-8",
      );
      assert.deepEqual(
        returns.map(({ kind, reason }) => [kind, reason]),
        [
          ["return", "The asset has moved since"],
          ["return", "The place was not found"],
          [
            "return",
            "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted",
          ],
        ],
      );
      assert.deepEqual(returns[0].asked, {
        person: null,
        destination: "Cuartel",
        dueOn: null,
        note: "Al cuartel",
        results: null,
      });
      // None of them took it back.
      assert.equal((await read(movementsOf(pump))).movements.length, 1);

      // The copy the app keeps: every asset, with what reading them one at a
      // time would tell.
      const copyOf = async (who) => {
        const answer = await call("GET", `${at}/offline/assets`, who);
        assert.equal(answer.status, 200);
        assert.equal(answer.headers.get("cache-control"), "no-store");
        return (await answer.json()).assets;
      };
      const lent = await newAsset("SYNC-9");
      const idle = await newAsset("SYNC-10");
      const mistake = await newAsset("SYNC-11");
      await make("DELETE", `/assets/${mistake.id}`);
      await make("POST", movementsOf(lent), handover({ dueOn: dayAgo(-3) }));
      const copy = await copyOf(app);
      const copied = (asset) => copy.find(({ id }) => id === asset.id);
      assert.equal(copied(mistake), undefined);
      assert.equal(
        copy.length,
        await db.asset.count({
          where: { organizationId: organization.id, deletedAt: null },
        }),
      );
      for (const asset of [lent, idle, hose, mask]) {
        const alone = await read(`/assets/${asset.id}`);
        const history = await read(movementsOf(asset));
        assert.deepEqual(copied(asset), {
          ...alone.asset,
          holder: history.holder,
          lastOperationId: history.movements[0]?.operationId ?? null,
        });
      }
      assert.ok(copied(lent).holder);
      assert.ok(copied(lent).qrToken);
      assert.equal(copied(idle).lastOperationId, null);
      assert.deepEqual(await copyOf(member), copy);
      assert.equal(
        (
          await call(
            "GET",
            `/organizations/${randomUUID()}/offline/assets`,
            app,
          )
        ).status,
        404,
      );
    });
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
