const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

test("existing membership is rejected without changing role or consuming invitation", async () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/organizaciones/aplicacion/invitation-acceptance.ts",
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports,
    require: () => ({
      digestInvitationToken: () => "hash",
      inOrganization: (db, _organizationId, work) => db.$transaction(work),
    }),
    Date,
  });
  let writes = 0;
  const tx = {
    $queryRaw: async (query) =>
      query.join("").includes("clock_timestamp")
        ? [{ now: new Date() }]
        : [
            {
              id: "invite",
              organizationId: "org",
              emailCanonical: "a@example.test",
              role: "Administrador",
              expiresAt: new Date(Date.now() + 60000),
              consumedAt: null,
            },
          ],
    account: { findUnique: async () => ({ emailCanonical: "a@example.test" }) },
    user: {
      findUnique: async () => ({ role: "Consulta" }),
      create: async () => {
        writes++;
      },
    },
    invitation: {
      update: async () => {
        writes++;
      },
    },
  };
  await assert.rejects(
    exports.acceptInvitation(
      {
        $queryRaw: async () => [{ organizationId: "org" }],
        $transaction: (fn) => fn(tx),
      },
      "token",
      "account",
    ),
  );
  assert.equal(writes, 0);
});
