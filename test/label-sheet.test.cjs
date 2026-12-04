const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/reportes";
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const domain = load(`${MODULE}/dominio/label-sheet.ts`);

const ID = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
const OTHER = "0f3c9a52-7b1e-4d8a-9c64-2e5f81a07b33";
const uuid = (number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

function sheet(assets = []) {
  const asked = [];
  const rendered = [];
  const application = load(`${MODULE}/aplicacion/labels.ts`, {
    "../../inventario": {
      listAssetsForLabels: async (_db, ...inputs) => {
        asked.push(plain(inputs));
        return assets;
      },
    },
    "../../../common/organization-scope": { canonicalOrganizationId },
    "../dominio/label-sheet": domain,
  });
  const renderer = {
    render: async (size, labels) => {
      rendered.push(plain({ size, labels }));
      return "the document";
    },
  };
  const make = (request) =>
    application.makeLabelSheet(
      "db",
      renderer,
      "https://app.example.test/",
      "org-1",
      request,
    );
  return { ...application, asked, rendered, make };
}

const tooled = (code) => ({ code, name: `N ${code}`, qrToken: `t-${code}` });

test("labels: a request names a size and one way of choosing", () => {
  const { readLabelRequest } = sheet();
  assert.deepEqual(plain(readLabelRequest({ size: 2, assetIds: [ID] })), {
    size: 2,
    selection: { assetIds: [ID] },
  });
  assert.deepEqual(plain(readLabelRequest({ size: 3, placeId: ID })), {
    size: 3,
    selection: { placeId: ID },
  });
  assert.deepEqual(plain(readLabelRequest({ size: 5, containerId: ID })), {
    size: 5,
    selection: { containerId: ID },
  });
});

test("labels: identifiers are read as one form and each asset once", () => {
  const { readLabelRequest } = sheet();
  assert.deepEqual(
    plain(
      readLabelRequest({
        size: 3,
        assetIds: [ID.toUpperCase(), OTHER, ID],
      }),
    ),
    { size: 3, selection: { assetIds: [ID, OTHER] } },
  );
  assert.deepEqual(
    plain(readLabelRequest({ size: 3, placeId: ID.toUpperCase() })),
    { size: 3, selection: { placeId: ID } },
  );
});

test("labels: anything else is no request", () => {
  const { readLabelRequest, InvalidLabelRequest } = sheet();
  for (const sent of [
    {},
    { size: 3 },
    { assetIds: [ID] },
    { size: 4, assetIds: [ID] },
    { size: "3", assetIds: [ID] },
    { size: 3, assetIds: [] },
    { size: 3, assetIds: ID },
    { size: 3, assetIds: [ID, "not-one"] },
    { size: 3, assetIds: [ID, 7] },
    { size: 3, placeId: "not-one" },
    { size: 3, placeId: null },
    { size: 3, containerId: [ID] },
    { size: 3, placeId: ID, containerId: OTHER },
    { size: 3, assetIds: [ID], placeId: ID },
    { size: 3, assetIds: [ID], extra: true },
  ])
    assert.throws(
      () => readLabelRequest(sent),
      InvalidLabelRequest,
      JSON.stringify(sent),
    );
});

test("labels: at most 500 can be named", () => {
  const { readLabelRequest, TooManyLabels } = sheet();
  const many = (count) =>
    Array.from({ length: count }, (_, at) => uuid(at + 1));
  assert.equal(
    readLabelRequest({ size: 3, assetIds: many(500) }).selection.assetIds
      .length,
    500,
  );
  assert.throws(
    () => readLabelRequest({ size: 3, assetIds: many(501) }),
    TooManyLabels,
  );
  // Repeated names are one asset, so these are 500.
  assert.equal(
    readLabelRequest({ size: 3, assetIds: [...many(500), uuid(1)] }).selection
      .assetIds.length,
    500,
  );
});

test("labels: a QR carries the public address and the token, and nothing else", async () => {
  const { make, asked, rendered } = sheet([tooled("B-10"), tooled("B-2")]);
  const request = { size: 5, selection: { placeId: ID } };
  assert.equal(await make(request), "the document");
  assert.deepEqual(asked, [["org-1", { placeId: ID }, 500]]);
  assert.deepEqual(rendered, [
    {
      size: 5,
      // By code, as a person counts: 2 before 10.
      labels: [
        {
          code: "B-2",
          name: "N B-2",
          address: "https://app.example.test/q/t-B-2",
        },
        {
          code: "B-10",
          name: "N B-10",
          address: "https://app.example.test/q/t-B-10",
        },
      ],
    },
  ]);
});

test("labels: codes that count the same keep one order, however they are read", async () => {
  for (const codes of [
    ["A-1", "A-01"],
    ["A-01", "A-1"],
  ]) {
    const { make, rendered } = sheet(codes.map(tooled));
    await make({ size: 3, selection: { containerId: ID } });
    assert.deepEqual(
      rendered[0].labels.map(({ code }) => code),
      ["A-01", "A-1"],
    );
  }
});

test("labels: nothing to label and too much to label make no document", async () => {
  const request = { size: 3, selection: { containerId: ID } };
  const empty = sheet([]);
  await assert.rejects(empty.make(request), empty.NothingToLabel);
  const full = sheet(Array.from({ length: 501 }, (_, at) => tooled(`A-${at}`)));
  await assert.rejects(full.make(request), full.TooManyLabels);
  assert.deepEqual([empty.rendered, full.rendered], [[], []]);
  const whole = sheet(
    Array.from({ length: 500 }, (_, at) => tooled(`A-${at}`)),
  );
  await whole.make(request);
  assert.equal(whole.rendered[0].labels.length, 500);
});
