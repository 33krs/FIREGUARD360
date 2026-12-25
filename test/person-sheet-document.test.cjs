// The sheet of what a person holds (S3, S6.5; I-12 for PDF), read back from the
// bytes of the document.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { A4, readSheet } = require("../scripts/fixtures/pdf-labels.cjs");

const root = path.resolve(__dirname, "..");

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-sheet-"));
  const compile = spawnSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "-p",
      path.join(root, "apps/api/tsconfig.json"),
      "--outDir",
      scratch,
    ],
    { encoding: "utf8" },
  );
  assert.ifError(compile.error);
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
});
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const load = (file) => require(path.join(scratch, "modules/reportes", file));
const renderer = (options) =>
  load(
    "infraestructura/worker-person-sheet-renderer.js",
  ).createPersonSheetRenderer(options);
const failed = (error) =>
  error instanceof load("aplicacion/person-sheet-ports.js").PersonSheetFailed;

const held = (number, fields = {}) => ({
  code: `BX-${number}`,
  name: `Pitón de ataque número ${number}`,
  since: "2026-03-05",
  dueOn: null,
  ...fields,
});
const sheet = (assets) => ({
  organization: "Primera Compañía de Ñuñoa",
  person: { name: "Ana Pérez", rut: "12345678-5" },
  day: "2026-12-25",
  assets,
});
const spaceless = (text) => text.replace(/\s/g, "");
const said = (pages) =>
  spaceless(
    pages.flatMap(({ texts }) => texts.map(({ text }) => text)).join(""),
  );
const times = (whole, part) => whole.split(spaceless(part)).length - 1;

test("person sheet: who, what they hold, since when, and where to sign", async () => {
  const document = await renderer().render(
    sheet([held(1), held(2, { dueOn: "2027-01-31" })]),
  );
  assert.equal(document.subarray(0, 5).toString(), "%PDF-");
  const pages = readSheet(document);
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].media.map(Math.round), [
    0,
    0,
    Math.round(A4.width),
    Math.round(A4.height),
  ]);
  const text = said(pages);
  for (const part of [
    "Hoja de cargo",
    "Primera Compañía de Ñuñoa",
    "Ana Pérez",
    "12.345.678-5",
    "25/12/2026",
    "BX-1",
    "Pitón de ataque número 1",
    "05/03/2026",
    "BX-2",
    "31/01/2027",
    "Firma de Ana Pérez",
    "Firma del Encargado de Material",
  ])
    assert.ok(text.includes(spaceless(part)), `${part} in ${text}`);
  assert.doesNotMatch(
    document.toString("latin1"),
    /\/(URI|Launch|JavaScript|EmbeddedFile)\b/,
  );
});

test("person sheet: a person who holds nothing gets a sheet that says so", async () => {
  const text = said(readSheet(await renderer().render(sheet([]))));
  assert.ok(text.includes(spaceless("No tiene material asignado.")), text);
});

test("person sheet: many assets go on as many pages, each with the headings, signed once at the end", async () => {
  const assets = Array.from({ length: 120 }, (_, at) => held(at + 1));
  const pages = readSheet(await renderer().render(sheet(assets)));
  assert.ok(pages.length > 2, `${pages.length} pages`);
  for (const page of pages) {
    assert.ok(said([page]).includes("Código"), "headings on each page");
    for (const { x, y } of page.texts) {
      assert.ok(x > 30 && x < A4.width - 30, `x ${x}`);
      assert.ok(y > 20 && y < A4.height - 20, `y ${y}`);
    }
  }
  const text = said(pages);
  for (const { name } of assets)
    assert.ok(text.includes(spaceless(name)), name);
  assert.equal(times(text, "Firma de Ana Pérez"), 1);
  assert.ok(said([pages.at(-1)]).includes(spaceless("Firma de Ana Pérez")));
});

test("person sheet: the longest code and name are whole and stay on the page", async () => {
  const code = "W".repeat(50);
  const name = "X".repeat(120);
  const pages = readSheet(
    await renderer().render(sheet([held(1, { code, name })])),
  );
  const text = said(pages);
  assert.ok(text.includes(code), text);
  assert.ok(text.includes(name), text);
  // Neither fits its column in one line, so both are broken into several.
  for (const letter of ["W", "X"]) {
    const lines = pages[0].texts.filter(({ text }) =>
      new RegExp(`^${letter}+$`).test(text),
    );
    assert.ok(lines.length > 1, `${letter}: ${lines.length} lines`);
  }
});

test("person sheet: a long one-word name keeps both signatures on the page", async () => {
  const [page] = readSheet(
    await renderer().render({
      ...sheet([held(1)]),
      person: { name: "m".repeat(40), rut: "12345678-5" },
    }),
  );
  for (const { x, text } of page.texts)
    assert.ok(x > 30 && x < A4.width - 30, `x ${x}: ${text}`);
  const signing = page.texts.filter(({ text }) => /^m+$/.test(text));
  // Broken into lines within its half of the page, under its own line to sign.
  assert.ok(signing.length > 1, `${signing.length} lines`);
});

test("person sheet: the page to be signed says how much it is signed for", async () => {
  for (const count of [1, 30, 66]) {
    const pages = readSheet(
      await renderer().render(
        sheet(Array.from({ length: count }, (_, at) => held(at + 1))),
      ),
    );
    const signed = said([pages.at(-1)]);
    assert.ok(signed.includes(spaceless("Firma de Ana Pérez")), signed);
    assert.ok(
      signed.includes(spaceless(`Total de activos: ${count}`)),
      `${count}: ${signed}`,
    );
  }
});

test("person sheet: one that takes too long is given up", async () => {
  await assert.rejects(renderer({ timeLimit: 1 }).render(sheet([])), failed);
});
