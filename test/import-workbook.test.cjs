// The files themselves: the template, how the first sheet is read, and what a
// hostile file cannot do. The API is compiled, as the reader runs from a file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Buffer } = require("node:buffer");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");
const {
  HEADERS,
  parts,
  row,
  text,
  workbook,
  zip,
} = require("../scripts/fixtures/import-files.cjs");

const root = path.resolve(__dirname, "..");
const api = createRequire(path.join(root, "apps/api/package.json"));
const writeExcelFile = api("write-excel-file/node").default;
const readXlsxFile = api("read-excel-file/node").default;

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-workbooks-"));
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

const load = (file) => require(path.join(scratch, "modules/importacion", file));
const workbooks = (options) =>
  load("infraestructura/process-workbooks.js").createWorkbooks(options);
const read = (file, options) => workbooks(options).read(file);
const refused = (reason, columns) => (error) => {
  assert.ok(
    error instanceof load("dominio/sheet.js").FileRefused,
    String(error?.stack),
  );
  assert.deepEqual(
    [error.reason, error.columns],
    [reason, columns],
    `${error.reason} ${error.columns}`,
  );
  return true;
};
/** A file written by the writing library, from its rows. */
const written = (rows) => writeExcelFile(rows).toBuffer();
const NEEDED = ["codigo", "nombre", "categoria", "estado"];
const ONE = ["BX-01", "Hacha", "Herramientas", "OPERATIVO"];

test("the template is one sheet with the fifteen headers and nothing else", async () => {
  const sheets = await readXlsxFile(await workbooks().template());
  assert.equal(sheets.length, 1);
  assert.deepEqual(sheets[0].data, [[...load("dominio/sheet.js").COLUMNS]]);
});

test("the first sheet is read by its headers, with the number of each row", async () => {
  const file = await writeExcelFile([
    {
      sheet: "Inventario",
      data: [
        [" CODIGO ", "Nombre", "estado", "categoria", "costo_clp", "marca"],
        [" BX-01 ", "Hacha", "OPERATIVO", "Herramientas", 1500, null],
        [null, null, null, null, null, null],
        [1001, "Pitón", "OPERATIVO", "Herramientas", "2000", "Elkhart"],
      ],
    },
    { sheet: "Otra", data: [["lo que sea"]] },
  ]).toBuffer();
  assert.deepEqual(await read(file), [
    {
      row: 2,
      cells: {
        codigo: "BX-01",
        nombre: "Hacha",
        estado: "OPERATIVO",
        categoria: "Herramientas",
        costo_clp: 1500,
        marca: null,
      },
    },
    {
      row: 4,
      cells: {
        codigo: 1001,
        nombre: "Pitón",
        estado: "OPERATIVO",
        categoria: "Herramientas",
        costo_clp: "2000",
        marca: "Elkhart",
      },
    },
  ]);
});

test("a date cell is read as a date, and the template can be filled and read back", async () => {
  const date = new Date("2020-03-01T00:00:00.000Z");
  const file = await written([
    [...NEEDED, "fecha_adquisicion"],
    [...ONE, { value: date, type: Date, format: "dd/mm/yyyy" }],
  ]);
  const [{ cells }] = await read(file);
  assert.equal(
    new Date(cells.fecha_adquisicion).toISOString(),
    date.toISOString(),
  );
});

test("a formula is not evaluated: its stored result is read", async () => {
  const file = workbook(
    HEADERS +
      row(
        2,
        // The stored result says another thing than the formula would.
        '<c r="A2" t="str"><f>"CALCULADO"</f><v>GUARDADO</v></c>',
        // A formula whose result is empty text is an empty cell.
        '<c r="B2" t="str"><f>""</f><v></v></c>',
        '<c r="C2"><f>1+1</f><v>7</v></c>',
        text("D2", "OPERATIVO"),
      ),
  );
  assert.deepEqual(await read(file), [
    {
      row: 2,
      cells: {
        codigo: "GUARDADO",
        nombre: null,
        categoria: 7,
        estado: "OPERATIVO",
      },
    },
  ]);
});

