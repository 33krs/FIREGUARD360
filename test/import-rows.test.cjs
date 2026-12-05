// How a sheet is read into rows, before anything is looked up: the columns of
// the template, what makes a whole file impossible to take, and how each cell
// is read (S2, S4.4 to S4.6 of the import).
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const shared = {
  "../../../common/display-name": load("common/display-name.ts"),
  "../../../common/chilean-rut": load("common/chilean-rut.ts"),
};
const DOMAIN = "modules/importacion/dominio";
const sheet = load(`${DOMAIN}/sheet.ts`);
const rows = load(`${DOMAIN}/row.ts`, { ...shared, "./sheet": sheet });

const COLUMNS = [
  "codigo",
  "nombre",
  "categoria",
  "ubicacion",
  "marca",
  "modelo",
  "numero_serie",
  "estado",
  "fecha_adquisicion",
  "costo_clp",
  "vida_util_meses",
  "valor_residual_clp",
  "fecha_vencimiento",
  "asignado_a_rut",
  "contenedor_codigo",
];
const REQUIRED = ["codigo", "nombre", "categoria", "estado"];
const row = ["BX-1", "Pitón", "Pitón", "OPERATIVO"];

/** What `readSheetRows` refused the file with. */
function refusal(matrix) {
  try {
    sheet.readSheetRows(matrix);
  } catch (error) {
    assert.ok(error instanceof sheet.FileRefused, String(error));
    return plain({
      reason: error.reason,
      ...(error.columns && { columns: error.columns }),
    });
  }
  assert.fail("the file was taken");
}

/** The row read from these cells, by column. */
const read = (cells) => plain(rows.readRow({ row: 7, cells }));
const full = {
  codigo: "B1-ERA-01",
  nombre: "Cilindro ERA Scott 4500 PSI",
  categoria: "ERA",
  ubicacion: "Cuartel Central > Sala de Máquinas > Estante 3",
  estado: "OPERATIVO",
};
const errorsOf = (cells) =>
  read({ ...full, ...cells }).errors.map(({ column, reason }) => [
    column,
    reason,
  ]);

test("the template has the 15 columns of the plan, in its order", () => {
  assert.deepEqual(plain(sheet.COLUMNS), COLUMNS);
  assert.equal(sheet.MAX_ROWS, 1_000);
  assert.equal(sheet.MAX_FILE_BYTES, 2 * 1024 * 1024);
});

test("headers match ignoring case and spaces, in any order, and only four must be there", () => {
  assert.deepEqual(
    plain(
      sheet.readSheetRows([
        [" Estado ", "CATEGORIA", "Nombre", "codigo\n"],
        ["OPERATIVO", "ERA", "Cilindro", "B-1"],
      ]),
    ),
    [
      {
        row: 2,
        cells: {
          estado: "OPERATIVO",
          categoria: "ERA",
          nombre: "Cilindro",
          codigo: "B-1",
        },
      },
    ],
  );
  const [whole] = sheet.readSheetRows([
    [...COLUMNS].reverse(),
    [...COLUMNS].reverse(),
  ]);
  assert.deepEqual(
    plain(whole.cells),
    Object.fromEntries(COLUMNS.map((column) => [column, column])),
  );
});

test("blank rows are skipped and the others keep their number in the sheet", () => {
  const read = sheet.readSheetRows([
    REQUIRED,
    [null, null, null, null],
    row,
    [],
    ["  ", "", null],
    row,
    [],
  ]);
  assert.deepEqual(plain(read.map(({ row }) => row)), [3, 6]);
});

test("a file with nothing to import is empty", () => {
  for (const matrix of [
    [],
    [[]],
    [[null, " "], []],
    [REQUIRED],
    [REQUIRED, [null, " "], []],
  ])
    assert.deepEqual(refusal(matrix), { reason: "empty" });
});

test("a file without a required column is refused, naming those missing", () => {
  assert.deepEqual(refusal([["nombre", "marca", "estado"], ["x"]]), {
    reason: "missing_columns",
    columns: ["codigo", "categoria"],
  });
  // The headers are row 1: nothing is looked for further down.
  assert.deepEqual(refusal([[], REQUIRED, row]), {
    reason: "missing_columns",
    columns: REQUIRED,
  });
});

