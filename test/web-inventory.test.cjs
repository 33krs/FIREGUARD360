const test = require("node:test");
const assert = require("node:assert/strict");

const organizations = () =>
  import("../apps/web/src/organizations/organizations.ts");
const assets = () => import("../apps/web/src/inventory/assets/asset.ts");
const assetList = () =>
  import("../apps/web/src/inventory/assets/asset-list.ts");
const assetForm = () =>
  import("../apps/web/src/inventory/assets/asset-form.ts");
const categories = () =>
  import("../apps/web/src/inventory/categories/category.ts");
const places = () => import("../apps/web/src/inventory/places/place.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");
const http = () => import("../apps/web/src/api/http.ts");

const ASSET = {
  id: "a-1",
  code: "BX-04",
  name: "Pitón de 52 mm",
  categoryId: "c-1",
  placeId: "p-1",
  containerId: null,
  state: "OPERATIVO",
  brand: "Acme",
  model: null,
  serialNumber: null,
  acquisitionDate: "2026-03-01",
  expiryDate: null,
  cost: 1500000,
  usefulLifeMonths: 60,
  residualValue: 0,
};

/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";
const COMPLETE = {
  code: "BX-04",
  name: "Pitón de 52 mm",
  categoryId: "c-1",
  placeId: "p-1",
  state: "OPERATIVO",
};

test("web: only two roles are offered changes to the inventory", async () => {
  const { canManageInventory } = await organizations();
  assert.deepEqual(
    [
      "Administrador",
      "EncargadoMaterial",
      "Operador",
      "Consulta",
      "Nuevo",
      "administrador",
      "toString",
    ].map(canManageInventory),
    [true, true, false, false, false, false, false],
  );
});

test("web: each screen of the inventory has its address in Spanish", async () => {
  const { inventoryPaths } = await paths();
  const at = inventoryPaths("o-1");
  assert.deepEqual(
    [
      at.assets,
      at.newAsset,
      at.asset("a-1"),
      at.editAsset("a-1"),
      at.categories,
      at.newCategory,
      at.editCategory("c-1"),
      at.places,
      at.newPlace,
      at.newPlaceInside("p-1"),
      at.editPlace("p-1"),
    ],
    [
      "/organizaciones/o-1",
      "/organizaciones/o-1/activos/nuevo",
      "/organizaciones/o-1/activos/a-1",
      "/organizaciones/o-1/activos/a-1/editar",
      "/organizaciones/o-1/categorias",
      "/organizaciones/o-1/categorias/nueva",
      "/organizaciones/o-1/categorias/c-1/editar",
      "/organizaciones/o-1/lugares",
      "/organizaciones/o-1/lugares/nuevo",
      "/organizaciones/o-1/lugares/nuevo?dentro=p-1",
      "/organizaciones/o-1/lugares/p-1/editar",
    ],
  );
});

test("web: an answer about assets is read, or refused whole", async () => {
  const { readAsset } = await assets();
  const { readAssetPage } = await assetList();
  /** The assets of an answer that says there are no more. */
  const listed = (...assets) =>
    readAssetPage({ assets, containers: [], nextCursor: null })?.assets;
  assert.deepEqual(listed(), []);
  assert.deepEqual(listed(ASSET), [ASSET]);
  assert.deepEqual(readAsset({ asset: ASSET }), ASSET);
  for (const body of [
    undefined,
    null,
    "<!doctype html>",
    {},
    { assets: {} },
    { assets: [null] },
  ])
    assert.equal(readAssetPage(body), undefined, JSON.stringify(body));
  for (const wrong of [
    { id: 1 },
    { code: undefined },
    { name: null },
    { categoryId: undefined },
    { placeId: undefined },
    { containerId: undefined },
    // In a place, or inside a cart: one of the two.
    { placeId: null },
    { containerId: "a-9" },
    { state: undefined },
    { brand: 1 },
    { model: undefined },
    { acquisitionDate: 20260301 },
    { cost: "1500000" },
    { cost: 1.5 },
    { usefulLifeMonths: "60" },
    { residualValue: null },
  ]) {
    const asset = { ...ASSET, ...wrong };
    assert.equal(readAsset({ asset }), undefined, JSON.stringify(wrong));
    assert.equal(listed(ASSET, asset), undefined);
  }
});