const NAMED = [
  "codigo",
  "nombre",
  "categoria",
  "estado",
  "ubicacion",
  "marca",
  "asignado_a_rut",
];
const NAMED_HEADERS = row(
  1,
  ...NAMED.map((name, at) => text(`${"ABCDEFG"[at]}1`, name)),
);
/** A cell whose formula failed, such as a lookup that found nothing. */
const failed = (ref) => `<c r="${ref}" t="e"><f>NA()</f><v>#N/A</v></c>`;
const complete = (...more) =>
  row(
    2,
    text("A2", "BX-01"),
    text("B2", "Hacha"),
    text("C2", "Herramientas"),
    text("D2", "OPERATIVO"),
    text("E2", "Bodega"),
    ...more,
  );
const errorsOf = (read) =>
  read.map((one) =>
    load("dominio/row.js")
      .readRow(one)
      .errors.map(({ column, reason }) => [column, reason]),
  );

test("a cell holding a formula error is not read as an empty one", async () => {
  const file = workbook(
    NAMED_HEADERS +
      complete(failed("F2"), failed("G2")) +
      row(3, failed("A3"), failed("B3")),
  );
  const rows = await read(file);
  assert.deepEqual(errorsOf(rows)[0], [
    ["marca", "invalid"],
    ["asignado_a_rut", "invalid"],
  ]);
  // A row of nothing but errors is not a blank row.
  assert.equal(rows[1]?.row, 3);
});

test("a cell with no value to read is invalid, however it is written", async () => {
  for (const [name, cell] of [
    ["an error without its formula", '<c r="F2" t="e"><v>#REF!</v></c>'],
    ["an error without its code", '<c r="F2" t="e"/>'],
    ["a number never calculated", '<c r="F2"><f>1+1</f></c>'],
    ["a number left empty", '<c r="F2"><f>1+1</f><v></v></c>'],
    ["a text never calculated", '<c r="F2" t="str"><f>"x"</f></c>'],
    ["a boolean never calculated", '<c r="F2" t="b"><f>TRUE()</f><v/></c>'],
    ["a shared formula", '<c r="F2"><f t="shared" si="0"/></c>'],
    ["single quotes", "<c r='F2' t = 'e'><v>#N/A</v></c>"],
    ["a prefix", '<x:c r="F2" t="e"><x:v>#N/A</x:v></x:c>'],
  ]) {
    const rows = await read(workbook(NAMED_HEADERS + complete(cell)));
    assert.deepEqual(errorsOf(rows), [[["marca", "invalid"]]], name);
  }
  // What only looks like such a cell is left as it is.
  for (const [name, cells] of [
    ["in a comment", `<!-- ${failed("F2")} -->`],
    ["as the text of a cell", text("F2", '&lt;c t="e"&gt;')],
    ["in a CDATA section", '<c r="F2" t="str"><v><![CDATA[<f/>]]></v></c>'],
    ["a formula with a result of 0", '<c r="F2"><f>0</f><v>0</v></c>'],
  ]) {
    const [{ cells: found }] = await read(
      workbook(NAMED_HEADERS + complete(cells)),
    );
    assert.notEqual(found.marca, "\u0000", name);
  }
});

test("a header with no value to read is not ignored", async () => {
  for (const cell of [failed("E1"), '<c r="E1" t="str"><f>"x"</f></c>']) {
    // With nothing under it, a blank header would be left out without a word.
    await assert.rejects(
      read(workbook(HEADERS.replace("</row>", `${cell}</row>`) + complete())),
      refused("unknown_columns", ["E"]),
    );
    await assert.rejects(
      read(workbook(HEADERS.replace("</row>", `${cell}</row>`) + row(2))),
      refused("unknown_columns", ["E"]),
    );
  }
});

test("looking for cells with no value takes work in proportion to the file", async () => {
  const many = Array.from(
    { length: 100_000 },
    (_, at) => `<row r="${at + 2}"><c r="A${at + 2}" t="e"/></row>`,
  ).join("");
  await assert.rejects(
    read(workbook(HEADERS + many)),
    refused("too_many_rows"),
  );
  // Neither tags nor quotes that never close are read again and again.
  for (const open of ["<c ", '<c r="', "<!-- ", "<![CDATA[", "<<"])
    await assert.rejects(
      read(workbook(HEADERS + open.repeat(400_000))),
      refused("unreadable"),
      open,
    );
});

