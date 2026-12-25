const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const { AbortSignal, Blob, FormData, Response } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const sheet = () => import("../apps/web/src/inventory/imports/sheet.ts");
const store = () => import("../apps/web/src/inventory/inventory-store.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const ROUTE = `/api/v1/organizations/${ORG}/imports`;
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "Administrador" }],
};
const SUMMARY = { assets: 4, assignments: 2, inCarts: 1 };
const ERRORS = [
  { row: 2, column: "codigo", reason: "code_taken" },
  { row: 3, column: "estado", reason: "decommissioned" },
];

const answer = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

const workbook = async () => {
  const { XLSX_TYPE } = await sheet();
  return new Response("PK the workbook", {
    status: 200,
    headers: { "content-type": XLSX_TYPE },
  });
};

/** Signed in as Ana; every other request gets what `reply` gives. */
function server(t, reply) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (route, init = {}) => {
    if (route === "/api/v1/session") return answer(200, ANA);
    asked.push({ route: `${init.method ?? "GET"} ${route}`, init });
    return reply(route, init);
  });
  return asked;
}

/** A client that shows Ana's session, as the screens do. */
async function showingAna(client = new QueryClient()) {
  const { sessionQuery } =
    await import("../apps/web/src/session/session-store.ts");
  await client.fetchQuery(sessionQuery);
  return client;
}

const chosen = (content = "PK rows") => new Blob([content]);
const asAna = (more) => ({ account: "a-1", ...more });

const apiSource = (file) =>
  fs.readFileSync(
    path.join(__dirname, "../apps/api/src/modules/importacion", file),
    "utf8",
  );

test("web import: the screen has its address in Spanish", async () => {
  const { inventoryPaths } = await import("../apps/web/src/inventory/paths.ts");
  assert.equal(
    inventoryPaths("o-1").importAssets,
    "/organizaciones/o-1/activos/importar",
  );
});

test("web import: the limits, the type and the name of the template are the API's", async () => {
  const {
    MAX_SHEET_BYTES,
    MAX_SHEET_ROWS,
    EXPORT_FILE,
    TEMPLATE_FILE,
    XLSX_TYPE,
  } = await sheet();
  assert.equal(MAX_SHEET_BYTES, 2 * 1024 * 1024);
  assert.equal(MAX_SHEET_ROWS, 1000);
  assert.match(
    apiSource("dominio/sheet.ts"),
    /MAX_FILE_BYTES = 2 \* 1024 \* 1024;/,
  );
  assert.match(apiSource("dominio/sheet.ts"), /MAX_ROWS = 1_000;/);
  const controller = apiSource("http/import-controller.ts");
  assert.ok(controller.includes(`filename="${TEMPLATE_FILE}"`));
  assert.ok(apiSource("http/xlsx.ts").includes(`"${XLSX_TYPE}"`));
  assert.ok(
    apiSource("http/export-controller.ts").includes(
      `filename="${EXPORT_FILE}"`,
    ),
  );
});

