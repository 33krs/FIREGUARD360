const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createDatabaseClient } = require(
  process.env.RUNTIME_DIR + "/common/database.js",
);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const run = (organization, email, password, expected) => {
    const result = spawnSync(
      "python3",
      [path.join(__dirname, "bootstrap-cli-pty.py")],
      {
        env: {
          ...process.env,
          PROBE_CLI: path.join(
            process.env.RUNTIME_DIR,
            "cli/bootstrap-administrator.js",
          ),
          PROBE_ORGANIZATION: organization,
          PROBE_EMAIL: email,
          PROBE_PASSWORD: password,
          PROBE_EXPECTED: String(expected),
          PROBE_NODE: process.execPath,
        },
        encoding: "utf8",
        timeout: 30000,
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, "Terminal integration failed");
  };
  const snapshot = async () =>
    JSON.stringify({
      accounts: await db.account.findMany({ orderBy: { id: "asc" } }),
      users: await db.user.findMany({ orderBy: { id: "asc" } }),
    });
  try {
    const a = await db.organization.create({ data: { name: "CLI A" } });
    const b = await db.organization.create({ data: { name: "CLI B" } });
    run(a.id, " CLI+Test@Example.COM ", "terminal-password", 0);
    const account = await db.account.findUniqueOrThrow({
      where: { emailCanonical: "cli+test@example.com" },
    });
    assert.equal(
      await db.user.count({
        where: {
          organizationId: a.id,
          accountId: account.id,
          role: "Administrador",
        },
      }),
      1,
    );
    let before = await snapshot();
    run(a.id, "another@example.com", "terminal-password", 1);
    assert.equal(await snapshot(), before);
    before = await snapshot();
    run(b.id, "cli+test@example.com", "incorrect-password", 1);
    assert.equal(await snapshot(), before);
    run(b.id, "CLI+TEST@example.com", "terminal-password", 0);
    assert.equal(
      (await db.account.findUniqueOrThrow({ where: { id: account.id } }))
        .passwordHash,
      account.passwordHash,
    );
    assert.equal(
      await db.user.count({
        where: { accountId: account.id, role: "Administrador" },
      }),
      2,
    );
  } finally {
    await db.$disconnect();
  }
})().catch(() => {
  process.exitCode = 1;
});