test("a file that cannot be taken is refused with its reason", async () => {
  const good = workbook(HEADERS + row(2, text("A2", "BX-01")));
  for (const [name, file] of [
    ["text", Buffer.from("codigo,nombre\nBX-01,Hacha\n")],
    ["nothing", Buffer.alloc(0)],
    ["cut short", good.subarray(0, good.length - 30)],
    ["no workbook", zip({ "xl/other.xml": "<a/>" })],
    ["no xml", zip({ "photo.png": "x" })],
    ["broken xml", zip({ ...parts(""), "xl/workbook.xml": "<workbook" })],
    ["encrypted", workbook(HEADERS, {}, { flags: 1 })],
    ["cell without reference", workbook(`<row><c><v>1</v></c></row>`)],
  ])
    await assert.rejects(read(file), refused("unreadable"), name);

  for (const [rows, reason, columns] of [
    [[["codigo"]], "missing_columns", ["nombre", "categoria", "estado"]],
    [[[...NEEDED, "Color"], ONE], "unknown_columns", ["Color"]],
    [[[...NEEDED, "CODIGO"], ONE], "repeated_columns", ["codigo"]],
    [[NEEDED], "empty"],
    [[NEEDED, ...Array.from({ length: 1001 }, () => ONE)], "too_many_rows"],
  ])
    await assert.rejects(
      read(await written(rows)),
      refused(reason, columns),
      reason,
    );
  const most = await read(
    await written([NEEDED, ...Array.from({ length: 1000 }, () => ONE)]),
  );
  assert.equal(most.length, 1000);
});

const MEGABYTE = 1024 * 1024;

test("what a file expands to is bounded, whatever it declares", async () => {
  const filler = " ".repeat(30 * MEGABYTE);
  const bomb = workbook(HEADERS + filler);
  assert.ok(bomb.length < 100_000, String(bomb.length));
  await assert.rejects(read(bomb), refused("expands_too_much"));
  // The limit is of all the parts together, not of each one.
  const spread = workbook(HEADERS, {
    "xl/a.xml": " ".repeat(8 * MEGABYTE),
    "xl/b.xml": " ".repeat(8 * MEGABYTE),
    "xl/c.xml": " ".repeat(8 * MEGABYTE),
  });
  await assert.rejects(read(spread), refused("expands_too_much"));
  await assert.rejects(
    read(
      workbook(
        HEADERS,
        { "xl/a.xml": "x".repeat(21 * MEGABYTE) },
        {
          stored: true,
        },
      ),
    ),
    refused("expands_too_much"),
  );
  // A part that says it is enormous is not given that much memory.
  const lying = workbook(
    HEADERS + row(2, text("A2", "BX-01")),
    {},
    { declared: { "xl/worksheets/sheet1.xml": 0xfffffffe } },
  );
  const [{ cells }] = await read(lying);
  assert.equal(cells.codigo, "BX-01");
  // What is not XML is never expanded.
  const [other] = await read(
    workbook(HEADERS + row(2, text("A2", "BX-02")), {
      "xl/media/image1.png": " ".repeat(30 * MEGABYTE),
    }),
  );
  assert.equal(other.cells.codigo, "BX-02");
});

/**
 * Read files that use up the reader's memory, from a process of its own that
 * keeps no core dumps, which the reader inherits: running out of memory may
 * abort the reader, and a run of the tests should not leave a dump behind.
 * Answers the reason of each refusal, and how often the asking thread beat.
 */
