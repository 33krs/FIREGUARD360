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

const photo = () => import("../apps/web/src/inventory/assets/photo.ts");
const store = () => import("../apps/web/src/inventory/inventory-store.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const ASSET = "33333333-3333-4333-8333-333333333333";
const ID = "44444444-4444-4444-8444-444444444444";
const ROUTE = `/api/v1/organizations/${ORG}/assets/${ASSET}/photos`;
const PHOTO = { id: ID, main: true, url: "https://photos.test/a.webp?signed" };
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "Administrador" }],
};

const answer = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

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

const asAna = (change) => ({ account: "a-1", assetId: ASSET, ...change });

/** A client that shows Ana's session, as the screens do. */
async function showingAna(client = new QueryClient()) {
  const { sessionQuery } =
    await import("../apps/web/src/session/session-store.ts");
  await client.fetchQuery(sessionQuery);
  return client;
}

test("web photos: only an answer with every photo whole is read", async () => {
  const { readPhotos, readPhoto } = await photo();
  assert.deepEqual(readPhotos({ photos: [PHOTO] }), [PHOTO]);
  assert.deepEqual(readPhotos({ photos: [] }), []);
  for (const wrong of [
    undefined,
    {},
    { photos: [{ ...PHOTO, main: "yes" }] },
    { photos: [{ ...PHOTO, url: undefined }] },
    { photos: [{ ...PHOTO, id: 1 }] },
  ])
    assert.equal(readPhotos(wrong), undefined);
  assert.deepEqual(readPhoto({ photo: PHOTO }), PHOTO);
  assert.equal(readPhoto({ photo: { id: ID } }), undefined);
  assert.equal(readPhoto(PHOTO), undefined);
});

test("web photos: the limits and the types are the API's", async () => {
  const { MAX_PHOTOS, MAX_PHOTO_BYTES, PHOTO_TYPES } = await photo();
  assert.equal(MAX_PHOTOS, 5);
  assert.equal(MAX_PHOTO_BYTES, 10 * 1024 * 1024);
  // Declared on the form, so that a phone hands over a JPEG.
  assert.equal(PHOTO_TYPES, "image/jpeg,image/png,image/webp");
  const domain = fs.readFileSync(
    path.join(__dirname, "../apps/api/src/modules/inventario/dominio/photo.ts"),
    "utf8",
  );
  assert.match(domain, /MAX_PHOTOS_PER_ASSET = 5;/);
  assert.match(domain, /MAX_PHOTO_BYTES = 10 \* 1024 \* 1024;/);
});

test("web photos: the list is read for its asset and kept no longer than the screen", async (t) => {
  const { inventoryKey, photosQuery, assetQuery } = await store();
  const query = photosQuery(ORG, ASSET);
  // Under the organization, apart from the asset's own key.
  assert.deepEqual(query.queryKey, [...inventoryKey(ORG), "photos", ASSET]);
  assert.notEqual(query.queryKey[2], assetQuery(ORG, ASSET).queryKey[2]);
  // The addresses stop working in minutes.
  assert.equal(query.gcTime, 0);
  const asked = server(t, () => answer(200, { photos: [PHOTO] }));
  const client = new QueryClient();
  assert.deepEqual(await client.fetchQuery(query), [PHOTO]);
  assert.deepEqual(
    asked.map(({ route }) => route),
    [`GET ${ROUTE}`],
  );
});

test("web photos: an upload sends the file alone, in the field photo, and may take minutes", async (t) => {
  const { addPhoto } = await store();
  const limits = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => {
    limits.push(ms);
    return timeout(ms);
  });
  const asked = server(t, () => answer(201, { photo: PHOTO }));
  const file = new Blob(["image"], { type: "image/png" });
  const client = await showingAna();
  limits.length = 0;
  await addPhoto(client, ORG, asAna({ file }));
  assert.equal(asked.length, 1);
  assert.equal(asked[0].route, `POST ${ROUTE}`);
  const { body, headers } = asked[0].init;
  assert.ok(body instanceof FormData);
  assert.deepEqual([...body.keys()], ["photo"]);
  assert.equal(await body.get("photo").text(), "image");
  // The browser writes the content type, with its boundary.
  assert.equal(headers, undefined);
  // The session first, as usual; the file may take as long as the API waits.
  assert.deepEqual(limits, [20_000, 5 * 60_000]);
});

test("web photos: the other requests keep the usual time limit", async (t) => {
  const { request } = await http();
  const limits = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => {
    limits.push(ms);
    return timeout(ms);
  });
  t.mock.method(globalThis, "fetch", async () => answer(200, {}));
  await request("/api/v1/session");
  await request("/api/v1/session", {}, 90_000);
  assert.deepEqual(limits, [20_000, 90_000]);
});

