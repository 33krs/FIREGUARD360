const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { Buffer } = require("node:buffer");
const ts = require("typescript");

test("invitation tokens are random, canonical, hashed and expire after 24 hours", (t) => {
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "fireguard-invitation-"),
  );
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/organizaciones/dominio/invitation-token.ts",
    ),
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const modulePath = path.join(scratch, "invitation-token.cjs");
  fs.writeFileSync(modulePath, output);
  const { issueInvitationToken, digestInvitationToken } = require(modulePath);
  const now = new Date("2026-01-15T12:00:00.000Z");
  const first = issueInvitationToken(now);
  const second = issueInvitationToken(now);
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(first.token, "base64url").length, 32);
  assert.notEqual(first.token, second.token);
  assert.equal(
    first.tokenHash,
    crypto.createHash("sha256").update(first.token, "utf8").digest("hex"),
  );
  assert.equal(digestInvitationToken(first.token), first.tokenHash);
  assert.notEqual(first.tokenHash, first.token);
  assert.equal(first.expiresAt.toISOString(), "2026-01-16T12:00:00.000Z");
  assert.equal(now.toISOString(), "2026-01-15T12:00:00.000Z");
  for (const invalid of [
    "",
    first.token + "=",
    first.token.slice(0, -1),
    " " + first.token,
    "!".repeat(43),
    "_".repeat(43),
  ]) {
    assert.throws(() => digestInvitationToken(invalid));
  }
  for (const suffix of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") {
    const candidate = first.token.slice(0, -1) + suffix;
    if ("AEIMQUYcgkosw048".includes(suffix)) {
      assert.equal(
        digestInvitationToken(candidate),
        crypto.createHash("sha256").update(candidate).digest("hex"),
      );
    } else {
      assert.throws(() => digestInvitationToken(candidate), {
        message: "Invalid invitation token",
      });
    }
  }
});