test("web import: the template is asked for and taken only as a workbook", async (t) => {
  const { fetchTemplate } = await store();
  const { ApiError } = await http();
  const replies = [
    await workbook(),
    new Response("<html>proxy</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
    answer(403, { message: "Forbidden" }),
  ];
  const asked = server(t, () => replies.shift());
  const client = await showingAna();
  const file = await fetchTemplate(client, ORG, asAna());
  assert.equal(await file.text(), "PK the workbook");
  assert.equal(asked[0].route, `GET ${ROUTE}/template`);
  const refused = (status) => (error) =>
    error instanceof ApiError && error.status === status;
  await assert.rejects(fetchTemplate(client, ORG, asAna()), refused(200));
  await assert.rejects(fetchTemplate(client, ORG, asAna()), refused(403));
});

test("web export: every asset of the filters is asked for, and taken only as a workbook", async (t) => {
  const { fetchInventory } = await store();
  const { NO_FILTERS } =
    await import("../apps/web/src/inventory/assets/asset-list.ts");
  const { ApiError } = await http();
  const replies = [
    await workbook(),
    new Response("<html>proxy</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
  ];
  const asked = server(t, () => replies.shift());
  const client = await showingAna();
  const ask = () =>
    fetchInventory(client, ORG, {
      account: "a-1",
      filters: {
        ...NO_FILTERS,
        state: "DE_BAJA",
        expiresTo: "2026-12-31",
      },
    });
  assert.equal(await (await ask()).text(), "PK the workbook");
  assert.equal(
    asked[0].route,
    `GET /api/v1/organizations/${ORG}/exports/inventory?state=DE_BAJA&expiresTo=2026-12-31`,
  );
  await assert.rejects(
    ask(),
    (error) => error instanceof ApiError && error.status === 200,
  );
});

test("web export: a file that did not come says why", async () => {
  const { exportProblem } = await messages();
  const { ApiError } = await http();
  const { NotSent } = await session();
  const not = "No se generó el archivo";
  const busy = /"(An export is already being made[^"]*)"/.exec(
    apiSource("http/export-controller.ts"),
  )[1];
  assert.equal(
    exportProblem(new ApiError(503, busy)),
    `${not}: se está generando otro. Espere unos segundos e inténtelo de nuevo.`,
  );
  assert.doesNotMatch(exportProblem(new ApiError(503)), /generando otro/);
  assert.equal(
    exportProblem(new ApiError(400)),
    `${not}: el servidor no aceptó los filtros.`,
  );
  assert.match(exportProblem(new ApiError(403)), /no tiene permiso/);
  assert.equal(
    exportProblem(new ApiError(404)),
    `${not}: la organización ya no está disponible para su cuenta.`,
  );
  assert.match(exportProblem(new ApiError(null)), /No se pudo conectar/);
  assert.equal(exportProblem(new NotSent()), `${not}: la sesión cambió.`);
});

test("web person sheet: it is asked for the person, and taken only as a PDF", async (t) => {
  const { fetchPersonSheet } = await store();
  const { ApiError } = await http();
  const person = "22222222-2222-4222-8222-222222222222";
  const replies = [
    new Response("%PDF the sheet", {
      status: 200,
      headers: { "content-type": "application/pdf" },
    }),
    await workbook(),
  ];
  const asked = server(t, () => replies.shift());
  const client = await showingAna();
  const ask = () => fetchPersonSheet(client, ORG, asAna({ personId: person }));
  assert.equal(await (await ask()).text(), "%PDF the sheet");
  assert.equal(
    asked[0].route,
    `GET /api/v1/organizations/${ORG}/people/${person}/holdings/sheet`,
  );
  await assert.rejects(
    ask(),
    (error) => error instanceof ApiError && error.status === 200,
  );
});

test("web person sheet: one that did not come says why, under the API's name", async () => {
  const { personSheetProblem } = await messages();
  const { PERSON_SHEET_FILE } =
    await import("../apps/web/src/inventory/people/person.ts");
  const { ApiError } = await http();
  const { NotSent } = await session();
  const controller = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/movimientos/http/document-controller.ts",
    ),
    "utf8",
  );
  assert.ok(controller.includes(`"${PERSON_SHEET_FILE}"`));
  const busy = /"(A document is already being made[^"]*)"/.exec(controller)[1];
  const not = "No se generó la hoja de cargo";
  assert.equal(
    personSheetProblem(new ApiError(503, busy)),
    `${not}: se está generando otro documento. Espere unos segundos e inténtelo de nuevo.`,
  );
  assert.doesNotMatch(personSheetProblem(new ApiError(503)), /generando otro/);
  assert.match(personSheetProblem(new ApiError(403)), /no tiene permiso/);
  assert.equal(
    personSheetProblem(new ApiError(404)),
    `${not}: la persona ya no está disponible.`,
  );
  assert.match(personSheetProblem(new ApiError(null)), /No se pudo conectar/);
  assert.equal(personSheetProblem(new NotSent()), `${not}: la sesión cambió.`);
});

test("web asset history: it is asked for the asset, and taken only as a PDF", async (t) => {
  const { fetchAssetHistory } = await store();
  const { ApiError } = await http();
  const asset = "33333333-3333-4333-8333-333333333333";
  const replies = [
    new Response("%PDF the history", {
      status: 200,
      headers: { "content-type": "application/pdf" },
    }),
    await workbook(),
  ];
  const asked = server(t, () => replies.shift());
  const client = await showingAna();
  const ask = () => fetchAssetHistory(client, ORG, asAna({ assetId: asset }));
  assert.equal(await (await ask()).text(), "%PDF the history");
  assert.equal(
    asked[0].route,
    `GET /api/v1/organizations/${ORG}/assets/${asset}/history`,
  );
  await assert.rejects(
    ask(),
    (error) => error instanceof ApiError && error.status === 200,
  );
});