test("a column that is not of the template is refused, as it was written", () => {
  assert.deepEqual(
    refusal([[...REQUIRED, "Categoría", " color ", 5], [...row]]),
    { reason: "unknown_columns", columns: ["Categoría", "color", "5"] },
  );
  // Values under no header would be lost without a word.
  assert.deepEqual(
    refusal([[...REQUIRED, null, "marca"], row, [...row, "rojo", "Scott"]]),
    { reason: "unknown_columns", columns: ["E"] },
  );
  // A column with neither is nothing.
  assert.equal(
    sheet.readSheetRows([[...REQUIRED, null, "marca"], row]).length,
    1,
  );
  // What is listed is bounded, whatever the file holds.
  const many = Array.from({ length: 40 }, (_, at) => `x${at}`.padEnd(300, "y"));
  const { columns } = refusal([[...REQUIRED, ...many], row]);
  assert.equal(columns.length, 20);
  assert.ok(columns.every((column) => column.length === 100));
});

test("a column written twice is refused, naming it once", () => {
  assert.deepEqual(
    refusal([[...REQUIRED, "marca", " CODIGO", "Marca", "marca"], row]),
    { reason: "repeated_columns", columns: ["codigo", "marca"] },
  );
});

test("up to 1000 rows are taken, not counting blank ones", () => {
  const matrix = [REQUIRED, ...Array(1000).fill(row), [], [null]];
  assert.equal(sheet.readSheetRows(matrix).length, 1000);
  assert.deepEqual(refusal([...matrix, row]), { reason: "too_many_rows" });
});

test("a row is read as a creation receives it", () => {
  assert.deepEqual(
    read({
      ...full,
      codigo: " B1-ERA-01 ",
      marca: "Scott",
      modelo: "Air-Pak 75",
      numero_serie: "SN-883920194-A",
      fecha_adquisicion: "15/03/2023",
      costo_clp: 1850000,
      vida_util_meses: "180",
      valor_residual_clp: "0",
      fecha_vencimiento: new Date("2038-03-15T00:00:00.000Z"),
      asignado_a_rut: "12.345.678-5",
    }),
    {
      row: 7,
      errors: [],
      fields: {
        code: "B1-ERA-01",
        name: "Cilindro ERA Scott 4500 PSI",
        state: "OPERATIVO",
        brand: "Scott",
        model: "Air-Pak 75",
        serialNumber: "SN-883920194-A",
        acquisitionDate: "2023-03-15",
        cost: 1850000,
        usefulLifeMonths: 180,
        residualValue: 0,
        expiryDate: "2038-03-15",
      },
      category: "era",
      place: ["cuartel central", "sala de máquinas", "estante 3"],
      cart: null,
      rut: "12345678-5",
      inCart: false,
      assigned: true,
    },
  );
  // What is left blank is not sent, so a creation fills it in.
  assert.deepEqual(
    read({ ...full, ubicacion: " ", contenedor_codigo: "B-1" }),
    {
      row: 7,
      errors: [],
      fields: {
        code: "B1-ERA-01",
        name: "Cilindro ERA Scott 4500 PSI",
        state: "OPERATIVO",
      },
      category: "era",
      place: null,
      cart: "B-1",
      rut: null,
      inCart: true,
      assigned: false,
    },
  );
});

test("a number where text goes is read as it is written, if it is whole", () => {
  const { fields, cart } = read({
    ...full,
    codigo: 1001,
    numero_serie: 883920194,
    ubicacion: null,
    contenedor_codigo: 7,
  });
  assert.equal(fields.code, "1001");
  assert.equal(fields.serialNumber, "883920194");
  assert.equal(cart, "7");
  for (const cell of [1.5, 2 ** 60, true, new Date()])
    assert.deepEqual(errorsOf({ nombre: cell }), [["nombre", "invalid"]]);
  assert.deepEqual(errorsOf({ nombre: "x".repeat(2_001) }), [
    ["nombre", "invalid"],
  ]);
});

test("a date is DD/MM/AAAA text or a date cell", () => {
  for (const [cell, day] of [
    ["01/12/2026", "2026-12-01"],
    [" 29/02/2024 ", "2024-02-29"],
    [new Date("2026-12-01T00:00:00.000Z"), "2026-12-01"],
    // A cell with a time of day keeps its day.
    [new Date("2026-12-01T18:30:00.000Z"), "2026-12-01"],
    // Whether the day exists is for the rules of a creation to say.
    ["31/02/2026", "2026-02-31"],
  ])
    assert.equal(
      read({ ...full, fecha_adquisicion: cell }).fields.acquisitionDate,
      day,
      String(cell),
    );
  for (const cell of [
    "2026-12-01",
    "1/12/2026",
    "01-12-2026",
    "01/12/26",
    "ayer",
    45_000,
    true,
    new Date(Number.NaN),
    new Date(Date.UTC(10_000, 0, 1)),
  ])
    for (const column of ["fecha_adquisicion", "fecha_vencimiento"])
      assert.deepEqual(
        errorsOf({ [column]: cell }),
        [[column, "invalid"]],
        String(cell),
      );
});

