// The history of an asset (S4, S6.5; I-12 for PDF), read back from the bytes of
// the document.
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
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-history-"));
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
    "infraestructura/worker-asset-history-renderer.js",
  ).createAssetHistoryRenderer(options);
const failed = (error) =>
  error instanceof load("aplicacion/asset-history-ports.js").AssetHistoryFailed;

const spaceless = (text) => text.replace(/\s/g, "");
const said = (pages) =>
  spaceless(
    pages.flatMap(({ texts }) => texts.map(({ text }) => text)).join(""),
  );
const read = async (history) => readSheet(await renderer().render(history));
const includes = (text, parts) => {
  for (const part of parts)
    assert.ok(text.includes(spaceless(part)), `${part} in ${text}`);
};

const ASSET = {
  code: "BX-1",
  name: "Pitón de ataque",
  category: "Material de agua",
  brand: null,
  model: null,
  serialNumber: null,
  acquisitionDate: null,
  state: "OPERATIVO",
};
const history = (fields = {}) => ({
  organization: "Primera Compañía de Ñuñoa",
  day: "2026-12-25",
  asset: ASSET,
  decommission: null,
  movements: [],
  orders: [],
  inspections: [],
  ...fields,
});
const movement = (fields) => ({
  day: "2026-03-05",
  kind: "transfer",
  person: null,
  from: null,
  to: null,
  dueOn: null,
  note: null,
  ...fields,
});
const inspection = (fields) => ({
  day: "2026-06-01",
  outcome: "APROBADA",
  by: null,
  role: "Operador",
  items: [],
  ...fields,
});

test("asset history: which asset, and every movement, order and inspection", async () => {
  const document = await renderer().render(
    history({
      asset: {
        ...ASSET,
        brand: "Rosenbauer",
        model: "RB-50",
        serialNumber: "SN-9",
        acquisitionDate: "2025-01-15",
        state: "EN_MANTENCION",
      },
      movements: [
        movement({ from: "Cuartel > Bodega", to: "Carro B-1" }),
        movement({
          day: "2026-03-04",
          kind: "return",
          person: "Beto Soto",
          to: "Cuartel",
        }),
        movement({
          day: "2026-02-01",
          kind: "assignment",
          person: "Ana Pérez",
          dueOn: "2026-02-28",
          note: "Para la guardia",
        }),
      ],
      orders: [
        {
          openedOn: "2026-04-01",
          kind: "corrective",
          about: "Acople roto",
          status: "done",
          doneOn: "2026-04-03",
        },
        {
          openedOn: "2026-05-01",
          kind: "preventive",
          about: "Plan: Revisión anual",
          status: "open",
          doneOn: null,
        },
        {
          openedOn: "2026-05-02",
          kind: "corrective",
          about: "Duplicada",
          status: "cancelled",
          doneOn: null,
        },
      ],
      inspections: [
        inspection({
          outcome: "REPROBADA",
          by: "Carla Díaz",
          items: [
            {
              text: "Presión",
              critical: true,
              answer: "NO_CUMPLE",
              note: "Baja",
            },
            { text: "Pintura", critical: false, answer: "CUMPLE", note: null },
            { text: "Luces", critical: false, answer: "NO_APLICA", note: null },
          ],
        }),
        inspection({ day: "2026-07-01", role: "EncargadoMaterial" }),
      ],
    }),
  );
  assert.equal(document.subarray(0, 5).toString(), "%PDF-");
  includes(said(readSheet(document)), [
    "Historial del activo",
    "Primera Compañía de Ñuñoa",
    "Código: BX-1",
    "Nombre: Pitón de ataque",
    "Categoría: Material de agua",
    "Marca: Rosenbauer",
    "Modelo: RB-50",
    "Número de serie: SN-9",
    "Fecha de adquisición: 15/01/2025",
    "Estado: En mantención",
    "Fecha: 25/12/2026",
    "Traslado",
    "De Cuartel > Bodega a Carro B-1.",
    "Devolución",
    "De Beto Soto. Queda en Cuartel.",
    "Asignación",
    "A Ana Pérez. Devolución comprometida: 28/02/2026.",
    "Para la guardia",
    "Correctiva",
    "Acople roto",
    "Realizada el 03/04/2026",
    "Preventiva",
    "Plan: Revisión anual",
    "Abierta",
    "Anulada",
    "01/06/2026",
    "Reprobada",
    "Firmada por Carla Díaz (Operador)",
    "No cumple (crítico): Presión",
    "Baja",
    "Cumple: Pintura",
    "No aplica: Luces",
    "01/07/2026",
    "Aprobada",
    "Firmada por una cuenta con el rol Encargado de material",
    "Página 1 de 1",
  ]);
  assert.doesNotMatch(
    document.toString("latin1"),
    /\/(URI|Launch|JavaScript|EmbeddedFile)\b/,
  );
});