test("web asset history: one that did not come says why, under the API's name", async () => {
  const { assetHistoryProblem } = await messages();
  const { ASSET_HISTORY_FILE } =
    await import("../apps/web/src/inventory/assets/asset.ts");
  const { ApiError } = await http();
  const { NotSent } = await session();
  const controller = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/movimientos/http/document-controller.ts",
    ),
    "utf8",
  );
  assert.ok(controller.includes(`"${ASSET_HISTORY_FILE}"`));
  const busy = /"(A document is already being made[^"]*)"/.exec(controller)[1];
  const not = "No se generó el historial";
  assert.equal(
    assetHistoryProblem(new ApiError(503, busy)),
    `${not}: se está generando otro documento. Espere unos segundos e inténtelo de nuevo.`,
  );
  assert.doesNotMatch(assetHistoryProblem(new ApiError(503)), /generando otro/);
  assert.match(assetHistoryProblem(new ApiError(403)), /no tiene permiso/);
  assert.equal(
    assetHistoryProblem(new ApiError(404)),
    `${not}: el activo ya no está disponible.`,
  );
  assert.match(assetHistoryProblem(new ApiError(null)), /No se pudo conectar/);
  assert.equal(assetHistoryProblem(new NotSent()), `${not}: la sesión cambió.`);
});

test("web import: a review and an import send the file alone, in the field file, and may take minutes", async (t) => {
  const { reviewSheet, importSheet } = await store();
  const limits = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => {
    limits.push(ms);
    return timeout(ms);
  });
  const replies = [
    answer(200, { summary: SUMMARY, errors: [] }),
    answer(201, { summary: SUMMARY }),
  ];
  const asked = server(t, () => replies.shift());
  const client = await showingAna();
  limits.length = 0;
  assert.deepEqual(await reviewSheet(client, ORG, asAna({ file: chosen() })), {
    summary: SUMMARY,
    errors: [],
  });
  assert.deepEqual(
    await importSheet(client, ORG, asAna({ file: chosen() })),
    SUMMARY,
  );
  assert.deepEqual(
    asked.map(({ route }) => route),
    [`POST ${ROUTE}/review`, `POST ${ROUTE}`],
  );
  for (const { init } of asked) {
    assert.ok(init.body instanceof FormData);
    assert.deepEqual([...init.body.keys()], ["file"]);
    assert.equal(await init.body.get("file").text(), "PK rows");
    // The browser writes the content type, with its boundary.
    assert.equal(init.headers, undefined);
  }
  // The session first, as usual; each may take as long as the API waits.
  assert.deepEqual(limits, [20_000, 5 * 60_000, 20_000, 5 * 60_000]);
});

test("web import: nothing is sent once the account is no longer the one that asked", async (t) => {
  const { fetchTemplate, reviewSheet, importSheet } = await store();
  const asked = server(t, () => answer(200, {}));
  const client = await showingAna();
  const other = { account: "b-1", file: chosen() };
  for (const sending of [
    fetchTemplate(client, ORG, other),
    reviewSheet(client, ORG, other),
    importSheet(client, ORG, other),
  ])
    await assert.rejects(sending, { name: "NotSent" });
  assert.deepEqual(asked, []);
});

test("web import: a file that can no longer be read is not sent", async (t) => {
  const { reviewSheet, importSheet } = await store();
  const { SheetUnreadable } = await sheet();
  const asked = server(t, () => answer(200, {}));
  const client = await showingAna();
  // What a browser does with a file changed after it was chosen.
  const file = {
    arrayBuffer: async () => {
      throw new Error("NotReadableError");
    },
  };
  for (const send of [reviewSheet, importSheet])
    await assert.rejects(send(client, ORG, asAna({ file })), SheetUnreadable);
  assert.deepEqual(asked, []);
});

