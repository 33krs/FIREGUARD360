if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Maintenance over HTTP, against the database: who may plan and order, the due
// list, what an order does to the state of its asset, what the state of an
// asset gained in the routes of inventory, what another organization cannot
// see, and the writes that arrive together for one asset.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { URLSearchParams } = require("node:url");
const {
  answers,
  auditOf,
  newMember,
  overlap,
  withApp,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const INVALID = "Invalid request";
const REASON = "Pierde presión en el sello";
const FIXED_REASON = "Activo registrado en mantención";
const day = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      return {
        id,
        minor: await added("category", {
          group: "MaterialMenor",
          name: "manguera",
          nameKey: "manguera",
        }),
        other: await added("category", {
          group: "EppEra",
          name: "casco",
          nameKey: "casco",
        }),
        bay: await added("place", { name: "bodega", nameKey: "bodega" }),
        ana: await added("person", {
          name: "Ana Rojas",
          nameKey: "ana rojas",
          rut: "12345678-5",
        }),
      };
    };
    const ours = await newOrganization("maintenance");
    const theirs = await newOrganization("maintenance-other");
    const organization = ours.id;
    const admin = await newMember(db, organization, "Administrador");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const operator = await newMember(db, organization, "Operador");
    const reader = await newMember(db, organization, "Consulta");
    const stranger = await newMember(db, theirs.id, "Administrador");

    await withApp(async (call) => {
      const on =
        (id) =>
        (method, route, who, body, options = {}) =>
          call(method, `/organizations/${id}/${route}`, {
            cookie: who?.cookie,
            body,
            ...options,
          });
      const send = on(organization);
      const sendTheirs = on(theirs.id);
      let counter = 0;
      const make = async (
        fields = {},
        who = keeper,
        where = send,
        own = ours,
      ) =>
        (
          await answers(
            await where("POST", "assets", who, {
              code: `M-${(counter += 1)}`,
              name: `Activo ${counter}`,
              categoryId: own.minor,
              placeId: own.bay,
              state: "OPERATIVO",
              ...fields,
            }),
            201,
          )
        ).asset;
      const stateOf = async (id) =>
        (await db.asset.findUniqueOrThrow({ where: { id } })).state;
      const plan = (fields, who = keeper, where = send) =>
        where("POST", "maintenance/plans", who, fields);
      const planned = async (fields, who, where) =>
        (await answers(await plan(fields, who, where), 201)).plan;
      const order = (fields, who = keeper, where = send) =>
        where("POST", "maintenance/orders", who, fields);
      const corrective = (assetId, extra = {}) => ({
        kind: "corrective",
        assetId,
        reason: REASON,
        ...extra,
      });
      const preventive = (assetId, planId, extra = {}) => ({
        kind: "preventive",
        assetId,
        planId,
        ...extra,
      });
      const ordered = async (fields, who, where) =>
        (await answers(await order(fields, who, where), 201)).order;
      const close = (orderId, how = "complete", body, who = keeper) =>
        send("POST", `maintenance/orders/${orderId}/${how}`, who, body);
      const closed = async (orderId, how, body) =>
        (await answers(await close(orderId, how, body), 200)).order;
      const dueFor = async (assetId, planId) =>
        (await answers(await send("GET", "maintenance/due", reader), 200)).due
          .filter((item) => item.assetId === assetId)
          .filter((item) => !planId || item.planId === planId);
      const openOrders = (assetId) =>
        db.workOrder.count({ where: { assetId, status: "ABIERTA" } });
      const baja = { decommissionedOn: day(-1), decommissionReason: "Dañada" };
      const retire = (assetId, who = keeper) =>
        send("POST", `assets/${assetId}/decommission`, who, baja);
      const nothing = async (table) => db[table].count();

      // --- Who may do what, and what a request must be.
      {
        const base = {
          name: "Plan",
          categoryId: ours.minor,
          intervalMonths: 1,
          firstDate: "2030-01-31",
        };
        const asset = await make();
        const before = [
          await nothing("maintenancePlan"),
          await nothing("workOrder"),
        ];
        for (const who of [operator, reader]) {
          await answers(await plan(base, who), 403);
          await answers(await order(corrective(asset.id), who), 403);
        }
        for (const who of [admin, keeper]) {
          const made = await planned(base, who);
          await answers(
            await close(randomUUID(), "cancel", undefined, who),
            404,
          );
          assert.equal(made.categoryId, ours.minor);
        }
        // Everyone who is a member reads.
        for (const who of [admin, keeper, operator, reader])
          for (const route of [
            "maintenance/plans",
            "maintenance/orders",
            "maintenance/due",
          ]) {
            const response = await send("GET", route, who);
            await answers(response, 200);
            assert.equal(response.headers.get("cache-control"), "no-store");
          }
        // Who is not a member of the organization finds nothing.
        for (const [method, route, body] of [
          ["GET", "maintenance/plans"],
          ["GET", "maintenance/orders"],
          ["GET", "maintenance/due"],
          ["POST", "maintenance/plans", base],
          ["POST", "maintenance/orders", corrective(asset.id)],
        ])
          await answers(await send(method, route, stranger, body), 404);
        // A write needs a trusted origin and a JSON object.
        for (const [route, body] of [
          ["maintenance/plans", base],
          ["maintenance/orders", corrective(asset.id)],
        ]) {
          for (const origin of ["", "https://evil.test"])
            await answers(
              await send("POST", route, keeper, body, { origin }),
              403,
            );
          await answers(
            await send("POST", route, keeper, undefined, {
              raw: "x",
              type: "text/plain",
            }),
            415,
          );
          // An array is not an object; the rest does not even parse.
          await answers(
            await send("POST", route, keeper, undefined, { raw: "[]" }),
            400,
            INVALID,
          );
          for (const raw of ["null", "5", "{"])
            assert.equal(
              (await send("POST", route, keeper, undefined, { raw })).status,
              400,
              raw,
            );
        }
        // Only the first two plans were made.
        assert.equal(await nothing("maintenancePlan"), before[0] + 2);
        assert.equal(await nothing("workOrder"), before[1]);
      }

      // --- Plans.
      const hose = await make();
      const kit = await make({ categoryId: ours.other });
      const oil = await planned({
        name: "Cambio de aceite",
        categoryId: ours.minor,
        intervalMonths: 1,
        firstDate: "2020-01-31",
      });
      {
        assert.deepEqual(Object.keys(oil), [
          "id",
          "name",
          "categoryId",
          "assetId",
          "intervalMonths",
          "intervalDays",
          "firstDate",
          "active",
          "createdAt",
        ]);
        assert.deepEqual(
          { ...oil, id: null, createdAt: null },
          {
            id: null,
            name: "Cambio de aceite",
            categoryId: ours.minor,
            assetId: null,
            intervalMonths: 1,
            intervalDays: null,
            firstDate: "2020-01-31",
            active: true,
            createdAt: null,
          },
        );
        // What it covers and when, never its name, which is free text.
        const events = await auditOf(db, oil.id);
        assert.deepEqual(events, [
          {
            organizationId: organization,
            actorAccountId: keeper.id,
            action: "maintenance_plan.created",
            entityType: "MaintenancePlan",
            before: null,
            after: {
              categoryId: ours.minor,
              assetId: null,
              intervalMonths: 1,
              intervalDays: null,
              firstDate: "2020-01-31",
              active: true,
            },
          },
        ]);
        assert.ok(!JSON.stringify(events).includes("aceite"));

        const base = {
          name: "Otro",
          categoryId: ours.minor,
          intervalMonths: 1,
          firstDate: "2030-01-31",
        };
        const before = await nothing("maintenancePlan");
        for (const bad of [
          {},
          { ...base, assetId: hose.id },
          { ...base, categoryId: undefined },
          { ...base, intervalDays: 10 },
          { ...base, intervalMonths: undefined },
          { ...base, intervalMonths: 0 },
          { ...base, intervalMonths: 1201 },
          { ...base, intervalMonths: undefined, intervalDays: 36501 },
          { ...base, intervalMonths: 1.5 },
          { ...base, name: " " },
          { ...base, name: 5 },
          { ...base, firstDate: "2030-02-30" },
          { ...base, firstDate: "30/01/2030" },
          { ...base, categoryId: "no" },
        ])
          await answers(await plan(bad), 400, INVALID);
        for (const missing of [theirs.minor, randomUUID()])
          await answers(await plan({ ...base, categoryId: missing }), 404);
        await answers(
          await plan({
            ...base,
            categoryId: undefined,
            assetId: (await make({}, stranger, sendTheirs, theirs)).id,
          }),
          404,
        );
        // An asset that was retired has no maintenance to plan.
        const gone = await make();
        await answers(await retire(gone.id), 200);
        const refused = await answers(
          await plan({ ...base, categoryId: undefined, assetId: gone.id }),
          409,
        );
        assert.deepEqual(refused, {
          message: "A decommissioned asset has no maintenance",
          reason: "asset_decommissioned",
        });
        assert.equal(await nothing("maintenancePlan"), before);

        // A plan of one asset, in days.
        const single = await planned({
          name: "Prueba hidrostática",
          assetId: kit.id,
          intervalDays: 1825,
          firstDate: "2030-06-01",
        });
        assert.equal(single.assetId, kit.id);
        assert.equal(single.intervalMonths, null);

        // Change: the fields sent, and recorded by name only.
        const changed = (
          await answers(
            await send("PATCH", `maintenance/plans/${oil.id}`, admin, {
              name: "Aceite de motobomba",
              intervalDays: 45,
              active: false,
            }),
            200,
          )
        ).plan;
        assert.deepEqual(
          [
            changed.name,
            changed.intervalMonths,
            changed.intervalDays,
            changed.active,
          ],
          ["Aceite de motobomba", null, 45, false],
        );
        const events2 = await auditOf(db, oil.id);
        assert.equal(events2.length, 2);
        assert.equal(events2[1].action, "maintenance_plan.updated");
        assert.deepEqual(events2[1].after.changed, [
          "name",
          "intervalMonths",
          "intervalDays",
          "active",
        ]);
        assert.ok(!JSON.stringify(events2).includes("motobomba"));
        // What it already has changes nothing, and leaves nothing.
        await answers(
          await send("PATCH", `maintenance/plans/${oil.id}`, admin, {
            active: false,
          }),
          200,
        );
        assert.equal((await auditOf(db, oil.id)).length, 2);
        // What it covers is not changed.
        for (const bad of [
          {},
          { categoryId: ours.other },
          { assetId: hose.id },
          { intervalMonths: 0 },
          { active: "no" },
          { firstDate: "2030-02-30" },
        ])
          await answers(
            await send("PATCH", `maintenance/plans/${oil.id}`, admin, bad),
            400,
            INVALID,
          );
        for (const id of [randomUUID(), "no"])
          await answers(
            await send("PATCH", `maintenance/plans/${id}`, admin, {
              active: true,
            }),
            404,
          );

        // An archived plan takes no orders; it is active again by asking.
        const refusal = await answers(
          await order(preventive(hose.id, oil.id)),
          409,
        );
        assert.equal(refusal.reason, "plan_archived");
        assert.equal(refusal.message, "An archived plan takes no orders");
        await answers(
          await send("PATCH", `maintenance/plans/${oil.id}`, admin, {
            intervalDays: undefined,
            intervalMonths: 1,
            active: true,
          }),
          200,
        );

        // Read: by name, archived ones too, and one by itself.
        const listed = (
          await answers(await send("GET", "maintenance/plans", reader), 200)
        ).plans;
        const names = listed.map(({ name }) => name);
        assert.deepEqual(
          names,
          [...names].sort((a, b) => a.localeCompare(b)),
        );
        assert.ok(listed.some(({ id }) => id === oil.id));
        assert.deepEqual(
          (
            await answers(
              await send("GET", `maintenance/plans/${oil.id}`, reader),
              200,
            )
          ).plan.id,
          oil.id,
        );
        for (const id of [randomUUID(), "no"])
          await answers(
            await send("GET", `maintenance/plans/${id}`, reader),
            404,
          );
      }

      // --- The due list, and what moves it.
      {
        // Never done: the first date of the plan, and late.
        assert.deepEqual(await dueFor(hose.id, oil.id), [
          {
            planId: oil.id,
            planName: "Aceite de motobomba",
            assetId: hose.id,
            assetCode: hose.code,
            assetName: hose.name,
            dueOn: "2020-01-31",
            lastDoneOn: null,
            overdue: true,
          },
        ]);
        // A category covers only its assets, and not the ones that were retired
        // or deleted.
        assert.deepEqual(await dueFor(kit.id, oil.id), []);
        const gone = await make();
        await answers(await retire(gone.id), 200);
        const deleted = await make();
        await answers(
          await send("DELETE", `assets/${deleted.id}`, keeper),
          200,
        );
        assert.deepEqual(await dueFor(gone.id), []);
        assert.deepEqual(await dueFor(deleted.id), []);
        // A new asset of the category is covered at once.
        const fresh = await make();
        assert.equal((await dueFor(fresh.id, oil.id)).length, 1);

        // Recorded as done on a day: the next one is that day plus the interval,
        // and 31/01 plus one month is 28/02, or 29/02 in a leap year.
        const done = await ordered(
          preventive(hose.id, oil.id, { doneOn: "2020-01-31" }),
        );
        assert.deepEqual(
          [done.status, done.doneOn, done.kind, done.planId, done.planName],
          ["done", "2020-01-31", "preventive", oil.id, "Aceite de motobomba"],
        );
        // It was never open: the asset is as it was.
        assert.equal(await stateOf(hose.id), "OPERATIVO");
        assert.deepEqual(
          (await dueFor(hose.id, oil.id)).map(({ dueOn, lastDoneOn }) => [
            dueOn,
            lastDoneOn,
          ]),
          [["2020-02-29", "2020-01-31"]],
        );
        const events = await auditOf(db, done.id);
        assert.deepEqual(
          events.map(({ action, actorAccountId, after }) => [
            action,
            actorAccountId,
            after,
          ]),
          [
            [
              "work_order.done",
              keeper.id,
              {
                assetId: hose.id,
                kind: "PREVENTIVA",
                planId: oil.id,
                assetState: "OPERATIVO",
                doneOn: "2020-01-31",
              },
            ],
          ],
        );

        // Open: the asset is in maintenance and the day does not move; a
        // cancelled order does not move it either.
        const open = await ordered(preventive(hose.id, oil.id));
        assert.equal(open.status, "open");
        assert.equal(await stateOf(hose.id), "EN_MANTENCION");
        assert.equal((await dueFor(hose.id, oil.id))[0].dueOn, "2020-02-29");
        const cancelled = await closed(open.id, "cancel");
        assert.deepEqual(
          [cancelled.status, cancelled.doneOn],
          ["cancelled", null],
        );
        assert.equal(await stateOf(hose.id), "OPERATIVO");
        assert.equal((await dueFor(hose.id, oil.id))[0].dueOn, "2020-02-29");

        // Carried out on a past day: the next one is from that day.
        const again = await ordered(preventive(hose.id, oil.id));
        const finished = await closed(again.id, "complete", {
          doneOn: "2020-06-30",
        });
        assert.deepEqual(
          [finished.status, finished.doneOn],
          ["done", "2020-06-30"],
        );
        assert.deepEqual(
          (await dueFor(hose.id, oil.id)).map(({ dueOn, lastDoneOn }) => [
            dueOn,
            lastDoneOn,
          ]),
          [["2020-07-30", "2020-06-30"]],
        );
        assert.equal(await stateOf(hose.id), "OPERATIVO");

        // With no day it is today, and a day to come is refused.
        const quick = await ordered(preventive(hose.id, oil.id));
        const today = await closed(quick.id, "complete", {});
        assert.ok(
          Math.abs(new Date(today.doneOn) - new Date(day())) <= 86_400_000,
        );
        const before = await nothing("workOrder");
        for (const doneOn of [day(3), "2099-01-01", "2020-02-30", 5, ""])
          await answers(
            await order(preventive(hose.id, oil.id, { doneOn })),
            400,
            INVALID,
          );
        const pending = await ordered(corrective(fresh.id));
        for (const doneOn of [day(3), "2020-02-30", 5])
          await answers(
            await close(pending.id, "complete", { doneOn }),
            400,
            INVALID,
          );
        assert.equal(await nothing("workOrder"), before + 1);
        assert.equal(
          (await db.workOrder.findUniqueOrThrow({ where: { id: pending.id } }))
            .status,
          "ABIERTA",
        );
        await closed(pending.id, "cancel");

        // A plan covers its own assets: an asset of another category is refused.
        const refusal = await answers(
          await order(preventive(kit.id, oil.id)),
          409,
        );
        assert.equal(refusal.reason, "asset_not_covered");
        assert.equal(refusal.message, "The plan does not cover the asset");
      }

      // --- Orders: what they are made of, what refuses them, how they are read.
      {
        const asset = await make();
        const first = await ordered(corrective(asset.id));
        assert.deepEqual(Object.keys(first), [
          "id",
          "kind",
          "status",
          "assetId",
          "assetCode",
          "assetName",
          "planId",
          "planName",
          "reason",
          "doneOn",
          "openedAt",
          "closedAt",
        ]);
        assert.deepEqual(
          { ...first, id: null, openedAt: null },
          {
            id: null,
            kind: "corrective",
            status: "open",
            assetId: asset.id,
            assetCode: asset.code,
            assetName: asset.name,
            planId: null,
            planName: null,
            reason: REASON,
            doneOn: null,
            openedAt: null,
            closedAt: null,
          },
        );
        const stored = await db.workOrder.findUniqueOrThrow({
          where: { id: first.id },
        });
        assert.equal(stored.openedByAccountId, keeper.id);
        assert.equal(stored.closedByAccountId, null);
        // The reason is not in the audit, which holds identifiers and state.
        const events = await auditOf(db, first.id);
        assert.deepEqual(events, [
          {
            organizationId: organization,
            actorAccountId: keeper.id,
            action: "work_order.opened",
            entityType: "WorkOrder",
            before: null,
            after: {
              assetId: asset.id,
              kind: "CORRECTIVA",
              planId: null,
              assetState: "EN_MANTENCION",
            },
          },
        ]);
        assert.ok(!JSON.stringify(events).includes("sello"));

        // Final: carried out or cancelled, and then it stays so.
        const second = await ordered(corrective(asset.id));
        assert.equal(await stateOf(asset.id), "EN_MANTENCION");
        const done = await closed(second.id, "complete", {
          doneOn: "2021-03-04",
        });
        assert.equal(done.closedAt === null, false);
        const afterClosing = await db.workOrder.findUniqueOrThrow({
          where: { id: second.id },
        });
        assert.equal(afterClosing.closedByAccountId, keeper.id);
        // One order still open: the asset stays in maintenance.
        assert.equal(await stateOf(asset.id), "EN_MANTENCION");
        for (const how of ["complete", "cancel"]) {
          const refused = await answers(await close(second.id, how, {}), 409);
          assert.deepEqual(
            [refused.reason, refused.message],
            ["order_closed", "The order is already closed"],
          );
        }
        await closed(first.id, "cancel");
        assert.equal(await stateOf(asset.id), "OPERATIVO");
        assert.deepEqual(
          (await auditOf(db, first.id)).map(({ action }) => action),
          ["work_order.opened", "work_order.cancelled"],
        );
        assert.equal(
          (await auditOf(db, second.id)).at(-1).after.doneOn,
          "2021-03-04",
        );

        // What cannot be an order.
        const before = await nothing("workOrder");
        for (const bad of [
          {},
          { kind: "other", assetId: asset.id, reason: REASON },
          corrective(asset.id, { reason: "" }),
          corrective(asset.id, { reason: "x".repeat(501) }),
          corrective(asset.id, { reason: 5 }),
          corrective("no"),
          { kind: "preventive", assetId: asset.id },
          { kind: "preventive", assetId: asset.id, planId: "no" },
        ])
          await answers(await order(bad), 400, INVALID);
        for (const missing of [
          corrective(randomUUID()),
          corrective((await make({}, stranger, sendTheirs, theirs)).id),
          preventive(asset.id, randomUUID()),
        ])
          await answers(await order(missing), 404);
        const deleted = await make();
        await answers(
          await send("DELETE", `assets/${deleted.id}`, keeper),
          200,
        );
        await answers(await order(corrective(deleted.id)), 404);
        const retired = await make();
        await answers(await retire(retired.id), 200);
        const refused = await answers(await order(corrective(retired.id)), 409);
        assert.deepEqual(
          [refused.reason, refused.message],
          ["asset_decommissioned", "A decommissioned asset has no maintenance"],
        );
        for (const id of [randomUUID(), "no"])
          for (const how of ["complete", "cancel"])
            await answers(await close(id, how, {}), 404);
        assert.equal(await nothing("workOrder"), before);

        // An asset that is held can go into maintenance, and nothing changes in
        // who holds it: the two are independent.
        const held = await make();
        await answers(
          await send("POST", `assets/${held.id}/movements`, keeper, {
            operationId: randomUUID(),
            kind: "assignment",
            personId: ours.ana,
          }),
          201,
        );
        const holding = () =>
          db.assignment.count({
            where: { assetId: held.id, closedById: null },
          });
        assert.equal(await holding(), 1);
        const forHeld = await ordered(corrective(held.id));
        assert.equal(await stateOf(held.id), "EN_MANTENCION");
        assert.equal(await holding(), 1);
        await closed(forHeld.id, "complete", {});
        assert.equal(await stateOf(held.id), "OPERATIVO");
        assert.equal(await holding(), 1);
      }

      // --- Reading the orders: filters, order and pages.
      {
        const asset = await make();
        const other = await make();
        const orders = [];
        for (let at = 0; at < 51; at += 1)
          orders.push({
            id: randomUUID(),
            organizationId: organization,
            assetId: asset.id,
            kind: "CORRECTIVA",
            reason: `Motivo ${at}`,
            openedAt: new Date(Date.UTC(2031, 0, 1, 0, 0, at)),
          });
        await db.workOrder.createMany({ data: orders });
        const page = (query) =>
          send(
            "GET",
            `maintenance/orders?${new URLSearchParams(query)}`,
            reader,
          );
        const first = await answers(await page({ assetId: asset.id }), 200);
        assert.equal(first.orders.length, 50);
        // The newest first.
        assert.deepEqual(
          first.orders.map(({ id }) => id),
          [...orders]
            .reverse()
            .slice(0, 50)
            .map(({ id }) => id),
        );
        assert.equal(typeof first.nextCursor, "string");
        const second = await answers(
          await page({ assetId: asset.id, cursor: first.nextCursor }),
          200,
        );
        assert.deepEqual(
          second.orders.map(({ id }) => id),
          [orders[0].id],
        );
        assert.equal(second.nextCursor, null);
        // Filters.
        const mine = await ordered(corrective(other.id));
        const byOther = await answers(await page({ assetId: other.id }), 200);
        assert.deepEqual(
          byOther.orders.map(({ id }) => id),
          [mine.id],
        );
        const open = await answers(
          await page({ status: "open", assetId: other.id }),
          200,
        );
        assert.equal(open.orders.length, 1);
        const done = await answers(
          await page({ status: "done", assetId: other.id }),
          200,
        );
        assert.deepEqual(done.orders, []);
        await closed(mine.id, "complete", {});
        assert.deepEqual(
          (
            await answers(
              await page({ status: "done", assetId: other.id }),
              200,
            )
          ).orders.map(({ id }) => id),
          [mine.id],
        );
        const byPlan = await answers(await page({ planId: oil.id }), 200);
        assert.ok(byPlan.orders.length > 0);
        assert.ok(byPlan.orders.every(({ planId }) => planId === oil.id));
        for (const bad of [
          { status: "nope" },
          { assetId: "no" },
          { planId: "no" },
          { cursor: "no" },
        ])
          await answers(await page(bad), 400, INVALID);
        // One order by itself.
        const single = await answers(
          await send("GET", `maintenance/orders/${mine.id}`, operator),
          200,
        );
        assert.equal(single.order.id, mine.id);
        for (const id of [randomUUID(), "no"])
          await answers(
            await send("GET", `maintenance/orders/${id}`, reader),
            404,
          );
        // Leave no order open for an asset that is not in maintenance.
        await db.workOrder.deleteMany({ where: { assetId: asset.id } });
      }

      // --- Another organization sees none of it, and names none of it.
      {
        const theirAsset = await make({}, stranger, sendTheirs, theirs);
        const theirPlan = await planned(
          {
            name: "Plan ajeno",
            categoryId: theirs.minor,
            intervalMonths: 3,
            firstDate: "2020-01-01",
          },
          stranger,
          sendTheirs,
        );
        const theirOrder = (
          await answers(
            await order(corrective(theirAsset.id), stranger, sendTheirs),
            201,
          )
        ).order;
        const read = async (where, route, who) =>
          answers(await where("GET", route, who), 200);
        const ourPlans = (await read(send, "maintenance/plans", reader)).plans;
        assert.ok(ourPlans.every(({ id }) => id !== theirPlan.id));
        const theirPlans = (
          await read(sendTheirs, "maintenance/plans", stranger)
        ).plans;
        assert.deepEqual(
          theirPlans.map(({ id }) => id),
          [theirPlan.id],
        );
        const theirOrders = (
          await read(sendTheirs, "maintenance/orders", stranger)
        ).orders;
        assert.deepEqual(
          theirOrders.map(({ id }) => id),
          [theirOrder.id],
        );
        const ourOrders = (await read(send, "maintenance/orders", reader))
          .orders;
        assert.ok(ourOrders.every(({ id }) => id !== theirOrder.id));
        const theirDue = (await read(sendTheirs, "maintenance/due", stranger))
          .due;
        assert.ok(theirDue.every(({ planId }) => planId === theirPlan.id));
        // By identifier, through the other's address: not found.
        await answers(
          await send("GET", `maintenance/plans/${theirPlan.id}`, reader),
          404,
        );
        await answers(
          await send("GET", `maintenance/orders/${theirOrder.id}`, reader),
          404,
        );
        await answers(
          await sendTheirs("GET", `maintenance/plans/${oil.id}`, stranger),
          404,
        );
        await answers(await close(theirOrder.id, "cancel"), 404);
        await answers(
          await send("PATCH", `maintenance/plans/${theirPlan.id}`, keeper, {
            active: false,
          }),
          404,
        );
        assert.equal(
          (
            await db.maintenancePlan.findUniqueOrThrow({
              where: { id: theirPlan.id },
            })
          ).active,
          true,
        );
        assert.equal(
          (
            await db.workOrder.findUniqueOrThrow({
              where: { id: theirOrder.id },
            })
          ).status,
          "ABIERTA",
        );
        // A plan of ours does not take their asset, nor an order theirs.
        await answers(await order(preventive(theirAsset.id, oil.id)), 404);
        await answers(await order(preventive(hose.id, theirPlan.id)), 404);
      }

      // --- The state of an asset follows its orders (S7.7, S7.6).
      {
        // Created in maintenance: it has the order that says why.
        const asset = await make({ state: "EN_MANTENCION" });
        assert.equal(asset.state, "EN_MANTENCION");
        const orders = await db.workOrder.findMany({
          where: { assetId: asset.id },
        });
        assert.equal(orders.length, 1);
        assert.deepEqual(
          [
            orders[0].kind,
            orders[0].reason,
            orders[0].status,
            orders[0].planId,
            orders[0].openedByAccountId,
          ],
          ["CORRECTIVA", FIXED_REASON, "ABIERTA", null, keeper.id],
        );
        assert.deepEqual(
          (await auditOf(db, orders[0].id)).map(({ action, after }) => [
            action,
            after,
          ]),
          [
            [
              "work_order.opened",
              {
                assetId: asset.id,
                kind: "CORRECTIVA",
                planId: null,
                assetState: "EN_MANTENCION",
              },
            ],
          ],
        );
        assert.deepEqual(
          (await auditOf(db, asset.id)).map(({ action }) => action),
          ["asset.created"],
        );
        // Created in operation: no order.
        const operative = await make();
        assert.equal(
          await db.workOrder.count({ where: { assetId: operative.id } }),
          0,
        );

        // The edit no longer changes the state: another one is refused and what
        // it has is accepted, as is the rest of the edit.
        const edit = (assetId, body) =>
          send("PATCH", `assets/${assetId}`, keeper, body);
        await answers(
          await edit(asset.id, { state: "OPERATIVO" }),
          400,
          INVALID,
        );
        await answers(
          await edit(asset.id, { name: "Otro", state: "OPERATIVO" }),
          400,
          INVALID,
        );
        await answers(
          await edit(operative.id, { state: "EN_MANTENCION" }),
          400,
          INVALID,
        );
        assert.equal(await stateOf(asset.id), "EN_MANTENCION");
        assert.equal(await stateOf(operative.id), "OPERATIVO");
        const same = await answers(
          await edit(asset.id, { name: "Otro nombre", state: "EN_MANTENCION" }),
          200,
        );
        assert.equal(same.asset.name, "Otro nombre");
        assert.equal(same.asset.state, "EN_MANTENCION");

        // It has orders, so it is not deleted, open or not; one with none is.
        const refusal = (
          await answers(await send("DELETE", `assets/${asset.id}`, keeper), 409)
        ).message;
        assert.equal(
          refusal,
          "An asset with work orders cannot be deleted: it stays in the history",
        );
        // It has one open, so it is not retired until it is closed.
        const retiring = await answers(await retire(asset.id), 409);
        assert.equal(
          retiring.message,
          "An asset with an open work order cannot be decommissioned until it is closed",
        );
        assert.equal(await stateOf(asset.id), "EN_MANTENCION");
        await closed(orders[0].id, "complete", {});
        assert.equal(await stateOf(asset.id), "OPERATIVO");
        // With its orders closed it is history: still not deleted, but retired.
        await answers(await send("DELETE", `assets/${asset.id}`, keeper), 409);
        const retired = (await answers(await retire(asset.id), 200)).asset;
        assert.equal(retired.state, "DE_BAJA");
        assert.equal(
          (await auditOf(db, asset.id)).at(-1).before.state,
          "OPERATIVO",
        );
        await answers(
          await send("DELETE", `assets/${operative.id}`, keeper),
          200,
        );
      }

      // --- Writes that arrive together for one asset (S7.7).
      {
        // Two orders opened at once: both are, and the asset is in maintenance.
        {
          const asset = await make();
          assert.deepEqual(
            await overlap(
              db,
              () => order(corrective(asset.id)),
              () => order(corrective(asset.id, { reason: "Otra" })),
            ),
            [201, 201],
          );
          assert.equal(await openOrders(asset.id), 2);
          assert.equal(await stateOf(asset.id), "EN_MANTENCION");

          // The two closed at once: the second one to be closed is the last, so
          // the asset is back in operation, however they are interleaved.
          const [one, two] = await db.workOrder.findMany({
            where: { assetId: asset.id },
          });
          assert.deepEqual(
            await overlap(
              db,
              () => close(one.id, "complete", {}),
              () => close(two.id, "cancel"),
            ),
            [200, 200],
          );
          assert.equal(await openOrders(asset.id), 0);
          assert.equal(await stateOf(asset.id), "OPERATIVO");
        }
        // The same order closed twice at once: one wins.
        for (const [first, second] of [
          ["complete", "complete"],
          ["complete", "cancel"],
          ["cancel", "complete"],
        ]) {
          const asset = await make();
          const open = await ordered(corrective(asset.id));
          assert.deepEqual(
            await overlap(
              db,
              () =>
                close(open.id, first, first === "complete" ? {} : undefined),
              () =>
                close(open.id, second, second === "complete" ? {} : undefined),
            ),
            [200, 409],
            `${first} then ${second}`,
          );
          assert.equal(await stateOf(asset.id), "OPERATIVO");
          assert.equal(
            (await auditOf(db, open.id)).length,
            2,
            "one opening and one closing",
          );
        }
        // An order and a baja at once: whichever is first, the other is refused.
        {
          const asset = await make();
          assert.deepEqual(
            await overlap(
              db,
              () => retire(asset.id),
              () => order(corrective(asset.id)),
            ),
            [200, 409],
            "baja first",
          );
          assert.equal(await stateOf(asset.id), "DE_BAJA");
          assert.equal(
            await db.workOrder.count({ where: { assetId: asset.id } }),
            0,
          );
        }
        {
          const asset = await make();
          assert.deepEqual(
            await overlap(
              db,
              () => order(corrective(asset.id)),
              () => retire(asset.id),
            ),
            [201, 409],
            "order first",
          );
          assert.equal(await stateOf(asset.id), "EN_MANTENCION");
        }
        // An order and a deletion at once.
        {
          const asset = await make();
          assert.deepEqual(
            await overlap(
              db,
              () => send("DELETE", `assets/${asset.id}`, keeper),
              () => order(corrective(asset.id)),
            ),
            [200, 404],
            "deletion first",
          );
          assert.equal(
            await db.workOrder.count({ where: { assetId: asset.id } }),
            0,
          );
        }
        {
          const asset = await make();
          assert.deepEqual(
            await overlap(
              db,
              () => order(corrective(asset.id)),
              () => send("DELETE", `assets/${asset.id}`, keeper),
            ),
            [201, 409],
            "order first",
          );
          assert.equal(
            (await db.asset.findUniqueOrThrow({ where: { id: asset.id } }))
              .deletedAt,
            null,
          );
        }
        // An order opened while its asset is edited keeps the state it set.
        {
          const asset = await make();
          assert.deepEqual(
            await overlap(
              db,
              () => order(corrective(asset.id)),
              () =>
                send("PATCH", `assets/${asset.id}`, keeper, {
                  name: "Renombrado",
                  state: "OPERATIVO",
                }),
            ),
            [201, 400],
          );
          assert.equal(await stateOf(asset.id), "EN_MANTENCION");
        }
      }

      // No order was left open for an asset that is not in maintenance, and
      // every asset in maintenance has one: the state follows the orders.
      assert.equal(
        await db.asset.count({
          where: {
            state: "EN_MANTENCION",
            deletedAt: null,
            organizationId: { in: [organization, theirs.id] },
            workOrders: { none: { status: "ABIERTA" } },
          },
        }),
        0,
      );
    });
    console.log("ok");
  } finally {
    await db.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
