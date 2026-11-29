const assert = require("node:assert/strict");
const { createDatabaseClient } = require(
  process.env.RUNTIME_DIR + "/common/database.js",
);
const { bootstrapAdministrator } = require(
  process.env.RUNTIME_DIR + "/modules/organizaciones/aplicacion/bootstrap.js",
);
const { hashPassword } = require(
  process.env.RUNTIME_DIR + "/modules/identidad/infraestructura/password.js",
);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const [a, b, c] = await Promise.all(
      ["A", "B", "C"].map((name) => db.organization.create({ data: { name } })),
    );
    const attempts = await Promise.allSettled(
      ["one@example.com", "two@example.com"].map((email) =>
        bootstrapAdministrator(db, {
          organizationId: a.id,
          email,
          password: "secret-password",
        }),
      ),
    );
    assert.equal(
      attempts.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      await db.user.count({
        where: { organizationId: a.id, role: "Administrador" },
      }),
      1,
    );
    assert.equal(
      await db.account.count({
        where: {
          emailCanonical: { in: ["one@example.com", "two@example.com"] },
        },
      }),
      1,
    );
    const existing = await db.account.create({
      data: {
        emailCanonical: "existing@example.com",
        passwordHash: await hashPassword("existing-password"),
      },
    });
    await assert.rejects(
      bootstrapAdministrator(db, {
        organizationId: b.id,
        email: " EXISTING@example.com ",
        password: "incorrect-password",
      }),
    );
    assert.equal(await db.user.count({ where: { organizationId: b.id } }), 0);
    await bootstrapAdministrator(db, {
      organizationId: b.id,
      email: " EXISTING@example.com ",
      password: "existing-password",
    });
    assert.equal(
      (await db.account.findUniqueOrThrow({ where: { id: existing.id } }))
        .passwordHash,
      existing.passwordHash,
    );
    assert.equal(
      await db.user.count({
        where: {
          organizationId: b.id,
          accountId: existing.id,
          role: "Administrador",
        },
      }),
      1,
    );
    await db.account.create({
      data: { emailCanonical: "nopassword@example.com" },
    });
    await assert.rejects(
      bootstrapAdministrator(db, {
        organizationId: c.id,
        email: "nopassword@example.com",
        password: "existing-password",
      }),
    );
    assert.equal(await db.user.count({ where: { organizationId: c.id } }), 0);
    await bootstrapAdministrator(db, {
      organizationId: c.id,
      email: "new@example.com",
      password: "new-password",
    });
    await db.user.create({
      data: {
        organizationId: c.id,
        accountId: existing.id,
        role: "Administrador",
      },
    });
    assert.equal(
      await db.user.count({
        where: { organizationId: c.id, role: "Administrador" },
      }),
      2,
    );
    const d = await db.organization.create({ data: { name: "Rollback" } });
    const snapshot = async () =>
      JSON.stringify({
        accounts: await db.account.findMany({ orderBy: { id: "asc" } }),
        users: await db.user.findMany({ orderBy: { id: "asc" } }),
      });
    const unchanged = async (input) => {
      const before = await snapshot();
      await assert.rejects(bootstrapAdministrator(db, input));
      assert.equal(await snapshot(), before);
    };
    await unchanged({
      organizationId: d.id,
      email: " ",
      password: "valid-password",
    });
    await unchanged({
      organizationId: d.id,
      email: "short@example.com",
      password: "short",
    });
    await unchanged({
      organizationId: "00000000-0000-4000-8000-000000000000",
      email: "missing@example.com",
      password: "valid-password",
    });
    await db.user.create({
      data: { organizationId: d.id, accountId: existing.id, role: "Consulta" },
    });
    await unchanged({
      organizationId: d.id,
      email: "existing@example.com",
      password: "existing-password",
    });
    await db.$executeRawUnsafe(
      "CREATE FUNCTION reject_bootstrap_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'probe rollback'; END $$",
    );
    await db.$executeRawUnsafe(
      'CREATE TRIGGER reject_bootstrap_probe BEFORE INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION reject_bootstrap_probe()',
    );
    await unchanged({
      organizationId: d.id,
      email: "rollback@example.com",
      password: "valid-password",
    });
    await db.$executeRawUnsafe('DROP TRIGGER reject_bootstrap_probe ON "User"');
    await db.$executeRawUnsafe("DROP FUNCTION reject_bootstrap_probe()");
  } finally {
    await db.$disconnect();
  }
})().catch(() => {
  process.exitCode = 1;
});
