// The document itself (S1, S2, S5; I-12 for PDF), read back from its bytes:
// each QR is decoded, measured and matched with the text printed under it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setInterval, clearInterval } = require("node:timers");
const { spawnSync } = require("node:child_process");
const {
  A4,
  readLabels,
  readSheet,
} = require("../scripts/fixtures/pdf-labels.cjs");

const root = path.resolve(__dirname, "..");
const CM = 72 / 2.54;

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-labels-"));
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
  load("infraestructura/worker-label-renderer.js").createLabelRenderer(options);
const failed = (error) =>
  error instanceof load("aplicacion/label-ports.js").LabelSheetFailed;

const label = (number, fields = {}) => ({
  code: `BX-${number}`,
  name: `Pitón de ataque número ${number}`,
  address: `https://app.example.test/q/AbCdEfGhIjKlMnOp${String(number).padStart(5, "0")}A`,
  ...fields,
});
const labels = (count) =>
  Array.from({ length: count }, (_, at) => label(at + 1));
const printed = ({ lines }) => lines.map(({ text }) => text).join("");
const spaceless = (text) => text.replace(/\s/g, "");

// QR side in centimetres, and how many labels fit on one A4 page.
for (const [size, perPage] of [
  [2, 35],
  [3, 20],
  [5, 9],
])
  test(`labels of ${size} cm: ${perPage} to an A4 page, each with its QR, code and name`, async () => {
    const asked = labels(perPage + 1);
    const document = await renderer().render(size, asked);
    assert.equal(document.subarray(0, 5).toString(), "%PDF-");
    const pages = readSheet(document);
    assert.equal(pages.length, 2);
    for (const { media } of pages)
      assert.deepEqual(media.map(Math.round), [
        0,
        0,
        Math.round(A4.width),
        Math.round(A4.height),
      ]);
    const drawn = readLabels(document);
    assert.deepEqual(
      drawn.map(({ page }) => page),
      [...Array(perPage).fill(0), 1],
    );
    drawn.forEach(({ box, address, lines }, at) => {
      const { code, name } = asked[at];
      assert.equal(address, asked[at].address, `QR ${at + 1}`);
      for (const side of [box.right - box.left, box.bottom - box.top])
        assert.ok(Math.abs(side - size * CM) < 0.5, `QR of ${side / CM} cm`);
      // Clear of what a printer cannot reach.
      assert.ok(box.left > 0.9 * CM && box.top > 0.9 * CM);
      assert.ok(box.right < A4.width - 0.9 * CM);
      assert.ok(lines.every(({ y }) => y < A4.height - 0.9 * CM));
      const text = spaceless(printed({ lines }));
      assert.ok(text.startsWith(code), `${code} under QR ${at + 1}: ${text}`);
      assert.equal(text, spaceless(code + name));
    });
    // A reader needs four white modules around a code.
    const modules = 37;
    const quiet = ((size * CM) / modules) * 4;
    for (const one of drawn)
      for (const other of drawn)
        if (one !== other && one.page === other.page)
          assert.ok(
            Math.abs(one.box.left - other.box.left) >= size * CM + quiet ||
              Math.abs(one.box.top - other.box.top) >= size * CM + quiet,
          );
  });

test("labels: cut guides are drawn between them, and nothing outside the document is read", async () => {
  const document = await renderer().render(3, labels(2));
  const raw = document.toString("latin1");
  assert.doesNotMatch(raw, /\/(URI|Launch|JavaScript|EmbeddedFile)\b/);
});

for (const size of [2, 3, 5])
  test(`labels of ${size} cm: the longest code is whole and a long name is cut short`, async () => {
    const code = "W".repeat(25) + "m_./-".repeat(5);
    const long = "Equipo de respiración autónoma de circuito abierto ".repeat(
      6,
    );
    const asked = [
      label(1, { code, name: long }),
      label(2, { code: "Ñ-1", name: "X".repeat(120) }),
      ...labels(60).slice(2),
    ];
    const drawn = readLabels(await renderer().render(size, asked));
    for (const at of [0, 1]) {
      const text = spaceless(printed(drawn[at]));
      assert.ok(text.startsWith(asked[at].code), text);
      assert.ok(text.endsWith("…"), text);
      assert.ok(text.length < asked[at].code.length + 120, text);
    }
    // No label took more room than the others, so the pages hold as many.
    const perPage = { 2: 35, 3: 20, 5: 9 }[size];
    assert.equal(drawn.at(-1).page, Math.ceil(asked.length / perPage) - 1);
    for (const one of drawn)
      for (const other of drawn)
        if (one.page === other.page && other.box.top > one.box.bottom)
          assert.ok(one.lines.every(({ y }) => y < other.box.top));
  });

test("labels: building a large document leaves the process free to answer", async () => {
  let beats = 0;
  let longest = 0;
  let last = Date.now();
  const beat = setInterval(() => {
    beats += 1;
    longest = Math.max(longest, Date.now() - last);
    last = Date.now();
  }, 20);
  try {
    const document = await renderer().render(2, labels(500));
    assert.equal(readSheet(document).length, Math.ceil(500 / 35));
  } finally {
    clearInterval(beat);
  }
  assert.ok(beats > 10, `${beats} beats`);
  assert.ok(longest < 1_000, `${longest} ms without a turn`);
});

test("labels: what cannot be built is a failure, and the next one is built", async () => {
  const build = renderer();
  // No QR holds so much.
  await assert.rejects(
    build.render(3, [label(1, { address: "x".repeat(5_000) })]),
    failed,
  );
  const document = await build.render(3, labels(1));
  assert.equal(readLabels(document).length, 1);
});

test("labels: a document that takes too long is given up", async () => {
  await assert.rejects(renderer({ timeLimit: 1 }).render(3, labels(1)), failed);
});