test("web import: a review and its errors are read whole, or refused", async () => {
  const { readReview, readImported } = await sheet();
  const review = { summary: SUMMARY, errors: ERRORS };
  assert.deepEqual(readReview(review), review);
  assert.deepEqual(readImported({ summary: SUMMARY }), SUMMARY);
  for (const wrong of [
    undefined,
    {},
    { summary: SUMMARY },
    { errors: [] },
    { summary: { assets: 1, assignments: 0 }, errors: [] },
    { summary: { ...SUMMARY, inCarts: "1" }, errors: [] },
    { summary: SUMMARY, errors: [{ row: "2", column: "codigo", reason: "x" }] },
    { summary: SUMMARY, errors: [{ row: 2, reason: "x" }] },
    { summary: SUMMARY, errors: [{ row: 2, column: "codigo" }] },
  ])
    assert.equal(readReview(wrong), undefined, JSON.stringify(wrong));
  for (const wrong of [undefined, {}, { summary: { assets: 1 } }, SUMMARY])
    assert.equal(readImported(wrong), undefined, JSON.stringify(wrong));
});

test("web import: what a refusal says about the file or its rows is kept", async (t) => {
  const { reviewSheet, importSheet } = await store();
  const { RowsRefused, SheetRefused } = await sheet();
  const { ApiError } = await http();
  let reply;
  server(t, () => reply);
  const client = await showingAna();
  const send = (to) => to(client, ORG, asAna({ file: chosen() }));

  for (const to of [reviewSheet, importSheet]) {
    reply = answer(400, {
      message: "The file cannot be imported",
      reason: "missing_columns",
      columns: ["codigo", "nombre"],
    });
    await assert.rejects(
      send(to),
      (error) =>
        error instanceof SheetRefused &&
        error.status === 400 &&
        error.why === "missing_columns" &&
        error.columns.join() === "codigo,nombre",
    );
  }
  reply = answer(400, { message: "x", reason: "unreadable" });
  await assert.rejects(
    send(reviewSheet),
    (error) => error instanceof SheetRefused && error.columns.length === 0,
  );
  reply = answer(409, {
    message: "The file has rows that cannot be imported",
    errors: ERRORS,
  });
  await assert.rejects(send(importSheet), (error) => {
    assert.ok(error instanceof RowsRefused);
    assert.equal(error.status, 409);
    assert.deepEqual(error.errors, ERRORS);
    return true;
  });
  // Without what they should say, they are refusals like any other.
  for (const [status, body] of [
    [400, { message: "Invalid request" }],
    [409, { message: "Something else" }],
    [409, { errors: [] }],
    [413, { message: "The file is larger than 2 MB" }],
  ]) {
    reply = answer(status, body);
    await assert.rejects(
      send(importSheet),
      (error) =>
        error.constructor === ApiError &&
        error.status === status &&
        error.reason === body.message,
    );
  }
});

test("web import: a success that cannot be understood does not show anything was done", async (t) => {
  const { reviewSheet, importSheet } = await store();
  let reply;
  server(t, () => reply);
  const client = await showingAna();
  const unread = (error) => error.status === 200;
  for (const [send, body] of [
    [reviewSheet, { summary: SUMMARY }],
    [reviewSheet, {}],
    [importSheet, {}],
    [importSheet, { summary: { assets: 1 } }],
  ]) {
    reply = answer(200, body);
    await assert.rejects(send(client, ORG, asAna({ file: chosen() })), unread);
  }
});

test("web import: whatever the answer to an import, the inventory is read again", async (t) => {
  const { reviewSheet, importSheet, inventoryKey } = await store();
  let reply;
  server(t, () => reply());
  const client = await showingAna();
  const key = [...inventoryKey(ORG), "assets"];
  const stale = () => client.getQueryState(key).isInvalidated;
  const send = async (to) => {
    client.setQueryData(key, []);
    await to(client, ORG, asAna({ file: chosen() })).catch(() => {});
    return stale();
  };
  reply = () => answer(200, { summary: SUMMARY, errors: [] });
  // A review writes nothing.
  assert.equal(await send(reviewSheet), false);
  for (const [name, given] of [
    ["imported", () => answer(201, { summary: SUMMARY })],
    ["refused", () => answer(409, { errors: ERRORS })],
    [
      "lost",
      () => {
        throw new TypeError("network");
      },
    ],
  ]) {
    reply = given;
    assert.equal(await send(importSheet), true, name);
  }
});

/** The codes a type of the API names, as its source writes them. */
function codes(file, type) {
  const written = new RegExp(`export type ${type} =([^;]*);`).exec(
    apiSource(file),
  )?.[1];
  assert.ok(written, type);
  return [...written.matchAll(/"([a-z_]+)"/g)].map(([, code]) => code);
}

