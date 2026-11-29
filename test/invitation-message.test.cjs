const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const vm = require("node:vm");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/modules/organizaciones/aplicacion/invitation-message.ts",
    "utf8",
  );
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    { exports, URL: globalThis.URL, Intl },
  );
  return exports;
}

test("the invitation email names the organization, role, link and expiry", () => {
  const { buildInvitationMessage } = load();
  const message = buildInvitationMessage("https://app.example.test/base/", {
    email: "a@example.test",
    token: "abc_-123",
    role: "EncargadoMaterial",
    organizationName: "Brigada Central",
    expiresAt: new Date("2029-01-02T15:04:00Z"),
  });
  assert.equal(message.to, "a@example.test");
  assert.equal(message.subject, "Invitación a Brigada Central en FireGuard360");
  assert.match(message.text, /Brigada Central/);
  assert.match(message.text, /Encargado de material/);
  assert.match(message.text, /2 de enero de 2029.*15:04 \(UTC\)/);
  // The token goes after "#", which browsers do not send to servers.
  assert.deepEqual(message.text.match(/https:\S+/g), [
    "https://app.example.test/base/invitacion#token=abc_-123",
  ]);
});