test("web: a day is shown as written, in no time zone", async (t) => {
  const { formatDay } = await assets();
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  for (const name of ["Pacific/Kiritimati", "America/Santiago", "Etc/GMT+12"]) {
    process.env.TZ = name;
    assert.equal(formatDay("2026-01-01"), "01-01-2026", name);
    assert.equal(formatDay("2026-12-31"), "31-12-2026", name);
  }
  assert.equal(formatDay(null), "Sin dato");
});

test("web: money, months and states read as people say them", async () => {
  const { formatAmount, formatMonths, stateLabel } = await assets();
  assert.deepEqual([1500000, 0, 19990, null].map(formatAmount), [
    "$1.500.000",
    "$0",
    "$19.990",
    "Sin dato",
  ]);
  assert.deepEqual([1, 60, null].map(formatMonths), [
    "1 mes",
    "60 meses",
    "Sin dato",
  ]);
  assert.deepEqual(
    ["OPERATIVO", "EN_MANTENCION", "DE_BAJA", "NUEVO", "toString"].map(
      stateLabel,
    ),
    ["Operativo", "En mantención", "De baja", "NUEVO", "toString"],
  );
});

test("web: a new asset sends everything, the empty fields as empty", async () => {
  const { readAssetForm } = await assetForm();
  assert.deepEqual(readAssetForm(typed(COMPLETE), new Set()), {
    errors: {},
    body: {
      ...COMPLETE,
      brand: null,
      model: null,
      serialNumber: null,
      acquisitionDate: null,
      expiryDate: null,
      cost: null,
      usefulLifeMonths: null,
      residualValue: 0,
    },
  });
  const full = readAssetForm(
    typed({
      ...COMPLETE,
      code: "  bx/04.a_b-ñ ",
      name: "  Pitón  ",
      state: "EN_MANTENCION",
      brand: " Acme ",
      model: "M-1",
      serialNumber: "0001",
      acquisitionDate: "2026-03-01",
      expiryDate: "2030-12-31",
      cost: "1.500.000",
      usefulLifeMonths: " 60 ",
      residualValue: "150000",
    }),
    new Set(),
  );
  assert.deepEqual(full.errors, {});
  assert.deepEqual(full.body, {
    ...COMPLETE,
    code: "bx/04.a_b-ñ",
    name: "Pitón",
    state: "EN_MANTENCION",
    brand: "Acme",
    model: "M-1",
    serialNumber: "0001",
    acquisitionDate: "2026-03-01",
    expiryDate: "2030-12-31",
    cost: 1500000,
    usefulLifeMonths: 60,
    residualValue: 150000,
  });
});

test("web: what cannot be an asset is said field by field", async () => {
  const { readAssetForm } = await assetForm();
  const errorsOf = (fields, incomplete = []) =>
    readAssetForm(typed({ ...COMPLETE, ...fields }), new Set(incomplete))
      .errors;
  assert.deepEqual(readAssetForm(typed({}), new Set()).errors, {
    code: "Escriba el código.",
    name: "Escriba el nombre.",
    categoryId: "Elija una categoría.",
    placeId: "Elija un lugar.",
    state: "Elija el estado.",
  });
  const CODE =
    "Use letras, números y - _ . /, sin espacios, hasta 50 caracteres.";
  for (const code of ["BX 04", "BX#04", "x".repeat(51), "BX\\04"])
    assert.deepEqual(errorsOf({ code }), { code: CODE }, code);
  assert.deepEqual(errorsOf({ code: "x".repeat(50) }), {});
  assert.deepEqual(errorsOf({ state: "DE_BAJA" }), {
    state: "Elija el estado.",
  });
  const LONG = "Use hasta 100 caracteres.";
  for (const field of ["name", "brand", "model", "serialNumber"]) {
    assert.deepEqual(errorsOf({ [field]: "x".repeat(101) }), { [field]: LONG });
    assert.deepEqual(errorsOf({ [field]: "😀".repeat(100) }), {});
  }
  const AMOUNT = "Escriba pesos enteros, sin decimales, hasta 999.999.999.999.";
  for (const wrong of [
    "-1",
    "1,5",
    "1.5",
    "1.00",
    "$100",
    "1e3",
    "diez",
    "1000000000000",
  ]) {
    assert.deepEqual(errorsOf({ cost: wrong }), { cost: AMOUNT }, wrong);
    assert.deepEqual(
      errorsOf({ cost: "10", residualValue: wrong }),
      { residualValue: AMOUNT },
      wrong,
    );
  }
  assert.deepEqual(errorsOf({ cost: "999.999.999.999" }), {});
  const MONTHS = "Escriba un número entero de meses mayor que 0.";
  for (const wrong of ["0", "-1", "1.5", "doce", "2147483648"])
    assert.deepEqual(
      errorsOf({ usefulLifeMonths: wrong }),
      { usefulLifeMonths: MONTHS },
      wrong,
    );
  const DATE = "Escriba una fecha completa o deje el campo en blanco.";
  for (const field of ["acquisitionDate", "expiryDate"]) {
    // A date typed only in part reaches the form as empty.
    assert.deepEqual(errorsOf({}, [field]), { [field]: DATE });
    assert.deepEqual(errorsOf({ [field]: "275760-01-01" }), { [field]: DATE });
    assert.deepEqual(errorsOf({ [field]: "0999-01-01" }), { [field]: DATE });
  }
  // Numbers typed only in part reach the form as empty, too.
  assert.deepEqual(errorsOf({}, ["cost"]), { cost: AMOUNT });
  const RESIDUAL =
    "No puede superar el costo. Sin costo, déjelo en blanco o en 0.";
  assert.deepEqual(errorsOf({ residualValue: "1" }), {
    residualValue: RESIDUAL,
  });
  assert.deepEqual(errorsOf({ cost: "10", residualValue: "11" }), {
    residualValue: RESIDUAL,
  });
  assert.deepEqual(errorsOf({ cost: "10", residualValue: "10" }), {});
  assert.deepEqual(errorsOf({ residualValue: "0" }), {});
});