function readApart(files) {
  const names = Object.entries(files).map(([name, content], at) => {
    const file = path.join(scratch, `hostile-${at}.xlsx`);
    fs.writeFileSync(file, content);
    return [name, file];
  });
  const script = `
    const fs = require("node:fs");
    const { createWorkbooks } = require(${JSON.stringify(path.join(scratch, "modules/importacion/infraestructura/process-workbooks.js"))});
    (async () => {
      let beats = 0;
      const beat = setInterval(() => (beats += 1), 20);
      const outcomes = {};
      for (const [name, file] of ${JSON.stringify(names)})
        outcomes[name] = await createWorkbooks()
          .read(fs.readFileSync(file))
          .then(() => "read", (error) => error.reason ?? error.message);
      clearInterval(beat);
      process.stdout.write(JSON.stringify({ outcomes, beats }));
    })();`;
  const command = [process.execPath, "-e", script];
  const child =
    process.platform === "win32"
      ? spawnSync(command[0], command.slice(1), { encoding: "utf8" })
      : spawnSync(
          "/bin/sh",
          ["-c", 'ulimit -c 0; exec "$0" "$@"', ...command],
          {
            encoding: "utf8",
            timeout: 120_000,
          },
        );
  assert.equal(child.status, 0, `${child.signal} ${child.stderr}`);
  return JSON.parse(child.stdout);
}

test("a sheet that points impossibly far ends in a refusal, and the API goes on", () => {
  // Millions of elements: reading them takes a thread to the edge of its
  // memory, where ending it aborts the whole process it belongs to.
  const crowded = workbook(HEADERS, {
    "xl/styles.xml": `<styleSheet><cellXfs>${"<xf/>".repeat(3_900_000)}</cellXfs></styleSheet>`,
  });
  const far = {
    "far row": workbook(HEADERS + row(900_000_000, text("A900000000", "x"))),
    "far column": workbook(HEADERS + row(2, text("ZZZZZZZ2", "x"))),
    "far both": workbook(
      HEADERS +
        row(2, text("XFD2", "x")) +
        row(1_000_000, text("A1000000", "x")),
    ),
  };
  const { outcomes, beats } = readApart({
    ...far,
    crowded,
    "crowded again": crowded,
  });
  for (const name of Object.keys(far))
    assert.ok(
      ["expands_too_much", "unreadable"].includes(outcomes[name]),
      `${name}: ${outcomes[name]}`,
    );
  for (const name of ["crowded", "crowded again"])
    assert.ok(
      ["empty", "expands_too_much", "unreadable"].includes(outcomes[name]),
      `${name}: ${outcomes[name]}`,
    );
  assert.ok(beats > 0, "the asking thread was held");
});

test("entities a file declares are not expanded", async () => {
  const entities = [
    '<!ENTITY a "0123456789">',
    ...["b", "c", "d", "e", "f", "g", "h", "i"].map((name, at) => {
      const previous = "abcdefgh"[at];
      return `<!ENTITY ${name} "${`&${previous};`.repeat(10)}">`;
    }),
  ].join("");
  const sheet = parts(HEADERS + row(2, text("A2", "&i;")))[
    "xl/worksheets/sheet1.xml"
  ].replace("?>", `?><!DOCTYPE worksheet [${entities}]>`);
  const file = workbook("", { "xl/worksheets/sheet1.xml": sheet });
  const outcome = await read(file).catch((error) => error);
  if (Array.isArray(outcome))
    assert.ok(String(outcome[0].cells.codigo).length < 10);
  else refused("unreadable")(outcome);
});

test("reading is given up when it takes too long", async () => {
  const file = await written([NEEDED, ONE]);
  await assert.rejects(read(file, { timeLimit: 1 }), refused("unreadable"));
});

test("a very long text is cut where it is already too long to be a value", async () => {
  const [{ cells }] = await read(
    await written([NEEDED, ["x".repeat(30_000), "a", "b", "c"]]),
  );
  assert.equal(cells.codigo.length, 2001);
});

test("the reader sees nothing of the environment of the API", async () => {
  // Its only way in is the file: it starts with an empty environment.
  const source = fs.readFileSync(
    path.join(
      root,
      "apps/api/src/modules/importacion/infraestructura/process-workbooks.ts",
    ),
    "utf8",
  );
  assert.match(source, /env: \{\},/);
  assert.match(source, /stdio: \["ignore", "ignore", "ignore", "ipc"\]/);
});

test("a text written is read back, whatever it says", async () => {
  // What every JavaScript object already has a property called.
  const names = ["constructor", "toString", "valueOf", "__proto__", "=1+1"];
  const file = await workbooks().write([names, names]);
  const [{ data }] = await readXlsxFile(file);
  assert.deepEqual(data, [names, names]);
});