test("a whole number is a number cell or digits without separators", () => {
  for (const [cell, number] of [
    [450000, 450000],
    ["450000", 450000],
    [" 0 ", 0],
    [-5, -5],
  ])
    assert.equal(read({ ...full, costo_clp: cell }).fields.cost, number);
  for (const cell of [
    "1.850.000",
    "1,5",
    "1 000",
    "-5",
    "+5",
    "1e3",
    "$5",
    1.5,
    2 ** 60,
    "9".repeat(30),
    true,
    new Date(),
  ])
    for (const column of ["costo_clp", "vida_util_meses", "valor_residual_clp"])
      assert.deepEqual(
        errorsOf({ [column]: cell }),
        [[column, "invalid"]],
        String(cell),
      );
});

test("codigo, nombre, categoria and estado are required", () => {
  for (const column of REQUIRED)
    for (const blank of [undefined, null, "", "   "])
      assert.deepEqual(errorsOf({ [column]: blank }), [[column, "required"]]);
});

test("a row names a place or a cart: neither or both is an error", () => {
  assert.deepEqual(errorsOf({ ubicacion: null }), [["ubicacion", "required"]]);
  assert.deepEqual(errorsOf({ contenedor_codigo: "B-1" }), [
    ["contenedor_codigo", "two_locations"],
  ]);
});

test("DE_BAJA is not imported", () => {
  const baja = read({ ...full, estado: "DE_BAJA" });
  assert.deepEqual(baja.errors, [
    { row: 7, column: "estado", reason: "decommissioned" },
  ]);
  // Kept, for the rules that ask about the state.
  assert.equal(baja.fields.state, "DE_BAJA");
});

test("a category, a place or a RUT that cannot be one is invalid", () => {
  for (const category of ["x".repeat(101), "a\tb", true])
    assert.deepEqual(errorsOf({ categoria: category }), [
      ["categoria", "invalid"],
    ]);
  for (const place of ["Cuartel >", "> Sala", "a >> b", "x".repeat(101), true])
    assert.deepEqual(
      errorsOf({ ubicacion: place }),
      [["ubicacion", "invalid"]],
      String(place),
    );
  for (const rut of ["12.345.678-9", "12345678", 12345678]) {
    assert.deepEqual(errorsOf({ asignado_a_rut: rut }), [
      ["asignado_a_rut", "invalid"],
    ]);
    // It still asks for an assignment, which other rules may refuse.
    assert.equal(read({ ...full, asignado_a_rut: rut }).assigned, true);
  }
  assert.deepEqual(errorsOf({ ubicacion: null, contenedor_codigo: true }), [
    ["contenedor_codigo", "invalid"],
  ]);
});

test("no column takes a NUL, which the database refuses", () => {
  for (const column of COLUMNS) {
    const given = { [column]: "a\u0000b" };
    // In a place or inside a cart, never both.
    if (column === "contenedor_codigo") given.ubicacion = null;
    const found = read({ ...full, ...given });
    assert.deepEqual(
      found.errors.map((error) => [error.column, error.reason]),
      [[column, "invalid"]],
      column,
    );
    // Nothing of it goes on to be looked up or stored.
    assert.doesNotMatch(JSON.stringify(found), /\\u0000/, column);
  }
});

test("a header with a NUL is named by the letter of its column", () => {
  assert.deepEqual(refusal([[...REQUIRED, "\u0000"], row]), {
    reason: "unknown_columns",
    columns: ["E"],
  });
});

test("errors are ordered by row and then by the column order of the template", () => {
  const error = (row, column, reason = "invalid") => ({ row, column, reason });
  assert.deepEqual(
    plain(
      rows.orderErrors([
        error(3, "codigo"),
        error(2, "contenedor_codigo", "two_locations"),
        error(2, "estado"),
        error(2, "contenedor_codigo", "unknown_cart"),
        error(10, "codigo"),
        error(2, "codigo"),
      ]),
    ),
    [
      error(2, "codigo"),
      error(2, "estado"),
      error(2, "contenedor_codigo", "two_locations"),
      error(2, "contenedor_codigo", "unknown_cart"),
      error(3, "codigo"),
      error(10, "codigo"),
    ],
  );
});
