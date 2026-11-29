if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
const console = require("node:console");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { readMail, startSmtpServer } = require("./smtp-test-server.cjs");
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);

const STARTING_CATEGORIES = [
  ["MaterialMayor", "Carro bomba"],
  ["MaterialMayor", "Carro escala"],
  ["MaterialMayor", "Unidad de rescate"],
  ["MaterialMayor", "Vehículo"],
  ["MaterialMenor", "Generador"],
  ["MaterialMenor", "Manguera"],
  ["MaterialMenor", "Motobomba"],
  ["MaterialMenor", "Pitón"],
  ["EppEra", "Casco"],
  ["EppEra", "Cilindro"],
  ["EppEra", "ERA"],
  ["EppEra", "Máscara"],
  ["EppEra", "Uniforme estructural"],
];

const CLI = path.join(root, "cli/create-organization.js");
const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const SMTP_PASSWORD = "organization-probe-password";
const PASSWORD = "a long enough password";

const newEmail = () => `${randomUUID()}@example.test`;
const environment = (extra) => ({
  ...process.env,
  INVITATION_OUTBOX_ENCRYPTION_KEY: KEY,
  ...extra,
});

/** Run the command in a terminal, answering its prompts in order. */
function run(steps, { args = [], env = environment() } = {}) {
  const result = spawnSync(
    "python3",
    [path.join(__dirname, "command-pty.py")],
    {
      env: {
        ...env,
        PROBE_NODE: process.execPath,
        PROBE_CLI: CLI,
        PROBE_STEPS: JSON.stringify(steps),
        PROBE_ARGS: JSON.stringify(args),
      },
      encoding: "utf8",
      timeout: 60000,
    },
  );
  assert.ifError(result.error);
  const output = result.stdout;
  // Whatever happens, the secrets stay out of the terminal.
  assert.ok(!output.includes(process.env.DATABASE_URL));
  assert.ok(!output.includes(KEY));
  return { status: result.status, output, errors: result.stderr };
}
// `answer` is what the operator types at the confirmation; null when the command
// is expected to stop before asking.
const confirm = (answer) =>
  answer === null ? [] : [["Type yes to confirm: ", answer]];
const create = (name, email, { answer = "yes", ...options } = {}) =>
  run(
    [
      ["Existing organization ID", ""],
      ["Organization name: ", name],
      ["Administrator email: ", email],
      ...confirm(answer),
    ],
    options,
  );
const inviteAgain = (id, email, answer = "yes") =>
  run([
    ["Existing organization ID", id],
    ["Administrator email: ", email],
    ...confirm(answer),
  ]);