test("web photos: choosing and removing send no body, and a success must show it was done", async (t) => {
  const { chooseMainPhoto, removePhoto, addPhoto } = await store();
  let reply = () => answer(200, { photo: PHOTO });
  const asked = server(t, () => reply());
  const client = await showingAna();
  await chooseMainPhoto(client, ORG, asAna({ photoId: ID }));
  reply = () => answer(200, { deleted: true });
  await removePhoto(client, ORG, asAna({ photoId: ID }));
  assert.deepEqual(
    asked.map(({ route }) => route),
    [`POST ${ROUTE}/${ID}/main`, `DELETE ${ROUTE}/${ID}`],
  );
  for (const { init } of asked) assert.equal(init.body, undefined);

  // A success that cannot be understood, such as a proxy's page.
  const unread = (error) => error.status === 200;
  reply = () => answer(200, {});
  const file = new Blob(["image"]);
  await assert.rejects(addPhoto(client, ORG, asAna({ file })), unread);
  await assert.rejects(
    removePhoto(client, ORG, asAna({ photoId: ID })),
    unread,
  );
  reply = () => answer(200, { photo: { ...PHOTO, main: false } });
  await assert.rejects(
    chooseMainPhoto(client, ORG, asAna({ photoId: ID })),
    unread,
  );
});

test("web photos: nothing is sent once the account is no longer the one that asked", async (t) => {
  const { addPhoto, chooseMainPhoto, removePhoto } = await store();
  const asked = server(t, () => answer(200, {}));
  const client = await showingAna();
  const other = { account: "b-1", assetId: ASSET, photoId: ID };
  for (const change of [
    addPhoto(client, ORG, { ...other, file: new Blob(["image"]) }),
    chooseMainPhoto(client, ORG, other),
    removePhoto(client, ORG, other),
  ])
    await assert.rejects(change, { name: "NotSent" });
  assert.deepEqual(asked, []);
});

test("web photos: each failure says whether the change was made and why not", async () => {
  const { photoProblem } = await messages();
  const { ApiError } = await http();
  const { NotSent } = await session();
  const said = (status, reason, change = "add") =>
    photoProblem(new ApiError(status, reason), change);
  const not = "No se agregó la fotografía";

  assert.equal(
    said(400, "The image could not be read"),
    `${not}: el archivo no se pudo leer como imagen.`,
  );
  assert.match(said(403), /^No se agregó la fotografía: su cuenta no tiene/);
  assert.equal(said(404), `${not}: el activo ya no existe.`);
  assert.equal(
    said(404, undefined, "main"),
    "No se cambió la fotografía principal: la fotografía o el activo ya no existe.",
  );
  assert.equal(
    said(409, "An asset can have at most 5 photos"),
    `${not}: el activo ya tiene 5 fotografías, el máximo.`,
  );
  assert.equal(
    said(409, "A decommissioned asset cannot be edited", "remove"),
    "No se quitó la fotografía: el activo está dado de baja.",
  );
  assert.equal(
    said(413, "The file is larger than 10 MB"),
    `${not}: el archivo pesa más de 10 MB.`,
  );
  assert.equal(
    said(413, "The image is too large"),
    `${not}: la imagen tiene demasiados píxeles.`,
  );
  // Something in between, such as a proxy, gives no reason.
  assert.equal(
    said(413),
    `${not}: el archivo es demasiado grande para el servidor.`,
  );
  assert.equal(said(415), `${not}: solo se aceptan imágenes JPEG, PNG o WebP.`);
  assert.equal(
    said(429),
    `${not}: usted ya tiene varias subidas en curso. Espere unos segundos e inténtelo de nuevo.`,
  );
  assert.equal(
    said(503),
    `${not}: el servidor no pudo atenderlo ahora. Espere unos segundos, revise las fotografías e inténtelo de nuevo.`,
  );
  // Without a refusal the change may have been made: sending again could add
  // the same photo twice.
  for (const status of [null, 200, 408, 500, 502, 504])
    assert.match(
      said(status),
      /^No se pudo confirmar que se agregó la fotografía\. .* Antes de intentarlo de nuevo, revise las fotografías\.$/,
    );
  assert.equal(
    photoProblem(new NotSent(), "remove"),
    "No se quitó la fotografía: la sesión cambió.",
  );
});

test("web photos: the reasons told apart are the ones the API gives", () => {
  const read = (file) =>
    fs.readFileSync(
      path.join(__dirname, "../apps/api/src/modules/inventario", file),
      "utf8",
    );
  assert.match(
    read("aplicacion/photos.ts"),
    /`An asset can have at most \$\{MAX_PHOTOS_PER_ASSET\} photos`/,
  );
  assert.match(read("http/photo-upload.ts"), /"The file is larger than 10 MB"/);
  assert.match(read("http/photo-controller.ts"), /"The image is too large"/);
});
