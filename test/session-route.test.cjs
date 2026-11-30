const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

const WAIT_LIMITS = { maxWait: 1, timeout: 2 };

/**
 * One account, and its memberships by organization id. A role of null is a
 * membership that ended after the organizations were listed.
 */
function service(memberships) {
  const log = [];
  /** The statement of a tagged template, with `?` for each value. */
  const statement = (strings) => strings.join("?").replace(/\s+/g, " ").trim();
  const db = {
    account: {
      findUniqueOrThrow: async ({ where }) => {
        log.push(["account", where.id]);
        return { emailCanonical: "ana@example.test" };
      },
    },
    $queryRaw: async (strings, ...values) => {
      log.push([statement(strings), ...values]);
      return Object.keys(memberships).map((id) => ({ id }));
    },
  };
  const inOrganization = async (_db, id, work, options) => {
    log.push(["enter", id, options]);
    const { name, role } = memberships[id];
    return work({
      user: {
        findUnique: async ({ where }) => {
          assert.deepEqual(plain(where), {
            organizationId_accountId: {
              organizationId: id,
              accountId: "account-1",
            },
          });
          return role === null ? null : { role };
        },
      },
      $queryRaw: async (strings, ...values) => {
        assert.deepEqual(values, [id]);
        return [{ name }];
      },
    });
  };
  const loaded = load("modules/organizaciones/aplicacion/session.ts", {
    "../../../common/organization-scope": { inOrganization, WAIT_LIMITS },
  });
  return { db, log, ...loaded };
}

test("the session names the account and its organizations", async () => {
  const { db, readSession, log } = service({
    "id-4": { name: "Ñuñoa", role: "Consulta" },
    "id-3": { name: "osorno", role: "Operador" },
    "id-2": { name: "Álamo", role: "EncargadoMaterial" },
    "id-1": { name: "Ñuñoa", role: "Administrador" },
    "id-5": { name: "Nacimiento", role: "Consulta" },
  });
  assert.deepEqual(plain(await readSession(db, "account-1")), {
    account: { id: "account-1", email: "ana@example.test" },
    // By name, as Spanish orders it, and then by identifier.
    organizations: [
      { id: "id-2", name: "Álamo", role: "EncargadoMaterial" },
      { id: "id-5", name: "Nacimiento", role: "Consulta" },
      { id: "id-1", name: "Ñuñoa", role: "Administrador" },
      { id: "id-4", name: "Ñuñoa", role: "Consulta" },
      { id: "id-3", name: "osorno", role: "Operador" },
    ],
  });
  assert.deepEqual(log.slice(0, 2), [
    ["account", "account-1"],
    ["SELECT organizations_of_account(?::uuid) AS id", "account-1"],
  ]);
  // Each one is entered on its own, as row-level security requires.
  assert.deepEqual(
    log.slice(2),
    ["id-4", "id-3", "id-2", "id-1", "id-5"].map((id) => [
      "enter",
      id,
      WAIT_LIMITS,
    ]),
  );
});

test("an account without organizations has an empty list", async () => {
  const { db, readSession } = service({});
  assert.deepEqual(plain(await readSession(db, "account-1")), {
    account: { id: "account-1", email: "ana@example.test" },
    organizations: [],
  });
});

test("a membership that ended meanwhile is left out", async () => {
  const { db, readSession } = service({
    "id-1": { name: "Primera", role: null },
    "id-2": { name: "Segunda", role: "Consulta" },
  });
  assert.deepEqual(plain((await readSession(db, "account-1")).organizations), [
    { id: "id-2", name: "Segunda", role: "Consulta" },
  ]);
});

test("the session route answers for the account of the session", async () => {
  const SESSION_ACCOUNT = Symbol("session");
  const marks = [];
  const calls = [];
  const { SessionController } = load(
    "modules/organizaciones/http/session-controller.ts",
    {
      "@nestjs/common": nest,
      "../../identidad": {
        SESSION_ACCOUNT,
        // A method decorator must return nothing.
        AuthenticatedRoute: () => () => {
          marks.push("authenticated");
        },
      },
      "../aplicacion/session": {
        readSession: async (_db, accountId) => {
          calls.push(accountId);
          return { account: { id: accountId } };
        },
      },
    },
  );
  const controller = new SessionController({});
  assert.deepEqual(marks, ["authenticated"]);
  assert.deepEqual(
    plain(await controller.session({ [SESSION_ACCOUNT]: "account-1" })),
    { account: { id: "account-1" } },
  );
  // Never an account the request itself names.
  await assert.rejects(
    async () => controller.session({ accountId: "intruder" }),
    (error) => error.getStatus() === 403,
  );
  assert.deepEqual(calls, ["account-1"]);
});