function says(result, status, message) {
  assert.equal(result.status, status, result.output + result.errors);
  assert.ok(result.output.includes(message), result.output + result.errors);
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let smtp;
  let app;
  try {
    // Earlier probes leave queued rows encrypted with their own keys.
    await db.invitationOutbox.deleteMany({});
    const written = async () => [
      await db.organization.count(),
      await db.invitation.count(),
      await db.account.count(),
      await db.user.count(),
      await db.auditEvent.count(),
      await db.category.count(),
    ];
    const nothingWritten = async (use) => {
      const before = await written();
      await use();
      assert.deepEqual(await written(), before);
    };

    await nothingWritten(() => {
      for (const key of [undefined, "short"]) {
        const env = environment({ INVITATION_OUTBOX_ENCRYPTION_KEY: key });
        if (key === undefined) delete env.INVITATION_OUTBOX_ENCRYPTION_KEY;
        says(
          run([], { env }),
          1,
          "INVITATION_OUTBOX_ENCRYPTION_KEY is missing or invalid.",
        );
      }
      const noDatabase = environment();
      delete noDatabase.DATABASE_URL;
      says(run([], { env: noDatabase }), 1, "DATABASE_URL is missing.");
      const TERMINAL = "An interactive terminal without arguments is required.";
      says(run([], { args: ["Brigada"] }), 1, TERMINAL);
      const piped = spawnSync(process.execPath, [CLI], {
        env: environment(),
        input: "\nBrigada\na@example.test\n",
        encoding: "utf8",
        timeout: 20000,
      });
      assert.equal(piped.status, 1);
      assert.ok(piped.stderr.includes(TERMINAL));
      const unasked = { answer: null };
      for (const name of ["x".repeat(101), "   "])
        says(
          create(name, newEmail(), unasked),
          1,
          "Invalid organization name.",
        );
      for (const email of ["", "two words@example.test", "a@b@c"])
        says(create("Brigada", email, unasked), 1, "Invalid email.");
      // It shows what it will write, and only `yes` goes ahead.
      for (const answer of ["", "no", "y", "yess"])
        says(
          create("Brigada", newEmail(), { answer }),
          1,
          "Cancelled. Nothing was written.",
        );
      says(
        create("  Brigada Sur ", " Jefa@Example.TEST ", { answer: "no" }),
        1,
        'Create the organization "Brigada Sur" and invite jefa@example.test as its administrator.',
      );
      const target = randomUUID();
      says(
        inviteAgain(target, " Jefa@Example.TEST ", "no"),
        1,
        `Invite jefa@example.test as the administrator of organization ${target}.`,
      );
      // Ctrl+D at any prompt ends the command.
      for (const steps of [
        [["Existing organization ID", "\u0004"]],
        [
          ["Existing organization ID", ""],
          ["Organization name: ", "\u0004"],
        ],
        [
          ["Existing organization ID", ""],
          ["Organization name: ", "Brigada"],
          ["Administrator email: ", "\u0004"],
        ],
        [
          ["Existing organization ID", ""],
          ["Organization name: ", "Brigada"],
          ["Administrator email: ", newEmail()],
          ["Type yes to confirm: ", "\u0004"],
        ],
      ])
        says(run(steps), 1, "Input ended.");
      // A pasted line does not confirm, and Ctrl+C cancels.
      for (const [email, answer] of [
        [`${newEmail()}\nyes`, "\u0004"],
        [newEmail(), "\u0003"],
      ])
        says(
          run([
            ["Existing organization ID", ""],
            ["Organization name: ", "Brigada"],
            ["Administrator email: ", email],
            ["Type yes to confirm: ", answer],
          ]),
          1,
          "Input ended.",
        );
      // A database that cannot be used: a useful message and no secret.
      const dead = create("Brigada", newEmail(), {
        env: environment({
          DATABASE_URL: "postgresql://u:SECRET-PW-1@127.0.0.1:1/none",
        }),
      });
      says(dead, 1, "Nothing was written: the operation failed");
      assert.ok(!dead.output.includes("SECRET-PW-1"));
      for (const id of ["nope", randomUUID()])
        says(
          inviteAgain(id, newEmail()),
          1,
          "The organization does not exist.",
        );
    });

    // A new organization and the invitation for its administrator.
    const email = newEmail();
    const before = await written();
    const created = create("  Brigada Norte  ", `  ${email.toUpperCase()}  `, {
      answer: " Yes ",
    });
    says(created, 0, "created; its administrator invitation is queued.");
    const [, id] = created.output.match(/Organization ([0-9a-f-]{36}) created/);
    const after = await written();
    // One organization, one invitation, two records; no account and no member.
    // And its starting list of categories, which adds no records.
    assert.deepEqual(
      after.map((count, index) => count - before[index]),
      [1, 1, 0, 0, 2, STARTING_CATEGORIES.length],
    );
    const categories = await db.category.findMany({
      where: { organizationId: id },
    });
    assert.deepEqual(
      categories.map(({ group, name }) => `${group}:${name}`).sort(),
      STARTING_CATEGORIES.map((entry) => entry.join(":")).sort(),
    );
    for (const { name, nameKey } of categories)
      assert.equal(nameKey, name.toLowerCase());
    const organization = await db.organization.findUniqueOrThrow({
      where: { id },
      include: { invitations: { include: { outbox: true } } },
    });
    assert.equal(organization.name, "Brigada Norte");
    const [invitation] = organization.invitations;
    assert.equal(invitation.emailCanonical, email);
    assert.equal(invitation.role, "Administrador");
    assert.equal(invitation.consumedAt, null);
    const hours = (invitation.expiresAt - Date.now()) / 3_600_000;
    assert.ok(hours > 23.9 && hours <= 24);
    const token = createOutboxCipher(KEY).decrypt(
      invitation.outbox.encryptedToken,
      invitation.id,
    );
    assert.ok(!created.output.includes(token));
    const events = await db.auditEvent.findMany({
      where: { organizationId: id },
      orderBy: { action: "desc" },
    });
    assert.deepEqual(
      events.map((event) => [
        event.action,
        event.entityType,
        event.entityId,
        event.actorAccountId,
      ]),
      [
        ["organization.created", "Organization", id, null],
        ["invitation.issued", "Invitation", invitation.id, null],
      ],
    );
    // Records hold no names or emails.
    assert.ok(!JSON.stringify(events).includes(email));
    assert.ok(!JSON.stringify(events).includes("Brigada"));

    // Repeated names are allowed.
    says(create("Brigada Norte", newEmail()), 0, "created");

    // Again only once the pending invitation is gone.
    await nothingWritten(() =>
      says(
        inviteAgain(id, newEmail()),
        1,
        "An administrator invitation is still pending.",
      ),
    );
    const expire = (organizationId) =>
      db.invitation.updateMany({
        where: { organizationId },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
    await expire(id);
    says(
      inviteAgain(id, email),
      0,
      `Invitation queued for the administrator of organization ${id}.`,
    );
    assert.equal(
      await db.invitation.count({ where: { organizationId: id } }),
      2,
    );

    // An organization made by hand, with no invitation yet, can be invited too.
    const manual = await db.organization.create({ data: { name: "manual" } });
    says(inviteAgain(manual.id, newEmail()), 0, "Invitation queued");

    // Only a pending administrator invitation stands in the way.
    const filtered = await db.organization.create({
      data: { name: "filters" },
    });
    for (const [role, consumedAt] of [
      ["Consulta", null],
      ["Administrador", new Date()],
    ])
      await db.invitation.create({
        data: {
          organizationId: filtered.id,
          emailCanonical: newEmail(),
          role,
          consumedAt,
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
    says(inviteAgain(filtered.id, newEmail()), 0, "Invitation queued");

    // A failure while committing: the command cannot tell, and says how to check.
    await db.$executeRawUnsafe(
      `CREATE FUNCTION probe_fail_commit() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'probe'; END $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE CONSTRAINT TRIGGER probe_fail_commit AFTER INSERT ON "Invitation"
       DEFERRABLE INITIALLY DEFERRED
       FOR EACH ROW EXECUTE FUNCTION probe_fail_commit()`,
    );
    let unconfirmed;
    try {
      await nothingWritten(() => {
        const lost = create("Brigada", newEmail());
        says(lost, 1, "Could not confirm whether it was saved");
        [, unconfirmed] = lost.output.match(/organization ID ([0-9a-f-]{36})/);
      });
    } finally {
      await db.$executeRawUnsafe(
        `DROP TRIGGER probe_fail_commit ON "Invitation"`,
      );
      await db.$executeRawUnsafe(`DROP FUNCTION probe_fail_commit()`);
    }
    says(
      inviteAgain(unconfirmed, newEmail()),
      1,
      "The organization does not exist.",
    );

    const provisioning = require(
      path.join(
        root,
        "modules/organizaciones/aplicacion/organization-provisioning.js",
      ),
    );
    const cipher = createOutboxCipher(KEY);
    // Two operators at once: only one invitation.
    await expire(manual.id);
    const twice = await Promise.allSettled(
      [newEmail(), newEmail()].map((to) =>
        provisioning.inviteFirstAdministrator(db, cipher, {
          organizationId: manual.id,
          email: to,
        }),
      ),
    );
    assert.deepEqual(twice.map((result) => result.status).sort(), [
      "fulfilled",
      "rejected",
    ]);
    assert.equal(
      await db.invitation.count({ where: { organizationId: manual.id } }),
      2,
    );
    // A failure half way leaves no organization behind.
    await nothingWritten(() =>
      assert.rejects(
        provisioning.createOrganization(
          db,
          {
            encrypt: () => {
              throw new Error("no encryption");
            },
          },
          { name: "half", email: newEmail() },
          seedStartingCategories,
        ),
        /no encryption/,
      ),
    );
    // Nor does a seeding step that fails after writing its rows.
    await nothingWritten(() =>
      assert.rejects(
        provisioning.createOrganization(
          db,
          cipher,
          { name: "unseeded", email: newEmail() },
          async (tx, organizationId) => {
            await seedStartingCategories(tx, organizationId);
            assert.equal(
              await tx.category.count({ where: { organizationId } }),
              STARTING_CATEGORIES.length,
            );
            throw new Error("no seeding");
          },
        ),
        /no seeding/,
      ),
    );

    // The API sends it, and accepting makes a working administrator.
    await db.invitationOutbox.deleteMany({
      where: { invitation: { organizationId: { not: id } } },
    });
    smtp = await startSmtpServer(SMTP_PASSWORD);
    Object.assign(process.env, {
      APP_PUBLIC_URL: `${ORIGIN}/`,
      TRUSTED_PROXIES: "127.0.0.1",
      INVITATION_OUTBOX_ENCRYPTION_KEY: KEY,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtp.port),
      SMTP_SECURE: "true",
      SMTP_USER: "mailer",
      SMTP_PASSWORD,
      SMTP_FROM: "no-reply@example.test",
    });
    // Only the invitation that is still valid is worth sending.
    await db.invitationOutbox.deleteMany({
      where: { invitationId: invitation.id },
    });
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
    const post = (route, body, cookie) =>
      globalThis.fetch(`${api}${route}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          ...(cookie && { cookie }),
        },
        body: JSON.stringify(body),
      });
    const end = Date.now() + 15000;
    while (!smtp.state.mails.some((mail) => mail.to.includes(email))) {
      assert.ok(Date.now() < end, "timed out waiting for the invitation mail");
      await delay(50);
    }
    const mail = readMail(
      smtp.state.mails.find((received) => received.to.includes(email)).raw,
    );
    assert.ok(mail.subject.includes("Brigada Norte"));
    const sent = mail.text.match(/#token=(\S+)/)[1];
    const joined = await post("/invitations/accept-new", {
      token: sent,
      password: PASSWORD,
    });
    assert.equal(joined.status, 200);
    const login = await post("/login", { email, password: PASSWORD });
    assert.equal(login.status, 200);
    const invited = await post(
      `/organizations/${id}/invitations`,
      { email: newEmail(), role: "Consulta" },
      login.headers.get("set-cookie").split(";")[0],
    );
    assert.equal(invited.status, 202);

    // With an administrator, the command has nothing left to do.
    await nothingWritten(() =>
      says(
        inviteAgain(id, newEmail()),
        1,
        "The organization already has an administrator.",
      ),
    );
    console.log("PASS organization creation and its first administrator");
    process.exitCode = 0;
  } finally {
    await app?.close();
    smtp?.server.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
