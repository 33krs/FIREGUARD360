const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const api = (name) => require(`../apps/api/node_modules/${name}`);

/** The real role table, so this cannot drift from what the routes ask. */
const access = () =>
  load("modules/identidad/http/access.ts", {
    "@nestjs/common": api("@nestjs/common"),
    "@nestjs/core": api("@nestjs/core"),
    "../../../common/organization-scope": {},
    "./session-cookie": {},
    "./bearer-token": {},
    "../dominio/session-token": {},
    "../aplicacion/session-service": {},
  });

function manager() {
  const { roleGrants, ROLE_PERMISSIONS } = access();
  return {
    ROLE_PERMISSIONS,
    ...load("modules/organizaciones/aplicacion/inventory-manager.ts", {
      "../../identidad": { roleGrants },
    }),
  };
}

test("a role grants what the table lists, and an unknown one nothing", () => {
  const { roleGrants, ROLE_PERMISSIONS } = access();
  for (const [role, granted] of Object.entries(ROLE_PERMISSIONS))
    for (const permission of ["read", "inventory:manage", "users:manage"])
      assert.equal(
        roleGrants(role, permission),
        granted.includes(permission),
        `${role} ${permission}`,
      );
  for (const role of ["Otro", "toString", ""])
    assert.equal(roleGrants(role, "read"), false, role);
});

test("only a member whose role still manages inventory goes on", async () => {
  const { assertStillManagesInventory, NotAnInventoryManager, ...rest } =
    manager();
  const queries = [];
  let membership;
  const tx = {
    user: {
      findUnique: async (query) => {
        queries.push(plain(query));
        return membership;
      },
    },
  };
  const allowed = [];
  for (const role of Object.keys(rest.ROLE_PERMISSIONS)) {
    membership = { role };
    try {
      await assertStillManagesInventory(tx, "org-1", "account-1");
      allowed.push(role);
    } catch (error) {
      assert.ok(error instanceof NotAnInventoryManager, role);
    }
  }
  assert.deepEqual(allowed.sort(), ["Administrador", "EncargadoMaterial"]);
  membership = null;
  await assert.rejects(
    assertStillManagesInventory(tx, "org-1", "account-1"),
    (error) => error instanceof NotAnInventoryManager,
  );
  assert.deepEqual(queries[0], {
    where: {
      organizationId_accountId: {
        organizationId: "org-1",
        accountId: "account-1",
      },
    },
    select: { role: true },
  });
});

function recorder() {
  const { roleGrants, ROLE_PERMISSIONS } = access();
  return {
    ROLE_PERMISSIONS,
    ...load("modules/organizaciones/aplicacion/movement-recorder.ts", {
      "../../identidad": { roleGrants },
    }),
  };
}

test("only a member whose role still records movements goes on", async () => {
  const { assertStillRecordsMovements, NotAMovementRecorder, ...rest } =
    recorder();
  const queries = [];
  let membership;
  const tx = {
    user: {
      findUnique: async (query) => {
        queries.push(plain(query));
        return membership;
      },
    },
  };
  const allowed = [];
  for (const role of Object.keys(rest.ROLE_PERMISSIONS)) {
    membership = { role };
    try {
      await assertStillRecordsMovements(tx, "org-1", "account-1");
      allowed.push(role);
    } catch (error) {
      assert.ok(error instanceof NotAMovementRecorder, role);
    }
  }
  // Its own permission, not the one to manage the inventory: an operator records.
  assert.deepEqual(allowed.sort(), [
    "Administrador",
    "EncargadoMaterial",
    "Operador",
  ]);
  membership = null;
  await assert.rejects(
    assertStillRecordsMovements(tx, "org-1", "account-1"),
    (error) => error instanceof NotAMovementRecorder,
  );
  assert.deepEqual(queries[0], {
    where: {
      organizationId_accountId: {
        organizationId: "org-1",
        accountId: "account-1",
      },
    },
    select: { role: true },
  });
});
