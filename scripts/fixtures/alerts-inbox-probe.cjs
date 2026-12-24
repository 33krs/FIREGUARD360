if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The inbox of alerts over HTTP (S4, S6.6, S10): what still stands, what takes
// each alert away, who may read it, and nothing of another organization.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { addDays, calendarDayIn } = load(
  "modules/mantenciones/dominio/dates.js",
);

const today = calendarDayIn(new Date());
const day = (offset) => addDays(today, offset);
const date = (offset) => new Date(`${day(offset)}T00:00:00Z`);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = async () => {
      const { id } = await db.organization.create({
        data: { name: `inbox ${randomUUID()}` },
      });
      const owned = { organizationId: id };
      const category = await db.category.create({
        data: { ...owned, group: "EppEra", name: "C", nameKey: randomUUID() },
      });
      const place = await db.place.create({
        data: { ...owned, name: "P", nameKey: randomUUID() },
      });
      const person = await db.person.create({
        data: {
          ...owned,
          name: "Ana",
          nameKey: randomUUID(),
          rut: "11111111-1",
        },
      });
      const asset = (code, fields = {}) =>
        db.asset.create({
          data: {
            ...owned,
            code,
            codeKey: randomUUID(),
            name: `Activo ${code}`,
            categoryId: category.id,
            placeId: place.id,
            state: "OPERATIVO",
            qrToken: randomUUID(),
            ...fields,
          },
        });
      const movement = (kind, assetId, fields = {}) =>
        db.movement.create({
          data: {
            ...owned,
            operationId: randomUUID(),
            kind,
            assetId,
            actorAccountId: randomUUID(),
            ...fields,
          },
        });
      const lend = async (assetId, dueOn) => {
        const opened = await movement("ASIGNACION", assetId, {
          personId: person.id,
          dueOn,
        });
        return db.assignment.create({
          data: {
            ...owned,
            assetId,
            personId: person.id,
            openedById: opened.id,
            dueOn,
          },
        });
      };
      /** A failed critical inspection of yesterday, and its corrective order. */
      const fail = async (assetId, orderFields = {}) => {
        const order = await db.workOrder.create({
          data: {
            ...owned,
            assetId,
            kind: "CORRECTIVA",
            reason: "torn",
            ...orderFields,
          },
        });
        const inspection = await db.inspection.create({
          data: {
            ...owned,
            operationId: randomUUID(),
            assetId,
            inspectorAccountId: randomUUID(),
            inspectorRole: "Operador",
            outcome: "REPROBADA",
            results: [{ text: "seam", critical: true, answer: "NO_CUMPLE" }],
            correctiveOrderId: order.id,
            inspectedAt: new Date(`${day(-1)}T15:00:00Z`),
          },
        });
        return { order, inspection };
      };
      return { id, owned, place, asset, movement, lend, fail };
    };
    const done = () => ({
      status: "REALIZADA",
      doneOn: date(0),
      closedAt: new Date(),
      closedByAccountId: randomUUID(),
    });

    const ours = await organization();
    const theirs = await organization();

    const expiring = await ours.asset("A-1", { expiryDate: date(10) });
    const expired = await ours.asset("A-2", { expiryDate: date(-2) });
    await ours.asset("A-3", { expiryDate: date(45) });
    await ours.asset("A-4", {
      expiryDate: date(-2),
      state: "DE_BAJA",
      decommissionedOn: date(-1),
      decommissionReason: "broken",
    });
    await ours.asset("A-5", { expiryDate: date(-2), deletedAt: new Date() });
    const planned = await ours.asset("B-1");
    const plan = await db.maintenancePlan.create({
      data: {
        ...ours.owned,
        name: "Prueba hidrostática",
        assetId: planned.id,
        intervalMonths: 6,
        firstDate: date(5),
      },
    });
    const lent = await ours.asset("C-1");
    const loan = await ours.lend(lent.id, date(-1));
    // Due today is not late.
    const lentToday = await ours.asset("C-2");
    await ours.lend(lentToday.id, date(0));
    const broken = await ours.asset("D-1");
    const failure = await ours.fail(broken.id);
    // Resolved already: the email told it, the inbox no longer does.
    const mended = await ours.asset("D-2");
    await ours.fail(mended.id, done());
    await theirs.asset("Z-1", { expiryDate: date(-2) });

    const members = {};
    for (const role of [
      "Administrador",
      "EncargadoMaterial",
      "Operador",
      "Consulta",
    ])
      members[role] = await newMember(db, ours.id, role);
    const stranger = await newMember(db, theirs.id, "Administrador");

    const alert = (kind, stage, asset, subjectId, referenceOn, planName) => ({
      kind,
      stage,
      assetId: asset.id,
      assetCode: asset.code,
      assetName: asset.name,
      subjectId,
      referenceOn,
      planName: planName ?? null,
    });
    const standing = {
      expired: alert("VENCIMIENTO", "VENCIDO", expired, expired.id, day(-2)),
      failure: alert(
        "INSPECCION",
        "INMEDIATA",
        broken,
        failure.inspection.id,
        day(-1),
      ),
      loan: alert("PRESTAMO", "VENCIDO", lent, loan.id, day(-1)),
      plan: alert(
        "MANTENCION",
        "DIAS_7",
        planned,
        plan.id,
        day(5),
        "Prueba hidrostática",
      ),
      expiring: alert("VENCIMIENTO", "DIAS_15", expiring, expiring.id, day(10)),
    };

    await withApp(async (call) => {
      const read = (who, organizationId = ours.id) =>
        call("GET", `/organizations/${organizationId}/alerts`, {
          cookie: who?.cookie,
        });
      /** What the inbox holds, from the earliest day, then by code. */
      const listed = async (who = members.Consulta) => {
        const response = await read(who);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        return (await response.json()).alerts;
      };

      assert.equal((await read(undefined)).status, 403);
      // To a non-member the organization does not exist.
      assert.equal((await read(stranger)).status, 404);
      const all = [
        standing.expired,
        standing.loan,
        standing.failure,
        standing.plan,
        standing.expiring,
      ];
      for (const who of Object.values(members))
        assert.deepEqual(await listed(who), all);
      const elsewhere = await read(stranger, theirs.id);
      assert.deepEqual(
        (await elsewhere.json()).alerts.map(({ assetCode }) => assetCode),
        ["Z-1"],
      );

      // Each alert goes away with its cause.
      const returned = await ours.movement("DEVOLUCION", lent.id, {
        fromPlaceId: ours.place.id,
        toPlaceId: ours.place.id,
      });
      await db.assignment.update({
        where: { id: loan.id },
        data: { closedById: returned.id },
      });
      assert.deepEqual(await listed(), [
        standing.expired,
        standing.failure,
        standing.plan,
        standing.expiring,
      ]);
      await db.workOrder.create({
        data: {
          ...ours.owned,
          assetId: planned.id,
          planId: plan.id,
          kind: "PREVENTIVA",
          ...done(),
        },
      });
      await db.asset.update({
        where: { id: expired.id },
        data: { expiryDate: date(45) },
      });
      assert.deepEqual(await listed(), [standing.failure, standing.expiring]);
      await db.workOrder.update({
        where: { id: failure.order.id },
        data: done(),
      });
      assert.deepEqual(await listed(), [standing.expiring]);
    });
    console.log("PASS alerts inbox");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
