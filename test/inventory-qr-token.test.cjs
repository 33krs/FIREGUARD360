const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Buffer } = require("node:buffer");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const BASE64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const domain = () =>
  load("modules/inventario/dominio/qr-token.ts", { "node:crypto": crypto });

test("U-08: a QR token is 128 random bits as 22 base64url characters", () => {
  const { issueQrToken, readQrToken } = domain();
  const tokens = Array.from({ length: 2000 }, issueQrToken);
  const ones = Array(128).fill(0);
  for (const token of tokens) {
    assert.match(token, /^[A-Za-z0-9_-]{22}$/);
    const bytes = Buffer.from(token, "base64url");
    assert.equal(bytes.length, 16);
    assert.equal(bytes.toString("base64url"), token);
    assert.equal(readQrToken(token), token);
    for (let bit = 0; bit < 128; bit++)
      ones[bit] += (bytes[bit >> 3] >> (bit & 7)) & 1;
  }
  assert.equal(new Set(tokens).size, tokens.length);
  // Every one of the 128 bits is random. A fair bit leaves these limits about
  // once in 10^18 runs; a fixed one, as a UUID has six of, always does.
  ones.forEach((count, bit) =>
    assert.ok(count > 800 && count < 1200, `bit ${bit}: ${count}`),
  );
});

test("U-08: only the canonical 22-character form is read", () => {
  const { issueQrToken, readQrToken } = domain();
  const token = issueQrToken();
  const refused = [
    "",
    `${token}=`,
    `${token}==`,
    token.slice(0, -1),
    `${token}A`,
    `${token}\n`,
    ` ${token}`,
    `${token} `,
    ...["+", "/", "=", ".", " ", "\u0000", "ñ", "\ud800"].map(
      (other) => `${other}${token.slice(1)}`,
    ),
    "A".repeat(43),
    undefined,
    null,
    22,
    [token],
    { toString: () => token },
  ];
  for (const value of refused)
    assert.equal(readQrToken(value), null, JSON.stringify(value));
  // 22 characters hold 132 bits, so the last one has four that must be zero:
  // any other spells the same 16 bytes a second way.
  for (const last of BASE64URL) {
    const candidate = token.slice(0, -1) + last;
    const canonical =
      Buffer.from(candidate, "base64url").toString("base64url") === candidate;
    assert.equal(canonical, "AQgw".includes(last), last);
    assert.equal(readQrToken(candidate), canonical ? candidate : null, last);
  }
});
