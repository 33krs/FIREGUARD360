if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Checklists and inspections over HTTP, against the database: who may set a
// checklist and who may inspect, what an inspection keeps and signs, what a
// failed critical item does to the asset and its orders (I-08, E-03), what
// another organization cannot see, and the writes that arrive together.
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
  whileLocked,
  withApp,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const INVALID = "Invalid request";
const ITEMS = [
  { text: "Presión del cilindro", critical: true },
  { text: "Estado del arnés", critical: false },
  { text: "Válvula de seguridad", critical: true },
];

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      return {
        id,
        era: await added("category", {
          group: "EppEra",
          name: "era",
          nameKey: "era",
        }),
        bare: await added("category", {
          group: "MaterialMenor",
          name: "manguera",
          nameKey: "manguera",
        }),
        bay: await added("place", { name: "bodega", nameKey: "bodega" }),
      };
    };
    const ours = await newOrganization("inspection");
    const theirs = await newOrganization("inspection-other");
    const organization = ours.id;
    const admin = await newMember(db, organization, "Administrador");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const operator = await newMember(db, organization, "Operador");
    const reader = await newMember(db, organization, "Consulta");
    const stranger = await newMember(db, theirs.id, "Administrador");
    // The operator is a person of the organization, whose name signs.
    const operatorUser = await db.user.findFirstOrThrow({
      where: { accountId: operator.id },
    });
    await db.person.create({
      data: {
        organizationId: organization,
        name: "Ana Rojas",
        nameKey: "ana rojas",
        rut: "12345678-5",
        userId: operatorUser.id,
      },
    });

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
      const make = async (fields = {}, own = ours, where = send) =>
        (
          await answers(
            await where("POST", "assets", own === ours ? keeper : stranger, {
              code: `I-${(counter += 1)}`,
              name: `Activo ${counter}`,
              categoryId: own.era,
              placeId: own.bay,
              state: "OPERATIVO",
              ...fields,
            }),
            201,
          )
        ).asset;
      const stateOf = async (id) =>
        (await db.asset.findUniqueOrThrow({ where: { id } })).state;
      const setChecklist = (categoryId, items, who = keeper, where = send) =>
        where("PUT", `maintenance/checklists/${categoryId}`, who, { items });
      const inspect = (fields, who = operator, where = send) =>
        where("POST", "maintenance/inspections", who, fields);
      const found = (assetId, answersList, extra = {}) => ({
        operationId: randomUUID(),
        assetId,
        version: 1,
        results: answersList.map((answer) =>
          answer === "NO_CUMPLE"
            ? { answer, note: "No se puede usar" }
            : { answer },
        ),
        ...extra,
      });
      const PASS = ["CUMPLE", "CUMPLE", "CUMPLE"];
      const FAIL = ["NO_CUMPLE", "CUMPLE", "CUMPLE"];
      const nothing = (table) => db[table].count();

      // --- Who may do what, and what a request must be.
      assert.deepEqual(
        await answers(
          await send("GET", `maintenance/checklists/${ours.era}`, reader),
          200,
        ),
        { checklist: null },
      );
      for (const who of [operator, reader])
        await answers(await setChecklist(ours.era, ITEMS, who), 403);
      for (const who of [admin, keeper]) {
        const set = await answers(
          await setChecklist(ours.era, ITEMS, who),
          200,
        );
        assert.equal(set.checklist.categoryId, ours.era);
      }
      // Each replacement adds one to the version; the items are as sent.
      const current = (
        await answers(
          await send("GET", `maintenance/checklists/${ours.era}`, reader),
          200,
        )
      ).checklist;
      assert.equal(current.version, 2);
      assert.deepEqual(current.items, ITEMS);
      await answers(await setChecklist(ours.era, ITEMS), 200);
      const checklistRow = await db.checklist.findFirstOrThrow({
        where: { categoryId: ours.era },
      });
      assert.equal(checklistRow.version, 3);
      assert.equal(
        await db.checklist.count({ where: { organizationId: organization } }),
        1,
      );
      assert.deepEqual(
        (await auditOf(db, checklistRow.id)).map(
          ({ action, entityType, actorAccountId, after }) => [
            action,
            entityType,
            actorAccountId,
            after,
          ],
        ),
        [admin, keeper, keeper].map((who, index) => [
          "checklist.replaced",
          "Checklist",
          who.id,
          {
            categoryId: ours.era,
            version: index + 1,
            items: 3,
            criticalItems: 2,
          },
        ]),
      );
      // What a checklist cannot be, a category that is not ours and who is not
      // a member: nothing changes.
      for (const items of [
        [],
        "x",
        [{ text: "" }],
        [{ text: "x", critical: "yes" }],
        Array.from({ length: 51 }, (_, index) => ({ text: `i${index}` })),
      ])
        await answers(await setChecklist(ours.era, items), 400, INVALID);
      await answers(await setChecklist(theirs.era, ITEMS), 404);
      await answers(await setChecklist(randomUUID(), ITEMS), 404);
      await answers(await setChecklist("nope", ITEMS), 404);
      await answers(await setChecklist(ours.era, ITEMS, stranger), 404);
      await answers(
        await send("GET", `maintenance/checklists/${ours.era}`, stranger),
        404,
      );
      assert.equal(
        (
          await db.checklist.findFirstOrThrow({
            where: { categoryId: ours.era },
          })
        ).version,
        3,
      );
      for (const origin of ["", "https://evil.test"])
        await answers(
          await send(
            "PUT",
            `maintenance/checklists/${ours.era}`,
            keeper,
            { items: ITEMS },
            { origin },
          ),
          403,
        );
      await answers(
        await send(
          "PUT",
          `maintenance/checklists/${ours.era}`,
          keeper,
          undefined,
          {
            raw: "x",
            type: "text/plain",
          },
        ),
        415,
      );
      // The checklist of the organization's category is not another's.
      await answers(
        await setChecklist(theirs.era, ITEMS, stranger, sendTheirs),
        200,
      );
      assert.equal(
        await db.checklist.count({
          where: { organizationId: { in: [organization, theirs.id] } },
        }),
        2,
      );

      // --- An inspection that meets what is critical.
      const asset = await make();
      const before = await nothing("inspection");
      const approved = (
        await answers(
          await inspect(
            found(asset.id, ["CUMPLE", "NO_CUMPLE", "NO_APLICA"], {
              version: 3,
              results: [
                { answer: "CUMPLE" },
                { answer: "NO_CUMPLE", note: "Cinta gastada" },
                { answer: "NO_APLICA", note: "No lleva" },
              ],
            }),
          ),
          201,
        )
      ).inspection;
      assert.equal(approved.outcome, "APROBADA");
      assert.equal(approved.correctiveOrderId, null);
      assert.deepEqual(approved.results, [
        { text: ITEMS[0].text, critical: true, answer: "CUMPLE", note: null },
        {
          text: ITEMS[1].text,
          critical: false,
          answer: "NO_CUMPLE",
          note: "Cinta gastada",
        },
        {
          text: ITEMS[2].text,
          critical: true,
          answer: "NO_APLICA",
          note: "No lleva",
        },
      ]);
      // Signed by the account of the session: its role, its name and the
      // server's time.
      assert.equal(approved.signature.role, "Operador");
      assert.equal(approved.signature.name, "Ana Rojas");
      assert.ok(
        Math.abs(Date.now() - Date.parse(approved.signature.signedAt)) < 60_000,
      );
      const row = await db.inspection.findUniqueOrThrow({
        where: { id: approved.id },
      });
      assert.equal(row.inspectorAccountId, operator.id);
      assert.equal(row.inspectorRole, "Operador");
      assert.equal(await stateOf(asset.id), "OPERATIVO");
      assert.equal(
        await db.workOrder.count({ where: { assetId: asset.id } }),
        0,
      );
      assert.deepEqual(await auditOf(db, approved.id), [
        {
          organizationId: organization,
          actorAccountId: operator.id,
          action: "inspection.recorded",
          entityType: "Inspection",
          before: null,
          after: {
            assetId: asset.id,
            outcome: "APROBADA",
            correctiveOrderId: null,
          },
        },
      ]);
      assert.equal(await nothing("inspection"), before + 1);

      // An asset with an inspection stays in the history, even one that opened
      // no order: it is retired, not deleted (S7.6).
      const kept = await answers(
        await send("DELETE", `assets/${asset.id}`, keeper),
        409,
      );
      assert.equal(
        kept.message,
        "An asset with inspections cannot be deleted: it stays in the history",
      );
      assert.equal(
        (await db.asset.findUniqueOrThrow({ where: { id: asset.id } }))
          .deletedAt,
        null,
      );

      // --- A failed critical item (I-08, E-03).
      const failed = (
        await answers(
          await inspect(found(asset.id, FAIL, { version: 3 }), keeper),
          201,
        )
      ).inspection;
      assert.equal(failed.outcome, "REPROBADA");
      assert.equal(failed.signature.role, "EncargadoMaterial");
      assert.equal(failed.signature.name, null);
      assert.equal(await stateOf(asset.id), "EN_MANTENCION");
      const order = (
        await answers(
          await send(
            "GET",
            `maintenance/orders/${failed.correctiveOrderId}`,
            reader,
          ),
          200,
        )
      ).order;
      assert.equal(order.kind, "corrective");
      assert.equal(order.status, "open");
      assert.equal(order.assetId, asset.id);
      assert.equal(
        order.reason,
        `Inspección reprobada. Ítems críticos que no cumplen: ${ITEMS[0].text}`,
      );
      assert.deepEqual(await auditOf(db, failed.id), [
        {
          organizationId: organization,
          actorAccountId: keeper.id,
          action: "inspection.recorded",
          entityType: "Inspection",
          before: null,
          after: {
            assetId: asset.id,
            outcome: "REPROBADA",
            correctiveOrderId: order.id,
          },
        },
      ]);
      assert.deepEqual(await auditOf(db, order.id), [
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
      // The note is free text: no audit record holds it.
      assert.equal(
        JSON.stringify(
          await db.auditEvent.findMany({
            where: { organizationId: organization },
          }),
        ).includes("No se puede usar"),
        false,
      );
      // Closing the order brings the asset back, as any other order does.
      await answers(
        await send(
          "POST",
          `maintenance/orders/${order.id}/complete`,
          keeper,
          {},
        ),
        200,
      );
      assert.equal(await stateOf(asset.id), "OPERATIVO");

      // --- What is refused leaves nothing behind.
      const snapshot = async () => [
        await nothing("inspection"),
        await nothing("workOrder"),
        await nothing("auditEvent"),
      ];
      const bare = await make({ categoryId: ours.bare });
      const retired = await make();
      await answers(
        await send("POST", `assets/${retired.id}/decommission`, keeper, {
          decommissionedOn: new Date().toISOString().slice(0, 10),
          decommissionReason: "Dañada",
        }),
        200,
      );
      const foreign = await make({}, theirs, sendTheirs);
      const untouched = await snapshot();
      const refusals = [
        // No checklist for its category.
        [found(bare.id, PASS), 409, "no_checklist"],
        // Another version than the one there is, older or newer.
        [found(asset.id, PASS, { version: 2 }), 409, "checklist_changed"],
        [found(asset.id, PASS, { version: 4 }), 409, "checklist_changed"],
        [found(retired.id, PASS, { version: 3 }), 409, "asset_decommissioned"],
      ];
      for (const [body, status, reason] of refusals) {
        const refused = await answers(await inspect(body), status);
        assert.equal(refused.reason, reason);
      }
      for (const [body, status] of [
        [found(randomUUID(), PASS, { version: 3 }), 404],
        [found("nope", PASS, { version: 3 }), 400],
        // One answer too few or too many.
        [found(asset.id, ["CUMPLE", "CUMPLE"], { version: 3 }), 400],
        [found(asset.id, [...PASS, "CUMPLE"], { version: 3 }), 400],
        // A failure without a note, an answer that is not one, no operation.
        [
          found(asset.id, PASS, {
            version: 3,
            results: [
              { answer: "NO_CUMPLE" },
              { answer: "CUMPLE" },
              { answer: "CUMPLE" },
            ],
          }),
          400,
        ],
        [
          found(asset.id, PASS, {
            version: 3,
            results: [
              { answer: "MAYBE" },
              { answer: "CUMPLE" },
              { answer: "CUMPLE" },
            ],
          }),
          400,
        ],
        [found(asset.id, PASS, { version: 3, operationId: "nope" }), 400],
        [found(asset.id, PASS, { version: 0 }), 400],
        [{}, 400],
      ]) {
        const response = await inspect(body);
        assert.equal(response.status, status, JSON.stringify(body));
      }
      // An asset of another organization is not found, and who is not a member
      // finds nothing; who only reads cannot inspect.
      await answers(
        await inspect(found(foreign.id, PASS, { version: 3 })),
        404,
      );
      await answers(
        await inspect(found(asset.id, PASS, { version: 3 }), stranger),
        404,
      );
      await answers(
        await inspect(found(asset.id, PASS, { version: 3 }), reader),
        403,
      );
      for (const origin of ["", "https://evil.test"])
        await answers(
          await send(
            "POST",
            "maintenance/inspections",
            operator,
            found(asset.id, PASS, { version: 3 }),
            { origin },
          ),
          403,
        );
      await answers(
        await send("POST", "maintenance/inspections", operator, undefined, {
          raw: "x",
          type: "text/plain",
        }),
        415,
      );
      assert.deepEqual(await snapshot(), untouched);

      // --- A retry is the same inspection; the identifier is not another's.
      const one = found(asset.id, FAIL, { version: 3 });
      const first = (await answers(await inspect(one), 201)).inspection;
      const again = (await answers(await inspect(one), 201)).inspection;
      assert.deepEqual(again, first);
      assert.equal(
        await db.inspection.count({ where: { operationId: one.operationId } }),
        1,
      );
      assert.equal(
        await db.workOrder.count({
          where: { assetId: asset.id, status: "ABIERTA" },
        }),
        1,
      );
      // A checklist replaced since does not change what was made.
      await answers(
        await setChecklist(ours.era, [{ text: "Otro", critical: true }]),
        200,
      );
      assert.deepEqual(
        (await answers(await inspect(one), 201)).inspection,
        first,
      );
      const stored = await db.inspection.findUniqueOrThrow({
        where: { id: first.id },
      });
      assert.deepEqual(
        stored.results.map(({ text }) => text),
        ITEMS.map(({ text }) => text),
      );
      const takenBy = await answers(
        await inspect({ ...one, assetId: (await make()).id }),
        409,
      );
      assert.equal(takenBy.reason, "operation_reused");
      await answers(await inspect(one, keeper), 409);
      await answers(await setChecklist(ours.era, ITEMS), 200);
      const version = (
        await db.checklist.findFirstOrThrow({ where: { categoryId: ours.era } })
      ).version;
      assert.equal(version, 5);

      // --- Reading: filtered by asset, newest first, in pages.
      const own = await make();
      for (let index = 0; index < 52; index += 1)
        await db.inspection.create({
          data: {
            organizationId: organization,
            operationId: randomUUID(),
            assetId: own.id,
            inspectorAccountId: operator.id,
            inspectorRole: "Operador",
            outcome: "APROBADA",
            results: [
              { text: "x", critical: false, answer: "CUMPLE", note: null },
            ],
            inspectedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index % 4)),
          },
        });
      const page = async (query = {}) => {
        const response = await send(
          "GET",
          `maintenance/inspections?${new URLSearchParams(query)}`,
          reader,
        );
        assert.equal(response.headers.get("cache-control"), "no-store");
        return answers(response, 200);
      };
      const firstPage = await page({ assetId: own.id });
      assert.equal(firstPage.inspections.length, 50);
      assert.ok(firstPage.nextCursor);
      const secondPage = await page({
        assetId: own.id,
        cursor: firstPage.nextCursor,
      });
      assert.equal(secondPage.inspections.length, 2);
      assert.equal(secondPage.nextCursor, null);
      const ids = [...firstPage.inspections, ...secondPage.inspections].map(
        ({ id }) => id,
      );
      assert.equal(new Set(ids).size, 52);
      const times = firstPage.inspections.map(
        ({ signature }) => signature.signedAt,
      );
      assert.deepEqual([...times].sort().reverse(), times);
      for (const query of [{ assetId: "nope" }, { cursor: "nope" }])
        await answers(
          await send(
            "GET",
            `maintenance/inspections?${new URLSearchParams(query)}`,
            reader,
          ),
          400,
          INVALID,
        );
      assert.deepEqual((await page({ assetId: randomUUID() })).inspections, []);
      // The other organization sees none of ours, nor reads one by identifier.
      assert.deepEqual(
        (
          await answers(
            await sendTheirs("GET", "maintenance/inspections", stranger),
            200,
          )
        ).inspections,
        [],
      );
      await answers(
        await sendTheirs(
          "GET",
          `maintenance/inspections/${first.id}`,
          stranger,
        ),
        404,
      );
      await answers(
        await send("GET", `maintenance/inspections/${first.id}`, stranger),
        404,
      );
      assert.deepEqual(
        (
          await answers(
            await send("GET", `maintenance/inspections/${first.id}`, reader),
            200,
          )
        ).inspection,
        first,
      );
      await answers(
        await send("GET", "maintenance/inspections/nope", reader),
        404,
      );
      await answers(
        await send("GET", `maintenance/inspections/${randomUUID()}`, reader),
        404,
      );

      // --- An inspection cannot be changed afterwards, not even by the API's
      // own database user.
      await assert.rejects(
        db.inspection.update({
          where: { id: first.id },
          data: { outcome: "APROBADA" },
        }),
        /append-only/,
      );
      await assert.rejects(
        db.inspection.delete({ where: { id: first.id } }),
        /append-only/,
      );

      // --- Writes that arrive together.
      const busy = await make();
      assert.deepEqual(
        await overlap(
          db,
          ...Array.from(
            { length: 4 },
            () => () => inspect(found(busy.id, FAIL, { version: 5 }), keeper),
          ),
        ),
        [201, 201, 201, 201],
      );
      assert.equal(
        await db.workOrder.count({
          where: { assetId: busy.id, status: "ABIERTA" },
        }),
        4,
      );
      assert.equal(await stateOf(busy.id), "EN_MANTENCION");
      // The same operation sent twice at once is one inspection.
      const twice = found(busy.id, FAIL, { version: 5 });
      assert.deepEqual(
        await overlap(
          db,
          () => inspect(twice, keeper),
          () => inspect(twice, keeper),
        ),
        [201, 201],
      );
      assert.equal(
        await db.inspection.count({
          where: { operationId: twice.operationId },
        }),
        1,
      );
      assert.equal(
        await db.workOrder.count({
          where: { assetId: busy.id, status: "ABIERTA" },
        }),
        5,
      );
      // Who is demoted while the request waits for the organization cannot sign.
      const waiting = await make();
      const demoted = await newMember(db, organization, "Operador");
      const blocked = await whileLocked(
        db,
        organization,
        (tx) =>
          tx.user.updateMany({
            where: { accountId: demoted.id },
            data: { role: "Consulta" },
          }),
        () => inspect(found(waiting.id, FAIL, { version: 5 }), demoted),
      );
      assert.equal(blocked.status, 403);
      assert.equal(
        await db.inspection.count({ where: { assetId: waiting.id } }),
        0,
      );
      assert.equal(
        await db.workOrder.count({ where: { assetId: waiting.id } }),
        0,
      );
      assert.equal(await stateOf(waiting.id), "OPERATIVO");
    });
    console.log("inspection: ok");
  } finally {
    await db.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