test("web: editing an asset sends only what changed", async () => {
  const { readAssetForm } = await assetForm();
  const shown = {
    ...COMPLETE,
    brand: "Acme",
    acquisitionDate: "2026-03-01",
    cost: "1500000",
    usefulLifeMonths: "60",
    residualValue: "0",
  };
  const read = (fields) =>
    readAssetForm(typed({ ...shown, ...fields }), new Set(), ASSET);
  assert.deepEqual(read({}), { errors: {}, body: {} });
  assert.deepEqual(read({ cost: "1.500.000", residualValue: "" }).body, {});
  assert.deepEqual(read({ name: "Otro" }).body, { name: "Otro" });
  // Its orders change the state of an asset, so an edit never sends it, nor
  // asks for it.
  assert.deepEqual(read({ state: "EN_MANTENCION" }), { errors: {}, body: {} });
  assert.deepEqual(read({ state: "" }), { errors: {}, body: {} });
  // Emptied fields are sent as empty.
  assert.deepEqual(
    read({ brand: " ", acquisitionDate: "", cost: "", usefulLifeMonths: "" })
      .body,
    {
      brand: null,
      acquisitionDate: null,
      cost: null,
      usefulLifeMonths: null,
    },
  );
});

test("web: categories are read and kept in their three groups", async () => {
  const { readCategories, categoriesByGroup, groupLabel, readCategoryForm } =
    await categories();
  const mask = { id: "c-1", group: "EppEra", name: "Máscara" };
  const hose = { id: "c-2", group: "MaterialMenor", name: "Manguera" };
  const axe = { id: "c-3", group: "MaterialMenor", name: "Hacha" };
  assert.deepEqual(readCategories({ categories: [mask] }), [mask]);
  for (const body of [
    undefined,
    {},
    { categories: [null] },
    { categories: [{ id: "c-1", name: "Máscara" }] },
  ])
    assert.equal(readCategories(body), undefined);
  assert.deepEqual(categoriesByGroup([mask, hose, axe]), [
    { group: "MaterialMayor", label: "Material Mayor", categories: [] },
    {
      group: "MaterialMenor",
      label: "Material Menor",
      categories: [hose, axe],
    },
    { group: "EppEra", label: "EPP y ERA", categories: [mask] },
  ]);
  assert.equal(groupLabel("Otro"), "Otro");

  assert.deepEqual(readCategoryForm(typed({})), {
    errors: { group: "Elija un grupo.", name: "Escriba el nombre." },
    body: { group: "", name: "" },
  });
  assert.deepEqual(
    readCategoryForm(typed({ group: "EppEra", name: " Casco " })),
    { errors: {}, body: { group: "EppEra", name: "Casco" } },
  );
  assert.deepEqual(
    readCategoryForm(typed({ group: "EppEra", name: "x".repeat(101) })).errors,
    { name: "Use hasta 100 caracteres." },
  );
  assert.deepEqual(
    readCategoryForm(typed({ group: "EppEra", name: "Máscara" }), mask).body,
    {},
  );
  assert.deepEqual(
    readCategoryForm(typed({ group: "EppEra", name: "Visor" }), mask).body,
    { name: "Visor" },
  );
});