test("web import: each reason a row is refused for has words of its own", async () => {
  const { rowProblem } = await messages();
  const all = codes("dominio/row.ts", "RowReason");
  assert.equal(all.length, 14, all.join(" | "));
  const said = all.map((reason) =>
    rowProblem({ row: 2, column: "marca", reason }),
  );
  assert.equal(new Set(said).size, all.length, said.join(" | "));
  for (const [at, words] of said.entries())
    assert.ok(!words.includes(all[at]), words);
  const unknown = rowProblem({ row: 2, column: "marca", reason: "new_one" });
  // A reason the web does not know yet is shown as the API names it.
  assert.equal(unknown, "El valor no se aceptó (new_one).");
});

test("web import: a missing or wrong value says what its column takes", async () => {
  const { rowProblem } = await messages();
  const said = (column, reason) => rowProblem({ row: 2, column, reason });
  assert.equal(
    said("nombre", "required"),
    "Falta este dato, que es obligatorio.",
  );
  assert.equal(
    said("ubicacion", "required"),
    "Falta la ubicación: escríbala, o escriba un contenedor_codigo.",
  );
  assert.equal(said("marca", "invalid"), "El valor no es válido.");
  for (const [column, expected] of [
    ["codigo", /letras, números y - _ \. \//],
    ["estado", /OPERATIVO o EN_MANTENCION/],
    ["fecha_adquisicion", /DD\/MM\/AAAA/],
    ["fecha_vencimiento", /DD\/MM\/AAAA/],
    ["costo_clp", /pesos enteros, sin puntos/],
    ["valor_residual_clp", /pesos enteros, sin puntos.*costo_clp/],
    ["vida_util_meses", /meses mayor que 0/],
    ["asignado_a_rut", /RUT/],
  ]) {
    assert.match(said(column, "invalid"), /^El valor no es válido: /);
    assert.match(said(column, "invalid"), expected, column);
  }
});

test("web import: each reason a file is refused for has words of its own", async () => {
  const { sheetProblem } = await messages();
  const { SheetRefused } = await sheet();
  const all = codes("dominio/sheet.ts", "FileReason");
  assert.equal(all.length, 7, all.join(" | "));
  const said = (why, columns = [], action = "review") =>
    sheetProblem(new SheetRefused(why, columns), action);
  const words = all.map((why) => said(why));
  assert.equal(new Set(words).size, all.length, words.join(" | "));
  for (const line of words) assert.match(line, /^No se revisó el archivo: /);
  assert.ok(!words.includes(said("new_one")));
  for (const why of ["missing_columns", "unknown_columns", "repeated_columns"])
    assert.match(said(why, ["codigo", "C"]), /\(codigo, C\)\./, why);
  assert.match(
    said("too_many_rows"),
    /más de 1000 filas con datos/,
    "the limit",
  );
  assert.match(said("empty", [], "import"), /^No se importó el archivo: /);
});

test("web import: a refusal of the request says why", async () => {
  const { sheetProblem, sheetTooLarge } = await messages();
  const { ApiError } = await http();
  const { NotSent } = await session();
  const said = (status, reason, action = "review") =>
    sheetProblem(new ApiError(status, reason), action);
  const not = "No se revisó el archivo";
  assert.match(said(403), /^No se revisó el archivo: su cuenta no tiene/);
  assert.equal(
    said(404),
    `${not}: la organización ya no está disponible para su cuenta.`,
  );
  assert.equal(
    sheetProblem(sheetTooLarge(), "review"),
    `${not}: el archivo pesa más de 2 MB.`,
  );
  // Something in between, such as a proxy, gives no reason.
  assert.equal(
    said(413),
    `${not}: el archivo es demasiado grande para el servidor.`,
  );
  assert.match(said(415), /no aceptó la forma en que se envió el archivo/);
  assert.equal(
    said(429, "Your other file is still being imported; try again shortly"),
    `${not}: usted ya tiene un archivo en proceso. Espere unos segundos e inténtelo de nuevo.`,
  );
  assert.equal(
    said(503, "Too many files are being imported; try again shortly"),
    `${not}: el servidor está procesando otros archivos. Espere unos segundos e inténtelo de nuevo.`,
  );
  assert.equal(
    said(503, undefined, "import"),
    "No se importó el archivo: el servidor no pudo atenderlo ahora. Espere unos segundos e inténtelo de nuevo.",
  );
  assert.equal(
    said(400, "Invalid request"),
    `${not}: el servidor no aceptó el envío.`,
  );
  assert.equal(
    sheetProblem(new NotSent(), "import"),
    "No se importó el archivo: la sesión cambió.",
  );
  // The reasons told apart are the API's.
  const upload = apiSource("http/import-upload.ts");
  for (const reason of [
    "The file is larger than 2 MB",
    "Your other file is still being imported; try again shortly",
    "Too many files are being imported; try again shortly",
  ])
    assert.ok(upload.includes(`"${reason}"`), reason);
});

test("web import: without an answer, an import says how to find out whether it was done", async () => {
  const { sheetProblem } = await messages();
  const { ApiError } = await http();
  const { SheetUnreadable } = await sheet();
  for (const status of [null, 200, 408, 500, 502, 504]) {
    const error = new ApiError(status);
    assert.match(
      sheetProblem(error, "import"),
      /^No se pudo confirmar que se importó el archivo\. .* Antes de intentarlo de nuevo, revise otra vez el mismo archivo: si ya se importó, cada fila dirá que ya existe un activo con ese código\.$/,
      String(status),
    );
    // A review writes nothing, so there is nothing to find out.
    assert.match(
      sheetProblem(error, "review"),
      /^No se revisó el archivo\. (No se pudo conectar|El servidor tuvo)/,
      String(status),
    );
  }
  assert.equal(
    sheetProblem(new SheetUnreadable(), "import"),
    "No se importó el archivo: no se pudo leer en este equipo, quizá porque cambió después de elegirlo. Elíjalo de nuevo.",
  );
});

test("web import: a template that did not come says why", async () => {
  const { templateProblem } = await messages();
  const { ApiError } = await http();
  const { NotSent } = await session();
  const not = "No se obtuvo la plantilla";
  assert.match(
    templateProblem(new ApiError(403)),
    /^No se obtuvo la plantilla: su cuenta no tiene permiso/,
  );
  assert.equal(
    templateProblem(new ApiError(404)),
    `${not}: la organización ya no está disponible para su cuenta.`,
  );
  assert.match(templateProblem(new ApiError(503)), /^No se obtuvo la/);
  assert.match(templateProblem(new ApiError(null)), /No se pudo conectar/);
  assert.equal(templateProblem(new NotSent()), `${not}: la sesión cambió.`);
});

test("web import: rows with errors are counted, and said to have created nothing", async () => {
  const { rowsProblem } = await messages();
  assert.equal(
    rowsProblem(3, "review"),
    "El archivo tiene 3 errores: no se puede importar. Corríjalo, elíjalo de nuevo y revíselo. No se creó nada.",
  );
  assert.equal(
    rowsProblem(1, "import"),
    "No se importó el archivo: tiene 1 error. No se creó nada. Corríjalo, elíjalo de nuevo y revíselo.",
  );
});

test("web import: a summary says what is created", async () => {
  const { describeCreated } = await sheet();
  const said = (assets, assignments, inCarts) =>
    describeCreated({ assets, assignments, inCarts });
  assert.equal(said(1, 0, 0), "1 activo");
  assert.equal(said(4, 0, 0), "4 activos");
  assert.equal(
    said(4, 2, 2),
    "4 activos (2 dentro de carros) y 2 asignaciones",
  );
  assert.equal(said(1, 1, 1), "1 activo (1 dentro de un carro) y 1 asignación");
});

test("web import: importing again is offered only after a failure that asks for it", async () => {
  const { mayImportAgain, RowsRefused, SheetRefused, SheetUnreadable } =
    await sheet();
  const { ApiError } = await http();
  const { NotSent } = await session();
  // Nothing was looked at: the review of the file still holds.
  for (const error of [new NotSent(), new ApiError(429), new ApiError(503)])
    assert.equal(mayImportAgain(error), true, String(error.status));
  // Anything else asks for another review, which also tells whether a lost
  // import was done.
  for (const error of [
    new ApiError(null),
    new ApiError(200),
    new ApiError(500),
    new ApiError(403),
    new RowsRefused(ERRORS),
    new SheetRefused("empty", []),
    new SheetUnreadable(),
  ])
    assert.equal(mayImportAgain(error), false, error.message);
});
