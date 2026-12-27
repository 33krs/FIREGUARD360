if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The app signs in for a token and sends it instead of a cookie. The API under
// test connects as the user row-level security restricts.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { ORIGIN, newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);

// What the app's token may change, apart from ending its own session.
const APP_CHANGES = [
  "/organizations/:organizationId/assets/:assetId/movements",
  "/organizations/:organizationId/maintenance/inspections",
];

// Signing out is one more; the rest here read no token at all.
const OTHERS = [
  "/logout",
  "/login",
  "/login/token",
  "/invitations/accept-new",
  "/invitations/accept-existing",
];

/** Every route the running application answers under the API. */
const routes = (app) =>
  app
    .getHttpAdapter()
    .getInstance()
    .router.stack.filter(({ route }) => route?.path.startsWith("/api/v1/"))
    .flatMap(({ route }) =>
      Object.keys(route.methods).map((method) => ({
        method: method.toUpperCase(),
        route: route.path.slice("/api/v1".length),
      })),
    );

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = await db.organization.create({
      data: { name: "tau (app)" },
    });
    const member = await newMember(db, organization.id, "Administrador");
    const { emailCanonical: email } = await db.account.update({
      where: { id: member.id },
      data: { passwordHash: await hashPassword("the-app-password") },
    });
    const signIns = () =>
      db.accessEvent.count({ where: { accountId: member.id, kind: "login" } });

    await withApp(async (call, server) => {
      // The app sends no origin.
      const signIn = (body, options) =>
        call("POST", "/login/token", { origin: "", body, ...options });
      const answer = await signIn({ email, password: "the-app-password" });
      assert.equal(answer.status, 200);
      assert.equal(answer.headers.get("set-cookie"), null);
      assert.equal(answer.headers.get("cache-control"), "no-store");
      const { token, ...rest } = await answer.json();
      assert.deepEqual(rest, {});
      assert.equal(await signIns(), 1);

      const app = { origin: "", authorization: `Bearer ${token}` };
      const session = await call("GET", "/session", app);
      assert.equal(session.status, 200);
      assert.equal((await session.json()).account.id, member.id);
      const categories = `/organizations/${organization.id}/categories`;
      assert.equal((await call("GET", categories, app)).status, 200);

      // Beyond that, it changes nothing: not even with the web's origin, which
      // anything but a browser can send, nor as a cookie.
      const forged = { authorization: app.authorization };
      const asCookie = { cookie: `session=${token}` };
      const changing = routes(server).filter(
        ({ method, route }) =>
          method !== "GET" &&
          !OTHERS.includes(route) &&
          !(method === "POST" && APP_CHANGES.includes(route)),
      );
      assert.ok(changing.length > 20, `only ${changing.length} routes found`);
      for (const { method, route } of changing) {
        const filled = route
          .replace(":organizationId", organization.id)
          .replace(/:\w+/g, () => randomUUID());
        for (const who of [app, forged, asCookie]) {
          const refused = await call(method, filled, { ...who, body: {} });
          assert.equal(refused.status, 403, `${method} ${route}`);
        }
      }
      const category = { group: "EppEra", name: "forged" };
      const create = (who) =>
        call("POST", categories, { ...who, body: category });
      for (const who of [forged, asCookie])
        assert.equal((await create(who)).status, 403);
      assert.equal(
        await db.category.count({ where: { name: category.name } }),
        0,
      );
      // The same request, from the web, is good: the refusals were the token's.
      assert.equal((await create(member)).status, 201);

      // It hands over, takes back and inspects, with no origin.
      const at = `/organizations/${organization.id}`;
      const make = async (method, address, body) => {
        const made = await call(method, `${at}${address}`, { ...member, body });
        assert.ok(made.ok, `${address} ${made.status}`);
        return made.json();
      };
      const { place } = await make("POST", "/places", { name: "Cuartel" });
      const { category: era } = await make("POST", "/categories", {
        group: "EppEra",
        name: "ERA (app)",
      });
      const { asset } = await make("POST", "/assets", {
        code: "APP-1",
        name: "Equipo (app)",
        categoryId: era.id,
        placeId: place.id,
        state: "OPERATIVO",
        // Past, for there to be a warning to read.
        expiryDate: "2025-06-30",
      });
      const { person } = await make("POST", "/people", {
        name: "Persona (app)",
        rut: "11111111-1",
      });
      await make("PUT", `/maintenance/checklists/${era.id}`, {
        items: [{ text: "Sin daños", critical: true }],
      });

      const movements = `${at}/assets/${asset.id}/movements`;
      const inspections = `${at}/maintenance/inspections`;
      const handover = {
        operationId: randomUUID(),
        kind: "assignment",
        personId: person.id,
      };
      const takenBack = { operationId: randomUUID(), kind: "return" };
      const inspected = {
        operationId: randomUUID(),
        assetId: asset.id,
        version: 1,
        results: [{ answer: "CUMPLE" }],
      };
      const changes = [
        [movements, handover],
        [movements, takenBack],
        [inspections, inspected],
      ];
      const recorded = async () => [
        await db.movement.count({ where: { assetId: asset.id } }),
        await db.inspection.count({ where: { assetId: asset.id } }),
      ];
      // Not as a cookie, and the web still needs its origin.
      for (const [address, body] of changes)
        for (const who of [asCookie, { cookie: member.cookie, origin: "" }])
          assert.equal(
            (await call("POST", address, { ...who, body })).status,
            403,
          );
      assert.deepEqual(await recorded(), [0, 0]);
      for (const [address, body] of changes)
        assert.equal(
          (await call("POST", address, { ...app, body })).status,
          201,
        );
      // Sent again, as after an answer that never came, it is recorded once.
      for (const [address, body] of changes)
        assert.ok((await call("POST", address, { ...app, body })).ok);
      assert.deepEqual(await recorded(), [2, 1]);
      // It moves nothing, whatever origin comes with the request.
      const { place: shelf } = await make("POST", "/places", {
        name: "Estante 1",
      });
      const transfer = {
        operationId: randomUUID(),
        kind: "transfer",
        placeId: shelf.id,
      };
      for (const who of [app, forged, asCookie])
        assert.equal(
          (await call("POST", movements, { ...who, body: transfer })).status,
          403,
        );
      assert.deepEqual(await recorded(), [2, 1]);

      // Nor by another spelling or type of the kind.
      for (const kind of [
        "Transfer",
        " transfer",
        ["transfer"],
        ["return"],
        null,
      ])
        assert.equal(
          (
            await call("POST", movements, {
              ...app,
              body: { ...transfer, kind },
            })
          ).status,
          403,
          JSON.stringify(kind),
        );
      // What is not the app's token does not excuse the web from its origin.
      for (const authorization of ["Basic dXNlcjpwYXNz", "Bearer", "Bearer no"])
        for (const [address, body] of changes) {
          const who = { cookie: member.cookie, origin: "", authorization };
          const refused = await call("POST", address, { ...who, body });
          assert.equal(refused.status, 403, authorization);
        }
      // Sent many times at once, it is recorded once.
      const once = { ...handover, operationId: randomUUID() };
      const raced = await Promise.all(
        Array.from({ length: 5 }, async () => {
          const answer = await call("POST", movements, { ...app, body: once });
          return answer.status;
        }),
      );
      assert.deepEqual(raced.sort(), [200, 200, 200, 200, 201]);
      assert.deepEqual(await recorded(), [3, 1]);

      // Neither kind of token goes in by the other's way, prefix or no prefix.
      const webToken = member.cookie.slice("session=".length);
      for (const who of [
        { authorization: `Bearer ${webToken}` },
        asCookie,
        { cookie: `session=${token.slice("app.".length)}` },
      ])
        assert.equal((await call("GET", "/session", who)).status, 403);

      // A bad token is not replaced by a good cookie.
      const mixed = await call("POST", "/logout", {
        authorization: "Bearer not-a-token",
        cookie: member.cookie,
      });
      assert.equal(mixed.status, 403);
      assert.equal((await call("GET", "/session", member)).status, 200);

      // Signing out ends that session and no other.
      assert.equal((await call("POST", "/logout", app)).status, 200);
      assert.equal((await call("GET", "/session", app)).status, 403);
      assert.equal((await call("GET", "/session", member)).status, 200);

      // The app's own client, as the phone runs it.
      const { createClient } =
        await import("../../apps/mobile/src/api/client.ts");
      const { port } = server.getHttpServer().address();
      const phone = createClient(`http://127.0.0.1:${port}`);
      const own = await phone.signIn(email, "the-app-password");
      assert.deepEqual((await phone.readSession(own)).organizations, [
        { id: organization.id, name: "tau (app)", role: "Administrador" },
      ]);
      const { loadNotices } =
        await import("../../apps/mobile/src/alerts/notices.ts");
      const sections = await loadNotices(
        (address, read) => phone.get(own, address, read),
        organization.id,
      );
      assert.deepEqual(
        sections.map(({ title, notices }) => [
          title,
          notices.map(({ assetId, said }) => [assetId, said]),
        ]),
        [
          [
            "Activos por vencer o vencidos",
            [[asset.id, "Venció el 30-06-2025."]],
          ],
        ],
      );
      await phone.signOut(own);
      assert.equal(await phone.readSession(own), null);

      // Both ways of signing in share the limit of one client address: the two
      // above counted, so eight more are admitted and the next one is not.
      const statuses = [];
      for (let attempt = 0; attempt < 9; attempt++) {
        const body = { email: `${randomUUID()}@example.test`, password: "no" };
        const response =
          attempt % 2
            ? await signIn(body)
            : await call("POST", "/login", { origin: ORIGIN, body });
        statuses.push(response.status);
      }
      assert.deepEqual(statuses, [...Array(8).fill(401), 429]);
    });
  } finally {
    await db.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