test("web: places form a tree, and none can go inside itself", async () => {
  const { readPlaces, placeTree, placeEntries, parentChoices, readPlaceForm } =
    await places();
  const station = { id: "p-1", parentId: null, name: "Cuartel" };
  const store = { id: "p-2", parentId: null, name: "Bodega" };
  const room = { id: "p-3", parentId: "p-1", name: "Sala" };
  const shelf = { id: "p-4", parentId: "p-3", name: "Estante 3" };
  const lost = { id: "p-5", parentId: "p-9", name: "Suelto" };
  // The order of the API: by name.
  const all = [store, station, shelf, room];
  assert.deepEqual(readPlaces({ places: all }), all);
  for (const body of [
    undefined,
    {},
    { places: [null] },
    { places: [{ id: "p-1", name: "Cuartel" }] },
    { places: [{ id: "p-1", name: "Cuartel", parentId: 1 }] },
  ])
    assert.equal(readPlaces(body), undefined);

  const names = (nodes) =>
    nodes.map((node) => [node.name, names(node.children)]);
  assert.deepEqual(names(placeTree(all)), [
    ["Bodega", []],
    ["Cuartel", [["Sala", [["Estante 3", []]]]]],
  ]);
  // A place whose parent is not in the list is still shown.
  assert.deepEqual(names(placeTree([lost])), [["Suelto", []]]);

  assert.deepEqual(
    placeEntries(all).map(({ id, path }) => [id, path]),
    [
      ["p-2", "Bodega"],
      ["p-1", "Cuartel"],
      ["p-3", "Cuartel > Sala"],
      ["p-4", "Cuartel > Sala > Estante 3"],
    ],
  );
  const choices = (id) => parentChoices(all, id).map((entry) => entry.id);
  assert.deepEqual(choices(), ["p-2", "p-1", "p-3", "p-4"]);
  assert.deepEqual(choices("p-1"), ["p-2"]);
  assert.deepEqual(choices("p-3"), ["p-2", "p-1"]);

  assert.deepEqual(readPlaceForm(typed({})).errors, {
    name: "Escriba el nombre.",
  });
  assert.deepEqual(readPlaceForm(typed({ name: " Patio " })), {
    errors: {},
    body: { name: "Patio", parentId: null },
  });
  assert.deepEqual(readPlaceForm(typed({ name: "x".repeat(101) })).errors, {
    name: "Use hasta 100 caracteres.",
  });
  const edit = (fields) => readPlaceForm(typed(fields), room).body;
  assert.deepEqual(edit({ name: "Sala", parentId: "p-1" }), {});
  assert.deepEqual(edit({ name: "Sala", parentId: "" }), { parentId: null });
  assert.deepEqual(edit({ name: "Patio", parentId: "p-2" }), {
    name: "Patio",
    parentId: "p-2",
  });
});

