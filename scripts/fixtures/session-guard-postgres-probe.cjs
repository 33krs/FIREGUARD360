if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
require("../../apps/api/node_modules/reflect-metadata");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  Controller,
  Get,
  Module,
  Req,
} = require("../../apps/api/node_modules/@nestjs/common");
const {
  APP_GUARD,
  NestFactory,
} = require("../../apps/api/node_modules/@nestjs/core");
const {
  ThrottlerModule,
} = require("../../apps/api/node_modules/@nestjs/throttler");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { AccessGuard, AuthenticatedRoute, SESSION_ACCOUNT } = require(
  path.join(root, "access.js"),
);
const { PublicRoute } = require(path.join(root, "access.js"));
const { LoginController } = require(path.join(root, "login-controller.js"));
const { InvitationAcceptanceController } = require(
  path.join(root, "invitation-acceptance-controller.js"),
);
const { issueInvitationToken } = require(
  path.join(root, "invitation-token.js"),
);
const { hashPassword } = require(path.join(root, "password.js"));
const { createSession } = require(path.join(root, "session-service.js"));
const { digestSessionToken } = require(path.join(root, "session-token.js"));

class ProtectedController {
  get(request) {
    return { accountId: request[SESSION_ACCOUNT] };
  }
}
Controller("guard-probe")(ProtectedController);
Get()(
  ProtectedController.prototype,
  "get",
  Object.getOwnPropertyDescriptor(ProtectedController.prototype, "get"),
);
AuthenticatedRoute()(
  ProtectedController.prototype,
  "get",
  Object.getOwnPropertyDescriptor(ProtectedController.prototype, "get"),
);
Req()(ProtectedController.prototype, "get", 0);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  class ProbeModule {}
  Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])],
    controllers: [
      ProtectedController,
      LoginController,
      InvitationAcceptanceController,
    ],
    providers: [
      { provide: "LOGIN_DATABASE", useValue: db },
      AccessGuard,
      { provide: APP_GUARD, useExisting: AccessGuard },
    ],
  })(ProbeModule);
  const app = await NestFactory.create(ProbeModule, { logger: false });
  try {
    const account = await db.account.create({
      data: {
        emailCanonical: `${randomUUID()}@example.test`,
        passwordHash: await hashPassword("correct-password"),
      },
    });
    const token = await createSession(db, account.id);
    const where = { tokenHash: digestSessionToken(token) };
    const before = new Date(Date.now() - 86400000);
    await db.session.update({
      where,
      data: {
        createdAt: new Date(before.getTime() - 86400000),
        lastActiveAt: before,
      },
    });
    await app.listen(0, "127.0.0.1");
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const request = (cookie) =>
      globalThis.fetch(`${base}/guard-probe`, {
        headers: cookie ? { cookie } : {},
      });
    assert.equal((await request()).status, 403);
    const valid = await request(`session=${token}`);
    assert.equal(valid.status, 200);
    assert.deepEqual(await valid.json(), { accountId: account.id });
    assert.ok(
      (await db.session.findUniqueOrThrow({ where })).lastActiveAt > before,
    );
    const previousPublicUrl = process.env.APP_PUBLIC_URL;
    process.env.APP_PUBLIC_URL = "https://app.example.test/";
    const org = await db.organization.create({
      data: { name: "acceptance http probe" },
    });
    const invitationToken = issueInvitationToken();
    const invitation = await db.invitation.create({
      data: {
        organizationId: org.id,
        emailCanonical: account.emailCanonical,
        role: "Consulta",
        tokenHash: invitationToken.tokenHash,
        expiresAt: invitationToken.expiresAt,
      },
    });
    const accept = (cookie, origin = "https://app.example.test") =>
      globalThis.fetch(`${base}/api/v1/invitations/accept`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({
          token: invitationToken.token,
          accountId: randomUUID(),
        }),
      });
    assert.equal((await accept()).status, 403);
    assert.equal(
      (await accept(`session=${token}`, "https://evil.test")).status,
      403,
    );
    assert.equal(
      (await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } }))
        .consumedAt,
      null,
    );
    assert.equal((await accept(`session=${token}`)).status, 200);
    const readAcceptance = async () => ({
      consumedAt: (
        await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } })
      ).consumedAt,
      memberships: await db.user.findMany({
        where: { organizationId: org.id },
        select: { accountId: true, role: true },
      }),
    });
    const accepted = await readAcceptance();
    assert.ok(accepted.consumedAt);
    assert.deepEqual(accepted.memberships, [
      { accountId: account.id, role: "Consulta" },
    ]);
    const replay = await accept(`session=${token}`);
    assert.equal(replay.status, 400);
    assert.equal((await replay.json()).message, "Invitation failed");
    assert.deepEqual(await readAcceptance(), accepted);

    const newcomer = issueInvitationToken();
    const newcomerEmail = `${randomUUID()}@example.test`;
    await db.invitation.create({
      data: {
        organizationId: org.id,
        emailCanonical: newcomerEmail,
        role: "Consulta",
        tokenHash: newcomer.tokenHash,
        expiresAt: newcomer.expiresAt,
      },
    });
    const join = ({
      password = "12345678",
      origin = "https://app.example.test",
      type = "application/json",
    } = {}) =>
      globalThis.fetch(`${base}/api/v1/invitations/accept-new`, {
        method: "POST",
        headers: { "content-type": type, origin },
        body: JSON.stringify({ token: newcomer.token, password }),
      });
    // Without a public marker the guard keeps the route closed.
    assert.equal((await join()).status, 403);
    // Only this isolated test process marks the route public.
    PublicRoute()(
      InvitationAcceptanceController.prototype,
      "acceptNew",
      Object.getOwnPropertyDescriptor(
        InvitationAcceptanceController.prototype,
        "acceptNew",
      ),
    );
    const short = await join({ password: "1234567" });
    assert.equal(short.status, 400);
    assert.equal(
      (await short.json()).message,
      "Password must be between 8 and 128 characters",
    );
    assert.equal((await join({ origin: "https://evil.test" })).status, 403);
    assert.equal((await join({ type: "text/plain" })).status, 415);
    const joined = await join();
    assert.equal(joined.status, 200);
    assert.equal(joined.headers.get("set-cookie"), null);
    assert.equal(
      await db.account.count({ where: { emailCanonical: newcomerEmail } }),
      1,
    );
    const rejoin = await join();
    assert.equal(rejoin.status, 400);
    assert.equal((await rejoin.json()).message, "Invitation failed");
    assert.equal(
      await db.account.count({ where: { emailCanonical: newcomerEmail } }),
      1,
    );
    assert.equal((await join()).status, 429);
    if (previousPublicUrl === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = previousPublicUrl;
    const login = await globalThis.fetch(`${base}/api/v1/login`, {
      method: "POST",
      headers: { cookie: `session=${token}` },
    });
    assert.equal(login.status, 403);
    assert.equal(login.headers.get("set-cookie"), null);
    await db.session.update({
      where,
      data: { createdAt: new Date(0), lastActiveAt: new Date(0) },
    });
    assert.equal((await request(`session=${token}`)).status, 403);
    await db.session.delete({ where });
    assert.equal((await request(`session=${token}`)).status, 403);

    // Only this isolated test process marks login public; production remains closed.
    PublicRoute()(
      LoginController.prototype,
      "login",
      Object.getOwnPropertyDescriptor(LoginController.prototype, "login"),
    );
    process.env.APP_PUBLIC_URL = "https://app.example.test/";
    const signedIn = await globalThis.fetch(`${base}/api/v1/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.example.test",
      },
      body: JSON.stringify({
        email: account.emailCanonical,
        password: "correct-password",
      }),
    });
    assert.equal(signedIn.status, 200);
    const sessionCookie = signedIn.headers.get("set-cookie");
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /Secure/);
    assert.match(sessionCookie, /SameSite=Lax/);
    const issuedToken = decodeURIComponent(
      sessionCookie.match(/^session=([^;]+)/)[1],
    );
    const issuedWhere = { tokenHash: digestSessionToken(issuedToken) };
    const authenticated = await request(`session=${issuedToken}`);
    assert.equal(authenticated.status, 200);
    assert.deepEqual(await authenticated.json(), { accountId: account.id });
    await db.session.update({
      where: issuedWhere,
      data: { createdAt: new Date(0), lastActiveAt: new Date(0) },
    });
    assert.equal((await request(`session=${issuedToken}`)).status, 403);
    await db.session.delete({ where: issuedWhere });
    assert.equal((await request(`session=${issuedToken}`)).status, 403);
    const signedInAgain = await globalThis.fetch(`${base}/api/v1/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.example.test",
      },
      body: JSON.stringify({
        email: account.emailCanonical,
        password: "correct-password",
      }),
    });
    assert.equal(signedInAgain.status, 200);
    const revokedToken = decodeURIComponent(
      signedInAgain.headers.get("set-cookie").match(/^session=([^;]+)/)[1],
    );
    assert.equal((await request(`session=${revokedToken}`)).status, 200);
    await db.session.delete({
      where: { tokenHash: digestSessionToken(revokedToken) },
    });
    assert.equal((await request(`session=${revokedToken}`)).status, 403);
  } finally {
    await app.close();
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
