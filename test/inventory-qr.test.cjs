const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

// The lookup of a scanned QR token and its route.
const MODULE = "modules/inventario";
const domain = () =>
  load(`${MODULE}/dominio/qr-token.ts`, { "node:crypto": crypto });

class AssetNotFound extends Error {}

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";

/** The lookup, over a database that answers as told and records each step. */
function lookup({ organizationId = "org-1", role = "Consulta", asset } = {}) {
  const log = [];
  const found = asset === undefined ? { id: "asset-1" } : asset;
  const db = {
    $queryRaw: async (strings, ...values) => {
      log.push(["function", strings.join("?"), ...values]);
      return [{ organizationId }];
    },
  };
  const tx = {
    user: {
      findUnique: async ({ where }) => {
        log.push(["membership", plain(where)]);
        return role && { role };
      },
    },
    asset: {
      findFirst: async ({ where }) => {
        log.push(["asset", plain(where)]);
        return found;
      },
    },
  };
  const { findAssetByQrToken } = load(`${MODULE}/aplicacion/qr-lookup.ts`, {
    "../../identidad": {
      roleGrants: (granted, permission) => {
        log.push(["grants", granted, permission]);
        return granted !== "Unknown";
      },
    },
    "../../../common/organization-scope": {
      inOrganization: (_db, id, work) => {
        log.push(["enter", id]);
        return work(tx);
      },
      WAIT_LIMITS: {},
    },
    "../dominio/qr-token": domain(),
    "./assets": { AssetNotFound },
  });
  const find = (token = TOKEN) => findAssetByQrToken(db, "account-1", token);
  return { find, db, log };
}

const steps = (log) => log.map(([step]) => step);

test("a malformed token is not found, without touching the database", async () => {
  const { find, log } = lookup();
  for (const token of ["", "nope", `${TOKEN}=`, "A".repeat(21), "%00"])
    await assert.rejects(
      find(token),
      (error) => error instanceof AssetNotFound,
    );
  assert.deepEqual(log, []);
});

test("a member who reads is told the organization and the asset", async () => {
  const { find, log } = lookup();
  assert.deepEqual(plain(await find()), {
    organizationId: "org-1",
    assetId: "asset-1",
  });
  assert.match(log[0][1], /SELECT organization_of_qr_token\(\?\)/);
  assert.equal(log[0][2], TOKEN);
  assert.deepEqual(log.slice(1), [
    ["enter", "org-1"],
    [
      "membership",
      {
        organizationId_accountId: {
          organizationId: "org-1",
          accountId: "account-1",
        },
      },
    ],
    ["grants", "Consulta", "read"],
    ["asset", { qrToken: TOKEN, organizationId: "org-1", deletedAt: null }],
  ]);
});

test("an unknown token, a stranger and a gone asset are all not found", async () => {
  for (const [given, expected] of [
    [{ organizationId: null }, ["function"]],
    [{ role: null }, ["function", "enter", "membership"]],
    [{ role: "Unknown" }, ["function", "enter", "membership", "grants"]],
    // Replaced or deleted after the function answered.
    [{ asset: null }, ["function", "enter", "membership", "grants", "asset"]],
  ]) {
    const { find, log } = lookup(given);
    await assert.rejects(find(), (error) => error instanceof AssetNotFound);
    assert.deepEqual(steps(log), expected, JSON.stringify(given));
  }
});

const SESSION_ACCOUNT = Symbol("session");

function controller() {
  const calls = [];
  const logged = [];
  const state = { failure: undefined };
  const { QrController } = load(`${MODULE}/http/qr-controller.ts`, {
    "@nestjs/common": {
      ...nest,
      Logger: { error: (...line) => logged.push(line) },
    },
    "../../identidad": { SESSION_ACCOUNT, AuthenticatedRoute: () => () => {} },
    "../aplicacion/assets": { AssetNotFound },
    "../aplicacion/qr-lookup": {
      findAssetByQrToken: async (_db, ...inputs) => {
        calls.push(inputs);
        if (state.failure) throw state.failure;
        return { organizationId: "org-1", assetId: "asset-1" };
      },
    },
  });
  return { controller: new QrController({}), calls, logged, state };
}

const status = (expected) => (error) => {
  assert.equal(error.getStatus(), expected, error.message);
  return true;
};

test("the lookup route answers for the account of the session", async () => {
  const { controller: qr, calls } = controller();
  const request = { [SESSION_ACCOUNT]: "account-1" };
  assert.deepEqual(plain(await qr.lookup(TOKEN, request)), {
    organizationId: "org-1",
    assetId: "asset-1",
  });
  assert.deepEqual(plain(calls), [["account-1", TOKEN]]);
  await assert.rejects(qr.lookup(TOKEN, {}), status(403));
  assert.equal(calls.length, 1);
});

test("the lookup route answers 404 or 503, never 403 for a failure", async () => {
  const { controller: qr, logged, state } = controller();
  const attempt = () => qr.lookup(TOKEN, { [SESSION_ACCOUNT]: "account-1" });
  state.failure = new AssetNotFound();
  await assert.rejects(attempt(), (error) => {
    assert.deepEqual(plain(error.getResponse()), {
      message: "Not Found",
      statusCode: 404,
    });
    return true;
  });
  assert.deepEqual(logged, []);
  // What kind of failure is logged, never the token or what the database said.
  const logs = async (failure, kind) => {
    logged.length = 0;
    state.failure = failure;
    await assert.rejects(attempt(), status(503));
    assert.deepEqual(plain(logged), [
      [`QR lookup failed: ${kind}`, "QrController"],
    ]);
  };
  await logs(
    Object.assign(new Error(`permission denied for ${TOKEN}`), {
      name: "PrismaClientKnownRequestError",
      code: "P2010",
      meta: { driverAdapterError: { cause: { originalCode: "42501" } } },
    }),
    "PrismaClientKnownRequestError P2010 42501",
  );
  // Only what reads as a code is repeated.
  await logs(
    Object.assign(new Error("failed"), { code: `no such ${TOKEN}` }),
    "Error",
  );
  await logs(`thrown ${TOKEN}`, "unknown");
});