test("web: a failed save is explained next to the form", async () => {
  const { ApiError } = await http();
  const { saveProblem } = await messages();
  const said = (status, collection, reason) =>
    saveProblem(new ApiError(status, reason), collection);

  assert.deepEqual(said(409, "assets"), {
    field: "code",
    message:
      "Ya existe un activo con ese código. Las mayúsculas y minúsculas no lo distinguen.",
  });
  assert.deepEqual(said(409, "categories"), {
    field: "name",
    message: "Ya existe una categoría con ese nombre.",
  });
  // The other conflict of an asset: it was retired while it was being edited.
  assert.deepEqual(
    said(409, "assets", "A decommissioned asset cannot be edited"),
    {
      message:
        "No se guardó: el activo está dado de baja y ya no se puede editar.",
    },
  );
  assert.deepEqual(
    said(409, "places", "A place with that name already exists there"),
    { field: "name", message: "Ya hay un lugar con ese nombre en ese nivel." },
  );
  assert.deepEqual(
    said(409, "places", "A place cannot be moved inside itself"),
    {
      field: "parentId",
      message:
        "Un lugar no puede quedar dentro de sí mismo ni de otro que está dentro de él.",
    },
  );
  for (const [collection, message] of [
    [
      "assets",
      "No se guardó: el activo, su categoría, su lugar o su carro ya no existe.",
    ],
    ["categories", "No se guardó: la categoría ya no existe."],
    ["places", "No se guardó: el lugar, o el que lo contiene, ya no existe."],
  ])
    assert.deepEqual(said(404, collection), { message }, collection);
  assert.deepEqual(said(400, "assets"), {
    message:
      "No se guardó: el servidor no aceptó los datos. Revise los campos e inténtelo de nuevo.",
  });
  assert.deepEqual(said(403, "places"), {
    message:
      "No se guardó: su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.",
  });
  const BROKEN =
    "No se pudo guardar. El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";
  const UNKNOWN =
    "No se pudo confirmar que se guardó. No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
  for (const [status, message] of [
    [500, BROKEN],
    [503, BROKEN],
    [415, BROKEN],
    // A success that cannot be understood: it may have been saved.
    [
      200,
      "No se pudo confirmar que se guardó. El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.",
    ],
    [null, UNKNOWN],
    [502, UNKNOWN],
    [504, UNKNOWN],
  ])
    assert.deepEqual(said(status, "assets"), { message }, `${status}`);
  assert.deepEqual(saveProblem(new Error("a bug"), "assets"), {
    message: BROKEN,
  });
});

test("web: a failed read says whether it is permission or the server", async () => {
  const { ApiError } = await http();
  const { loadProblem, isNotFound } = await messages();
  assert.equal(
    loadProblem(new ApiError(403)),
    "El servidor no permitió ver esta información. Puede que su rol haya cambiado; inténtelo de nuevo.",
  );
  const BROKEN =
    "No se pudo cargar. El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";
  for (const status of [400, 500, 503, 200])
    assert.equal(loadProblem(new ApiError(status)), BROKEN, `${status}`);
  assert.equal(
    loadProblem(new ApiError(null)),
    "No se pudo cargar. No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.",
  );
  assert.equal(isNotFound(new ApiError(404)), true);
  for (const error of [new ApiError(403), new ApiError(null), null])
    assert.equal(isNotFound(error), false);
});

test("web: the read by id keeps the QR code, which other answers lack", async () => {
  const { readAsset } = await assets();
  const coded = { ...ASSET, qrToken: "abcdefghij_KLMNOPQ-012" };
  assert.deepEqual(readAsset({ asset: coded }), coded);
  // The list, creating and editing answer without it.
  assert.deepEqual(readAsset({ asset: ASSET }), ASSET);
  for (const qrToken of [null, 7, {}])
    assert.equal(readAsset({ asset: { ...ASSET, qrToken } }), undefined);
});

test("web: a new code that was not made says why", async () => {
  const { ApiError } = await http();
  const { NotSent } = await import("../apps/web/src/session/session.ts");
  const { qrProblem } = await messages();
  const SERVER =
    "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";
  const UNREACHABLE =
    "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
  const unknown = (reason) =>
    `No se pudo confirmar que se generó un código nuevo. ${reason} Antes de usar la etiqueta, escanéela para comprobar que funciona.`;
  for (const [status, message] of [
    [
      403,
      "No se generó un código nuevo: su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.",
    ],
    [404, "No se generó un código nuevo: el activo ya no existe."],
    [409, "No se generó un código nuevo: el activo está dado de baja."],
    // A refusal the server states leaves no doubt that nothing changed.
    [429, `No se pudo generar un código nuevo. ${SERVER}`],
    // Without an answer that shows the new code or refuses, it may have been
    // made.
    [408, unknown(SERVER)],
    [500, unknown(SERVER)],
    [503, unknown(SERVER)],
    [200, unknown(SERVER)],
    [null, unknown(UNREACHABLE)],
    [502, unknown(UNREACHABLE)],
    [504, unknown(UNREACHABLE)],
  ])
    assert.equal(qrProblem(new ApiError(status)), message, `${status}`);
  assert.equal(
    qrProblem(new NotSent()),
    "No se generó un código nuevo: la sesión cambió.",
  );
  assert.equal(
    qrProblem(new NotSent(new ApiError(null))),
    `No se generó un código nuevo. ${UNREACHABLE}`,
  );
});

