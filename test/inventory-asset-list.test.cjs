const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const list = () =>
  load("modules/inventario/dominio/asset-list.ts", {
    "node:buffer": require("node:buffer"),
  });

const ID = "0f3c9a52-7b1e-4d8a-9c64-2e5f81a07b33";

test("a search ignores case and accents", () => {
  const { foldForSearch } = list();
  for (const [typed, folded] of [
    ["Pitón", "piton"],
    ["PITÓN", "piton"],
    ["piton", "piton"],
    // Typed apart, as some keyboards do.
    ["Pitón", "piton"],
    ["Cañería-ü", "caneria-u"],
    ["BX-04", "bx-04"],
    ["", ""],
  ])
    assert.equal(foldForSearch(typed), folded, JSON.stringify(typed));
});

test("an asset is searched by its code, its name and its serial number", () => {
  const { assetSearchKey } = list();
  assert.equal(
    assetSearchKey({
      code: "BX-04",
      name: "Pitón de 38",
      serialNumber: "SN-9",
    }),
    "bx-04 piton de 38 sn-9",
  );
  assert.equal(
    assetSearchKey({ code: "Á1", name: "Casco", serialNumber: null }),
    "a1 casco",
  );
});

test("a search is read as words that must all be found", () => {
  const { searchWords } = list();
  assert.deepEqual(plain(searchWords("  Pitón   DE 38 ")), [
    "piton",
    "de",
    "38",
  ]);
  assert.deepEqual(plain(searchWords("piton piton")), ["piton"]);
  assert.deepEqual(plain(searchWords("")), []);
  assert.deepEqual(plain(searchWords(" \t ")), []);
  // % and _ are only characters; the database is asked to look for them as such.
  assert.deepEqual(plain(searchWords("100%_")), ["100%_"]);
});

test("what a search looks for is a text, never a pattern", () => {
  const { escapeLike } = list();
  for (const [word, escaped] of [
    ["piton", "piton"],
    ["100%", "100\\%"],
    ["a_b", "a\\_b"],
    ["a\\b", "a\\\\b"],
    ["%_\\", "\\%\\_\\\\"],
  ])
    assert.equal(escapeLike(word), escaped, word);
});

test("a search of more than 100 characters or 8 words is refused", () => {
  const { searchWords } = list();
  assert.equal(searchWords("a".repeat(101)), null);
  assert.notEqual(searchWords("a".repeat(100)), null);
  assert.equal(searchWords("a b c d e f g h i"), null);
  assert.notEqual(searchWords("a b c d e f g h"), null);
});

test("a cursor gives back the moment and the identifier it was made from", () => {
  const { encodeCursor, decodeCursor } = list();
  const createdAt = new Date("2026-03-04T05:06:07.089Z");
  const cursor = encodeCursor(createdAt, ID);
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  const read = decodeCursor(cursor);
  assert.equal(read.createdAt.toISOString(), createdAt.toISOString());
  assert.equal(read.id, ID);
});

test("what is not a cursor made here is refused", () => {
  const { encodeCursor, decodeCursor } = list();
  const at = new Date("2026-03-04T05:06:07.089Z");
  const encoded = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  for (const text of [
    "",
    "x",
    "not a cursor",
    encodeCursor(at, ID) + "=",
    encodeCursor(at, ID).slice(1),
    encoded("text"),
    encoded([]),
    encoded([at.toISOString()]),
    encoded([at.toISOString(), ID, "more"]),
    encoded([1, ID]),
    encoded(["2026-03-04", ID]),
    encoded(["2026-03-04T05:06:07Z", ID]),
    encoded(["2026-02-30T05:06:07.089Z", ID]),
    encoded([at.toISOString(), "not-an-id"]),
    encoded([at.toISOString(), ID.toUpperCase()]),
    encoded({ 0: at.toISOString(), 1: ID }),
  ])
    assert.equal(decodeCursor(text), null, JSON.stringify(text));
});
