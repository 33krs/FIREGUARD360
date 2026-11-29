const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const shared = () => load("common/display-name.ts");

const accepts = (cases) => {
  const { displayName } = shared();
  for (const [typed, stored] of cases)
    assert.equal(displayName(typed), stored, JSON.stringify(typed));
};
const refuses = (names) => {
  const { displayName } = shared();
  for (const name of names)
    assert.equal(displayName(name), null, JSON.stringify(name));
};

test("a name is stored composed, trimmed and with single spaces", () => {
  accepts([
    ["Carro bomba", "Carro bomba"],
    ["  Carro   bomba ", "Carro bomba"],
    // Non-breaking and other spaces are spaces too.
    ["Sala  de  máquinas", "Sala de máquinas"],
    ["Sala norte", "Sala norte"],
    ["Sala sur", "Sala sur"],
    // At the ends, whatever whitespace there is goes away.
    ["\n Casco \t", "Casco"],
    ["Pitón", "Pitón"],
  ]);
});

test("a name has 1 to 100 characters, counted once composed", () => {
  accepts(
    ["a", "a".repeat(100), "\u{1F692}".repeat(100)].map((name) => [name, name]),
  );
  accepts([
    ["é".repeat(100), "é".repeat(100)],
    // Only the one space that stays is counted.
    [`a${" ".repeat(200)}b`, "a b"],
    [`  ${"a".repeat(100)}  `, "a".repeat(100)],
  ]);
  refuses(["a".repeat(101), "é".repeat(101), "\u{1F692}".repeat(101)]);
});

test("a name is one line, without control characters or lone surrogates", () => {
  refuses([
    "two\nlines",
    "carriage\rreturn",
    "a\ttab",
    "a \t tab between spaces",
    "line separator",
    "paragraph separator",
    "nul\u0000character",
    "c1\u0085control",
    "\ud800",
    "a\udc00",
    // Half of an emoji, as cutting a string by code units leaves it.
    "Casa \u{1F692}".slice(0, 6),
    "\ude92\ud83d reversed",
  ]);
  accepts([["Casa \u{1F692}", "Casa \u{1F692}"]]);
});

test("a name needs something that can be seen", () => {
  refuses([
    "",
    "   ",
    " ",
    "​",
    "​ ​",
    "⁠﻿​",
    "‍",
    "️",
    // A letter that is drawn as nothing, and an accent with nothing under it.
    "ㅤ",
    "́",
  ]);
  // Joined emoji keep their joiners.
  accepts(
    ["\u{1F468}‍\u{1F692}", "\u{1F3F3}️‍\u{1F308}", "-", "7"].map((name) => [
      name,
      name,
    ]),
  );
});

test("names that differ in case or composition share a key", () => {
  const { displayName, displayNameKey } = shared();
  const key = (name) => displayNameKey(displayName(name));
  assert.equal(key("ERA"), "era");
  assert.equal(key("MÁSCARA"), key("Máscara"));
  assert.equal(key("Pitón"), key("PITÓN"));
  // Only the lower case of this letter has a composed form.
  assert.equal(key("T̈"), key("ẗ"));
  assert.equal(key("Sala  Norte"), key("sala norte"));
  assert.notEqual(key("Piton"), key("Pitón"));
});

test("the migration seeds the starting list with the keys of this rule", () => {
  const { displayName, displayNameKey } = shared();
  const { STARTING_CATEGORIES } = load(
    "modules/inventario/dominio/category.ts",
    {
      "../../../common/display-name": shared(),
    },
  );
  const migration = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/prisma/migrations/9a_inventory_categories_places/migration.sql",
    ),
    "utf8",
  );
  const seeded = [
    ...migration.matchAll(
      /\('(MaterialMayor|MaterialMenor|EppEra)'(?:::"AssetGroup")?, '([^']+)'\)/g,
    ),
  ].map(([, group, name]) => ({ group, name }));
  assert.deepEqual(seeded, plain(STARTING_CATEGORIES));
  assert.match(migration, /lower\(c\."name"\)/);
  for (const { name } of seeded) {
    assert.equal(displayName(name), name);
    // What `lower` does in any locale: at least the ASCII capitals.
    assert.equal(
      name.replace(/[A-Z]/g, (letter) => letter.toLowerCase()),
      displayNameKey(name),
    );
  }
});