test("web: an asset that was retired says when and why", async () => {
  const { readAsset } = await assets();
  const retired = {
    ...ASSET,
    state: "DE_BAJA",
    decommissionedOn: "2026-01-01",
    decommissionReason: "Retirado",
  };
  assert.deepEqual(readAsset({ asset: retired }), retired);
  // One that was not has neither, and one retired by hand may lack them.
  assert.deepEqual(readAsset({ asset: ASSET }), ASSET);
  for (const none of [null, undefined])
    assert.notEqual(
      readAsset({
        asset: { ...ASSET, decommissionedOn: none, decommissionReason: none },
      }),
      undefined,
    );
  for (const wrong of [
    { decommissionedOn: 20260101 },
    { decommissionedOn: {} },
    { decommissionReason: 7 },
    { decommissionReason: ["x"] },
  ])
    assert.equal(
      readAsset({ asset: { ...ASSET, ...wrong } }),
      undefined,
      JSON.stringify(wrong),
    );
});

/** What is said when the end of an asset was asked for and was not made. */
async function endProblems() {
  const { ApiError } = await http();
  const { NotSent } = await import("../apps/web/src/session/session.ts");
  const messages_ = await messages();
  const SERVER =
    "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";
  const UNREACHABLE =
    "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
  const FORBIDDEN =
    "su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.";
  return { ApiError, NotSent, ...messages_, SERVER, UNREACHABLE, FORBIDDEN };
}

test("web: a baja that was not made says why", async () => {
  const {
    ApiError,
    NotSent,
    decommissionProblem,
    SERVER,
    UNREACHABLE,
    FORBIDDEN,
  } = await endProblems();
  const not = "No se registró la baja";
  const unknown = (reason) =>
    `No se pudo confirmar que se registró la baja. ${reason} Antes de intentarlo de nuevo, revise si el activo figura dado de baja.`;
  for (const [status, message] of [
    [
      400,
      `${not}: el servidor no aceptó la fecha o el motivo. Revíselos e inténtelo de nuevo.`,
    ],
    [403, `${not}: ${FORBIDDEN}`],
    [404, `${not}: el activo ya no existe.`],
    [409, `${not}: el activo ya está dado de baja.`],
    // A refusal the server states leaves no doubt that nothing changed.
    [429, `No se pudo registrar la baja. ${SERVER}`],
    // Without an answer that shows the baja or refuses, it may have been made.
    [408, unknown(SERVER)],
    [500, unknown(SERVER)],
    [503, unknown(SERVER)],
    [200, unknown(SERVER)],
    [null, unknown(UNREACHABLE)],
    [502, unknown(UNREACHABLE)],
    [504, unknown(UNREACHABLE)],
  ])
    assert.equal(
      decommissionProblem(new ApiError(status)),
      message,
      `${status}`,
    );
  assert.equal(decommissionProblem(new NotSent()), `${not}: la sesión cambió.`);
  assert.equal(
    decommissionProblem(new NotSent(new ApiError(null))),
    `${not}. ${UNREACHABLE}`,
  );
});

test("web: a deletion that was not made says why", async () => {
  const { ApiError, NotSent, deleteProblem, SERVER, UNREACHABLE, FORBIDDEN } =
    await endProblems();
  const not = "No se eliminó el activo";
  const unknown = (reason) =>
    `No se pudo confirmar que se eliminó el activo. ${reason} Antes de intentarlo de nuevo, revise si sigue en la lista.`;
  for (const [status, message] of [
    [403, `${not}: ${FORBIDDEN}`],
    [404, `${not}: ya no existe.`],
    [409, `${not}: está dado de baja y no se puede eliminar.`],
    [429, `No se pudo eliminar el activo. ${SERVER}`],
    [408, unknown(SERVER)],
    [500, unknown(SERVER)],
    [200, unknown(SERVER)],
    [null, unknown(UNREACHABLE)],
    [502, unknown(UNREACHABLE)],
    [504, unknown(UNREACHABLE)],
  ])
    assert.equal(deleteProblem(new ApiError(status)), message, `${status}`);
  assert.equal(deleteProblem(new NotSent()), `${not}: la sesión cambió.`);
  assert.equal(
    deleteProblem(new NotSent(new ApiError(null))),
    `${not}. ${UNREACHABLE}`,
  );
});
