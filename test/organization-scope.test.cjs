const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const OPERATIONS = [
  "aggregate",
  "count",
  "create",
  "createMany",
  "createManyAndReturn",
  "delete",
  "deleteMany",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "findUnique",
  "findUniqueOrThrow",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
];
const OWN = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
const OTHER = "0b8d3a52-7c41-4e0f-9a57-2f6d1c9e4b13";

test("an organization scope limits every query and rejects the rest", async (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-scope-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const compile = spawnSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "-p",
      path.join(root, "apps/api/tsconfig.json"),
      "--outDir",
      scratch,
    ],
    { encoding: "utf8" },
  );
  assert.ifError(compile.error);
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  const { inOrganization } = require(
    path.join(scratch, "common/organization-scope.js"),
  );

  // Stands in for Prisma: runs the query extension and records what it sends.
  const sent = [];
  let hook;
  const delegate = (model, operations = OPERATIONS) => ({
    $parent: {},
    fields: {},
    ...Object.fromEntries(
      operations.map((operation) => [
        operation,
        async (args = {}) =>
          hook({
            model,
            operation,
            args,
            query: async (scoped) => {
              sent.push(scoped);
              return scoped;
            },
          }),
      ]),
    ),
  });
  const transactions = [];
  const settings = [];
  const tx = {
    $executeRaw: async (strings, ...values) =>
      settings.push([strings.join("?"), values]),
    $queryRaw() {
      return this === tx;
    },
    account: delegate("Account"),
    alert: delegate("Alert"),
    alertEmail: delegate("AlertEmail"),
    alertRun: delegate("AlertRun"),
    asset: delegate("Asset"),
    assetPhoto: delegate("AssetPhoto"),
    assignment: delegate("Assignment"),
    auditEvent: delegate("AuditEvent"),
    category: delegate("Category"),
    checklist: delegate("Checklist"),
    discrepancy: delegate("Discrepancy"),
    inspection: delegate("Inspection"),
    invitation: delegate("Invitation"),
    invitationOutbox: delegate("InvitationOutbox"),
    maintenancePlan: delegate("MaintenancePlan"),
    movement: delegate("Movement"),
    person: delegate("Person"),
    place: delegate("Place"),
    user: delegate("User"),
    workOrder: delegate("WorkOrder"),
  };
  const db = {
    $extends(extension) {
      hook = extension.query.$allModels.$allOperations;
      return {
        $transaction: async (work, options) => {
          transactions.push(options);
          return work(tx);
        },
      };
    },
  };

  for (const invalid of [
    undefined,
    null,
    "",
    "abc",
    `${OWN}0`,
    [OWN],
    { not: OTHER },
  ]) {
    await assert.rejects(
      inOrganization(db, invalid, async () => {}),
      /organization/,
    );
  }
  assert.deepEqual(transactions, [], "an invalid identifier opens nothing");
  const options = { isolationLevel: "ReadCommitted" };
  const scope = await inOrganization(
    db,
    OWN.toUpperCase(),
    async (offered) => {
      // The transaction names the organization before any work.
      assert.equal(settings.length, 1);
      return offered;
    },
    options,
  );
  assert.deepEqual(transactions, [options]);
  assert.match(settings[0][0], /enter_organization\(\?::uuid\)/);
  assert.deepEqual(settings[0][1], [OWN]);
  assert.equal(Object.isFrozen(scope), true);
  const models = [
    "account",
    "alert",
    "alertEmail",
    "alertRun",
    "asset",
    "assetPhoto",
    "assignment",
    "auditEvent",
    "category",
    "checklist",
    "discrepancy",
    "inspection",
    "invitation",
    "invitationOutbox",
    "maintenancePlan",
    "movement",
    "person",
    "place",
    "user",
    "workOrder",
  ];
  assert.deepEqual(Object.keys(scope).sort(), ["$queryRaw", ...models]);
  // Some models offer only what is needed: those without an organization
  // column, and the inventory ones, whose rows are never removed.
  const inventory = ["create", "findFirst", "findMany", "update"];
  const narrow = {
    // The daily job only adds them.
    alert: ["createMany", "findMany"],
    // Queued by the job, then marked by the sender.
    alertEmail: ["createMany", "updateMany"],
    alertRun: ["createMany", "findFirst"],
    asset: inventory,
    // An assignment is added and closed; the log of movements only grows.
    assignment: inventory,
    movement: ["create", "findFirst", "findMany"],
    // A photo is removed for good, one at a time.
    assetPhoto: ["create", "delete", "findFirst", "findMany", "update"],
    category: inventory,
    checklist: inventory,
    // What was refused is added and marked as reviewed.
    discrepancy: inventory,
    // Like the log of movements, the inspections only grow.
    inspection: ["create", "findFirst", "findMany"],
    // Plans and orders are added and changed, never removed.
    maintenancePlan: inventory,
    workOrder: inventory,
    person: inventory,
    place: inventory,
    account: [
      "createManyAndReturn",
      "findMany",
      "findUnique",
      "findUniqueOrThrow",
    ],
    invitationOutbox: ["create", "update", "updateMany"],
  };
  for (const name of models) {
    assert.deepEqual(
      Object.keys(scope[name]).sort(),
      narrow[name] ?? OPERATIONS,
      name,
    );
  }
  assert.equal(scope.$queryRaw(), true, "raw queries stay in the transaction");
  const { asset, invitation, user } = scope;
  const mine = { organizationId: OWN };

  const { account, auditEvent, invitationOutbox } = scope;
  assert.deepEqual((await auditEvent.findMany()).where, mine);

  // S2: inventory rows are filtered here too, not only by the database.
  for (const model of [
    asset,
    scope.assignment,
    scope.category,
    scope.checklist,
    scope.maintenancePlan,
    scope.person,
    scope.place,
    scope.workOrder,
  ]) {
    assert.deepEqual((await model.findMany()).where, mine);
    assert.deepEqual((await model.findFirst()).where, mine);
    assert.deepEqual((await model.update({ where: { id: "a" } })).where, {
      id: "a",
      AND: [mine],
    });
    assert.deepEqual((await model.create({ data: {} })).data, mine);
  }
  const { movement } = scope;
  assert.deepEqual((await movement.findMany()).where, mine);
  assert.deepEqual((await movement.findFirst()).where, mine);
  assert.deepEqual((await movement.create({ data: {} })).data, mine);
  const operation = {
    organizationId_operationId: { organizationId: OTHER, operationId: "o" },
  };
  assert.deepEqual((await movement.findFirst({ where: operation })).where, {
    AND: [operation, mine],
  });
  await assert.rejects(
    movement.create({ data: { organizationId: OTHER } }),
    /organization/,
  );
  await assert.rejects(
    movement.findMany({ select: { asset: true } }),
    /select field asset/,
  );
  const { assetPhoto } = scope;
  assert.deepEqual((await assetPhoto.findMany()).where, mine);
  assert.deepEqual((await assetPhoto.findFirst()).where, mine);
  for (const operation of ["update", "delete"])
    assert.deepEqual(
      (await assetPhoto[operation]({ where: { id: "a" } })).where,
      { id: "a", AND: [mine] },
      operation,
    );
  assert.deepEqual((await assetPhoto.create({ data: {} })).data, mine);
  const slot = {
    organizationId_assetId_slot: { organizationId: OTHER, assetId: "a" },
  };
  assert.deepEqual((await assetPhoto.findFirst({ where: slot })).where, {
    AND: [slot, mine],
  });
  await assert.rejects(
    assetPhoto.create({ data: { organizationId: OTHER } }),
    /organization/,
  );
  await assert.rejects(
    assetPhoto.findMany({ select: { asset: true } }),
    /select field asset/,
  );
  // Without an organization column, arguments pass through unchanged.
  for (const [operation, args] of [
    [account.findMany, {}],
    [
      account.findUnique,
      { where: { emailCanonical: "a" }, select: { id: true } },
    ],
    [account.createManyAndReturn, { data: [{ emailCanonical: "a" }] }],
    [invitationOutbox.create, { data: { invitationId: "i" } }],
  ]) {
    assert.deepEqual(await operation(args), args);
  }

  // Filtering operations keep the caller's filter and add the organization.
  for (const operation of [
    "findMany",
    "findFirst",
    "findFirstOrThrow",
    "count",
    "aggregate",
    "groupBy",
    "deleteMany",
    "updateMany",
    "updateManyAndReturn",
  ]) {
    assert.deepEqual((await user[operation]()).where, mine, operation);
    const filter = { OR: [{ organizationId: OTHER }, { role: "X" }] };
    assert.deepEqual(
      (await user[operation]({ where: filter })).where,
      { AND: [filter, mine] },
      operation,
    );
  }
  // Unique operations keep the unique key where Prisma needs it.
  for (const operation of [
    "findUnique",
    "findUniqueOrThrow",
    "delete",
    "update",
  ]) {
    assert.deepEqual(
      (await user[operation]({ where: { id: "a" } })).where,
      { id: "a", AND: [mine] },
      operation,
    );
  }
  const compound = {
    organizationId_accountId: { organizationId: OTHER, accountId: "X" },
  };
  assert.deepEqual(
    (
      await user.findUnique({
        where: { ...compound, AND: { role: "n" } },
      })
    ).where,
    { ...compound, AND: [{ role: "n" }, mine] },
  );
  assert.deepEqual(
    (await user.findUnique({ where: { organizationId_accountId: {} } })).where,
    { organizationId_accountId: {}, AND: [mine] },
  );

  // Creations belong to the organization.
  assert.deepEqual((await user.create({ data: { role: "X" } })).data, {
    role: "X",
    ...mine,
  });
  for (const operation of ["createMany", "createManyAndReturn"]) {
    assert.deepEqual(
      (await user[operation]({ data: [{ role: "X" }, { ...mine }] })).data,
      [{ role: "X", ...mine }, mine],
    );
    assert.deepEqual((await user[operation]({ data: { role: "X" } })).data, {
      role: "X",
      ...mine,
    });
  }
  const upserted = await user.upsert({
    where: { id: "a" },
    create: { role: "X" },
    update: { role: "n" },
  });
  assert.deepEqual(upserted.where, { id: "a", AND: [mine] });
  assert.deepEqual(upserted.create, { role: "X", ...mine });
  assert.deepEqual(upserted.update, { role: "n" });

  // Prisma resolves a cursor apart from the filter, so it is limited too.
  for (const operation of ["findMany", "findFirst", "count", "aggregate"]) {
    assert.deepEqual(
      (await user[operation]({ cursor: { id: "a", organizationId: OTHER } }))
        .cursor,
      { id: "a", ...mine },
      operation,
    );
    assert.equal("cursor" in (await user[operation]()), false, operation);
  }

  // Allowed shapes pass through.
  await user.findMany({
    select: { id: true, role: true },
    omit: { accountId: false },
    orderBy: [{ role: "asc" }],
    cursor: { id: "a" },
    distinct: ["role"],
    take: 1,
    skip: 1,
  });
  await user.count({ select: { _all: true, role: true } });
  await user.aggregate({ _count: true, _min: { role: true } });
  await user.groupBy({
    by: ["role"],
    having: { role: { in: ["Consulta"] } },
    orderBy: { _count: { role: "asc" } },
    _count: { _all: true },
  });
  await invitation.update({
    where: { id: "a" },
    data: { ...mine, role: "Consulta" },
  });

  sent.length = 0;
  const rejected = [
    [user.create, { data: { role: "X", organizationId: OTHER } }],
    [user.createMany, { data: [{ role: "X" }, { organizationId: OTHER }] }],
    [user.create, { data: { role: "X", organization: { connect: {} } } }],
    [user.update, { where: { id: "a" }, data: { organizationId: OTHER } }],
    [user.updateMany, { data: { organizationId: { set: OTHER } } }],
    [
      user.upsert,
      { where: { id: "a" }, create: {}, update: { organizationId: OTHER } },
    ],
    [
      user.upsert,
      { where: { id: "a" }, create: { organizationId: OTHER }, update: {} },
    ],
    [asset.create, { data: { code: "X", organizationId: OTHER } }],
    [asset.update, { where: { id: "a" }, data: { organizationId: OTHER } }],
    [asset.findFirst, { include: { category: true } }],
    [asset.findMany, { select: { place: true } }],
    [asset.findMany, { where: { category: { is: {} } } }],
    [asset.create, { data: { place: { connect: {} } } }],
    [user.findMany, { include: { account: true } }],
    [user.findMany, { select: { account: true } }],
    [user.findUnique, { where: { id: "a" }, select: { account: {} } }],
    [user.findMany, { select: { _count: true } }],
    [user.findMany, { omit: { account: true } }],
    [user.findMany, { where: { account: { is: {} } } }],
    [user.findMany, { where: { AND: [{ organization: {} }] } }],
    [user.findMany, { where: { OR: [{ NOT: { account: {} } }] } }],
    [user.findMany, { orderBy: { account: { emailCanonical: "asc" } } }],
    [user.findMany, { cursor: { account: {} } }],
    [user.groupBy, { by: ["account"] }],
    [user.groupBy, { by: ["role"], having: { account: {} } }],
    [invitation.update, { where: { id: "a" }, data: { outbox: {} } }],
    [user.findMany, { relationLoadStrategy: "join" }],
    [user.findMany, { where: "id" }],
    [user.findMany, { distinct: ["account"] }],
    [user.findMany, { distinct: [1] }],
    [user.aggregate, { _min: { account: true } }],
    [user.count, { select: { _all: {} } }],
    [user.findUnique, { where: { organizationId_accountId: { account: 1 } } }],
    [auditEvent.create, { data: { organizationId: OTHER } }],
    [account.findMany, { include: { users: true } }],
    [account.findUnique, { where: { id: "a" }, select: { users: true } }],
    [account.findMany, { where: { users: { some: {} } } }],
    [account.createManyAndReturn, { data: { users: { create: {} } } }],
    [account.createManyAndReturn, { data: [{ id: "a" }, { sessions: {} }] }],
    [
      invitationOutbox.create,
      { data: { invitationId: "i" }, include: { invitation: true } },
    ],
    [invitationOutbox.create, { data: { invitation: { connect: {} } } }],
  ];
  for (const [operation, args] of rejected) {
    await assert.rejects(
      operation(args),
      /organization scope/,
      JSON.stringify(args),
    );
  }
  for (const [model, operation] of [
    ["Organization", "findMany"],
    ["Session", "findMany"],
    ["LoginAttempt", "findMany"],
    ["Account", "findRaw"],
  ]) {
    await assert.rejects(
      hook({ model, operation, args: {}, query() {} }),
      /organization scope/,
      `${model}.${operation}`,
    );
  }
  await assert.rejects(
    hook({
      model: "Account",
      operation: "upsert",
      args: { where: { id: "a" }, create: { sessions: {} }, update: {} },
      query() {},
    }),
    /organization scope/,
  );
  await assert.rejects(
    hook({ model: "Asset", operation: "findRaw", args: {}, query() {} }),
    /organization scope/,
  );
  assert.deepEqual(sent, [], "a rejected query never reaches the database");
});