test("asset history: an asset with nothing recorded says so, and nothing of a baja", async () => {
  const text = said(await read(history()));
  includes(text, [
    "No tiene movimientos.",
    "No tiene órdenes de trabajo.",
    "No tiene inspecciones.",
  ]);
  for (const part of ["Marca", "Modelo", "Número de serie", "Fecha de baja"])
    assert.ok(!text.includes(spaceless(part)), `${part} in ${text}`);
});

test("asset history: a retired asset says when and why", async () => {
  const text = said(
    await read(
      history({
        asset: { ...ASSET, state: "DE_BAJA" },
        decommission: { day: "2026-08-09", reason: "Se rompió en un incendio" },
      }),
    ),
  );
  includes(text, [
    "Estado: De baja",
    "Fecha de baja: 09/08/2026",
    "Motivo: Se rompió en un incendio",
  ]);
});

test("asset history: a long history goes on as many pages, with everything", async () => {
  const pages = await read(
    history({
      movements: Array.from({ length: 150 }, (_, at) =>
        movement({ to: `Lugar ${at + 1}.` }),
      ),
      inspections: [
        inspection({
          items: Array.from({ length: 50 }, (_, at) => ({
            text: `Ítem ${at + 1} ${"revisar ".repeat(20)}`,
            critical: false,
            answer: "NO_CUMPLE",
            note: "muy gastado ".repeat(40),
          })),
        }),
      ],
    }),
  );
  assert.ok(pages.length > 5, `${pages.length} pages`);
  const text = said(pages);
  includes(text, ["Lugar 1.", "Lugar 150.", "Ítem 1 ", "Ítem 50 "]);
  includes(text, [`Página ${pages.length} de ${pages.length}`]);
});

test("asset history: words longer than the page are broken, wherever they are", async () => {
  const long = "m".repeat(200);
  const pages = await read(
    history({
      organization: long,
      asset: { ...ASSET, code: long, name: long, category: long, brand: long },
      decommission: { day: "2026-08-09", reason: long },
      movements: [
        movement({
          kind: "assignment",
          person: long,
          note: long,
        }),
      ],
      orders: [
        {
          openedOn: "2026-04-01",
          kind: "corrective",
          about: long,
          status: "open",
          doneOn: null,
        },
      ],
      inspections: [
        inspection({
          by: long,
          items: [
            { text: long, critical: false, answer: "NO_CUMPLE", note: long },
          ],
        }),
      ],
    }),
  );
  for (const { x, text } of pages.flatMap(({ texts }) => texts)) {
    assert.ok(x > 30 && x < A4.width - 30, `x ${x}: ${text}`);
    assert.ok(text.length < 75, `${text.length}: ${text}`);
  }
});

test("asset history: one that takes too long is given up", async () => {
  await assert.rejects(renderer({ timeLimit: 1 }).render(history()), failed);
});

// A baja recorded before bajas had a day and a reason has neither.
test("asset history: a baja with no day nor reason is still printed", async () => {
  const text = said(
    await read(
      history({
        asset: { ...ASSET, state: "DE_BAJA" },
        decommission: { day: null, reason: null },
      }),
    ),
  );
  includes(text, ["Estado: De baja", "No se registró cuándo ni por qué."]);
});
