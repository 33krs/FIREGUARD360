const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const person = () => import("../apps/web/src/inventory/people/person.ts");
const member = () => import("../apps/web/src/inventory/people/member.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const organizations = () =>
  import("../apps/web/src/organizations/organizations.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");
const http = () => import("../apps/web/src/api/http.ts");

/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";

const ANA = {
  id: "p-1",
  name: "Ana Pérez",
  rut: "12345678-5",
  active: true,
  userId: null,
};
const JOSE = {
  id: "p-2",
  name: "José Núñez",
  rut: "6000000-K",
  active: false,
  userId: "m-1",
};
const KEVIN = {
  id: "p-3",
  name: "Kevin Soto",
  rut: "7654321-6",
  active: true,
  userId: null,
};

test("web: the people have their own addresses in Spanish", async () => {
  const { inventoryPaths } = await paths();
  const at = inventoryPaths("o-1");
  assert.deepEqual(
    [at.people, at.newPerson, at.editPerson("p-1")],
    [
      "/organizaciones/o-1/personas",
      "/organizaciones/o-1/personas/nueva",
      "/organizaciones/o-1/personas/p-1/editar",
    ],
  );
});

test("web: only an administrator is offered the link with a member", async () => {
  const { canLinkMembers } = await organizations();
  assert.deepEqual(
    [
      "Administrador",
      "EncargadoMaterial",
      "Operador",
      "Consulta",
      "administrador",
      "toString",
    ].map(canLinkMembers),
    [true, false, false, false, false, false],
  );
});

test("web: the people are read whole, or refused", async () => {
  const { readPeople } = await person();
  assert.deepEqual(readPeople({ people: [ANA, JOSE] }), [ANA, JOSE]);
  assert.deepEqual(readPeople({ people: [] }), []);
  for (const body of [
    undefined,
    null,
    "<!doctype html>",
    {},
    { people: {} },
    { people: [null] },
  ])
    assert.equal(readPeople(body), undefined, JSON.stringify(body));
  for (const wrong of [
    { id: 1 },
    { name: undefined },
    { rut: 5 },
    { rut: undefined },
    { active: "true" },
    { active: undefined },
    { userId: undefined },
    { userId: 7 },
  ])
    assert.equal(
      readPeople({ people: [ANA, { ...ANA, ...wrong }] }),
      undefined,
      JSON.stringify(wrong),
    );
});

test("web: the members are read whole, or refused", async () => {
  const { readMembers, memberLabel } = await member();
  const admin = { id: "m-1", email: "ana@example.test", role: "Administrador" };
  const pending = { id: "m-2", email: null, role: "Operador" };
  assert.deepEqual(readMembers({ members: [admin, pending] }), [
    admin,
    pending,
  ]);
  for (const body of [
    undefined,
    {},
    { members: [null] },
    { members: [{ id: "m-1", role: "Operador" }] },
    { members: [{ id: "m-1", email: 5, role: "Operador" }] },
  ])
    assert.equal(readMembers(body), undefined, JSON.stringify(body));
  assert.equal(memberLabel(admin), "ana@example.test (Administrador)");
  assert.equal(memberLabel(pending), "Sin cuenta (Operador)");
});

test("web: a RUT is shown with its dots and hyphen", async () => {
  const { rutLabel } = await person();
  assert.equal(rutLabel("12345678-5"), "12.345.678-5");
  assert.equal(rutLabel("6000000-K"), "6.000.000-K");
  // What the web cannot format is shown as the API says it.
  assert.equal(rutLabel("sin rut"), "sin rut");
});

test("web: the people are searched by name or by RUT", async () => {
  const { matchPeople } = await person();
  const all = [ANA, JOSE, KEVIN];
  const found = (search) => matchPeople(all, search).map(({ id }) => id);
  // Nothing typed, nothing filtered: the order of the API stays.
  assert.deepEqual(found(""), ["p-1", "p-2", "p-3"]);
  assert.deepEqual(found("   "), ["p-1", "p-2", "p-3"]);
  // The name: capitals, accents and spaces around do not matter.
  assert.deepEqual(found("ana"), ["p-1"]);
  assert.deepEqual(found("  PEREZ "), ["p-1"]);
  assert.deepEqual(found("jose nunez"), ["p-2"]);
  assert.deepEqual(found("soto"), ["p-3"]);
  // The RUT: with or without dots, hyphen, or the check digit.
  assert.deepEqual(found("12.345.678-5"), ["p-1"]);
  assert.deepEqual(found("12345678"), ["p-1"]);
  assert.deepEqual(found("12.345"), ["p-1"]);
  assert.deepEqual(found("6.000.000-k"), ["p-2"]);
  assert.deepEqual(found("7654321"), ["p-3"]);
  // A name with a K in it is not a search for every RUT that ends in K.
  assert.deepEqual(found("kevin"), ["p-3"]);
  assert.deepEqual(found("k"), ["p-3"]);
  // A name is not looked for in the RUT, nor a RUT in the name.
  assert.deepEqual(found("zzz"), []);
  assert.deepEqual(found("99999999"), []);
  // Inactive people are found too: the list shows them marked.
  assert.deepEqual(found("nunez"), ["p-2"]);
});

test("web: a new person is read from the form", async () => {
  const { readPersonForm } = await person();
  assert.deepEqual(readPersonForm(typed({}), undefined, false), {
    errors: { name: "Escriba el nombre.", rut: "Escriba el RUT." },
    body: {},
  });
  assert.deepEqual(
    readPersonForm(typed({ name: "Ana", rut: "12345678" }), undefined, false)
      .errors,
    {
      rut: "El RUT no es válido. Escríbalo con su guion y su dígito verificador, por ejemplo 12.345.678-5.",
    },
  );
  assert.deepEqual(
    readPersonForm(
      typed({ name: "Ana", rut: "12.345.678-4" }),
      undefined,
      false,
    ).errors.rut,
    "El RUT no es válido. Escríbalo con su guion y su dígito verificador, por ejemplo 12.345.678-5.",
  );
  assert.deepEqual(
    readPersonForm(
      typed({ name: "x".repeat(101), rut: "1-9" }),
      undefined,
      false,
    ).errors,
    { name: "Use hasta 100 caracteres." },
  );
  // What is sent is the RUT as the API stores it, and the name trimmed.
  assert.deepEqual(
    readPersonForm(
      typed({ name: " Ana Pérez ", rut: " 12.345.678-5 " }),
      undefined,
      false,
    ),
    { errors: {}, body: { name: "Ana Pérez", rut: "12345678-5" } },
  );
  assert.deepEqual(
    readPersonForm(
      typed({ name: "José", rut: "6.000.000-k" }),
      undefined,
      false,
    ).body.rut,
    "6000000-K",
  );
});

test("web: the member of a new person is sent only when it was offered and chosen", async () => {
  const { readPersonForm } = await person();
  const fields = { name: "Ana", rut: "12345678-5", userId: "m-1" };
  // Not offered, so not read, whatever the form held.
  assert.deepEqual(readPersonForm(typed(fields), undefined, false).body, {
    name: "Ana",
    rut: "12345678-5",
  });
  assert.deepEqual(readPersonForm(typed(fields), undefined, true).body, {
    name: "Ana",
    rut: "12345678-5",
    userId: "m-1",
  });
  assert.deepEqual(
    readPersonForm(typed({ ...fields, userId: "" }), undefined, true).body,
    { name: "Ana", rut: "12345678-5" },
  );
  // A new person is always active: the form has no such field to send.
  assert.equal(
    "active" in
      readPersonForm(typed({ ...fields, active: "on" }), undefined, true).body,
    false,
  );
});

/** The form of a person as it opens: the RUT shown as the list shows it. */
const opened = (before, rutLabel) => ({
  name: before.name,
  rut: rutLabel(before.rut),
  userId: before.userId ?? "",
  ...(before.active && { active: "on" }),
});

test("web: an edit sends only what changed", async () => {
  const { readPersonForm, rutLabel } = await person();
  const edit = (before, fields, linking = false) =>
    readPersonForm(
      typed({ ...opened(before, rutLabel), ...fields }),
      before,
      linking,
    );

  assert.deepEqual(edit(ANA, {}), { errors: {}, body: {} });
  assert.deepEqual(edit(JOSE, {}, true), { errors: {}, body: {} });
  assert.deepEqual(edit(ANA, { name: "Ana María" }).body, {
    name: "Ana María",
  });
  // The RUT written another way is the same RUT.
  assert.deepEqual(edit(ANA, { rut: "12345678-5" }).body, {});
  assert.deepEqual(edit(JOSE, { rut: "6000000-k" }, true).body, {});
  assert.deepEqual(edit(ANA, { rut: "7.654.321-6" }).body, {
    rut: "7654321-6",
  });
  // Making a person inactive, and active again, is the checkbox.
  assert.deepEqual(edit(ANA, { active: "" }).body, { active: false });
  assert.deepEqual(edit(JOSE, { active: "on" }, true).body, { active: true });
  assert.deepEqual(edit(ANA, { name: "", rut: "x" }).errors, {
    name: "Escriba el nombre.",
    rut: "El RUT no es válido. Escríbalo con su guion y su dígito verificador, por ejemplo 12.345.678-5.",
  });
});

test("web: the member of a person changes only for who was offered it", async () => {
  const { readPersonForm, rutLabel } = await person();
  const edit = (before, fields, linking) =>
    readPersonForm(
      typed({ ...opened(before, rutLabel), ...fields }),
      before,
      linking,
    ).body;

  // Not offered: the form held no member, and that is no unlinking.
  assert.deepEqual(edit(JOSE, { userId: "" }, false), {});
  assert.deepEqual(edit(JOSE, { userId: "m-9" }, false), {});
  // Offered: the choice is what is sent, "" being no member.
  assert.deepEqual(edit(JOSE, { userId: "" }, true), { userId: null });
  assert.deepEqual(edit(JOSE, { userId: "m-9" }, true), { userId: "m-9" });
  assert.deepEqual(edit(JOSE, { userId: "m-1" }, true), {});
  assert.deepEqual(edit(ANA, { userId: "m-1" }, true), { userId: "m-1" });
  assert.deepEqual(edit(ANA, { userId: "" }, true), {});
});

test("web: a failed save of a person is explained next to the form", async () => {
  const { ApiError } = await http();
  const { saveProblem } = await messages();
  const said = (status, reason) =>
    saveProblem(new ApiError(status, reason), "people");

  assert.deepEqual(said(409, "A person with that RUT already exists"), {
    field: "rut",
    message: "Ya hay una persona con ese RUT.",
  });
  assert.deepEqual(
    said(409, "That member is already linked to another person"),
    {
      field: "userId",
      message: "Esa cuenta ya está vinculada a otra persona.",
    },
  );
  // Any other conflict is a RUT, which is what a person can be refused for.
  assert.deepEqual(said(409), {
    field: "rut",
    message: "Ya hay una persona con ese RUT.",
  });
  assert.deepEqual(said(404), {
    message:
      "No se guardó: la persona, o la cuenta que quiso vincular, ya no existe.",
  });
});

test("web: the reasons it reads are the ones the API gives", () => {
  // The web tells conflicts apart by their reason, so a reason reworded in
  // the API would turn one message into the other without any test noticing.
  const service = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/organizaciones/aplicacion/people.ts",
    ),
    "utf8",
  );
  for (const reason of [
    "A person with that RUT already exists",
    "That member is already linked to another person",
    "That person was erased",
    "That person is linked to a member",
    "That person still holds assets",
  ])
    assert.ok(service.includes(`"${reason}"`), reason);
});

const ERASED = {
  id: "p-4",
  name: "Persona eliminada",
  rut: null,
  active: false,
  userId: null,
};

test("web: an erased person is read, listed and found by name only", async () => {
  const { readPeople, matchPeople, rutLabel } = await person();
  assert.deepEqual(readPeople({ people: [ANA, ERASED] }), [ANA, ERASED]);
  assert.equal(rutLabel(null), "Sin RUT");
  assert.deepEqual(matchPeople([ANA, ERASED], "eliminada"), [ERASED]);
  assert.deepEqual(matchPeople([ANA, ERASED], "12345678"), [ANA]);
});

test("web: why a person's data cannot be erased yet is said", async () => {
  const { erasureBlock } = await person();
  assert.equal(erasureBlock(ANA, 0), undefined);
  assert.match(erasureBlock(ANA, 2), /devuelva/);
  assert.match(erasureBlock({ ...ANA, userId: "m-1" }, 0), /cuenta/);
});

test("web: a refused or unconfirmed erasure says what happened", async () => {
  const { erasureProblem } = await messages();
  const { ApiError } = await http();
  const said = (status, reason) => erasureProblem(new ApiError(status, reason));
  assert.match(said(409, "That person still holds assets"), /material/);
  assert.match(said(409, "That person is linked to a member"), /cuenta/);
  assert.match(said(403), /^No se eliminaron los datos: /);
  assert.match(said(404), /no existe/);
  assert.match(erasureProblem(new Error("x")), /No se pudo confirmar/);
});

test("web: saving a person erased meanwhile says so, not that the RUT is taken", async () => {
  const { saveProblem } = await messages();
  const { ApiError } = await http();
  const error = new ApiError(409, "That person was erased");
  assert.deepEqual(saveProblem(error, "people", true), {
    message:
      "No se guardó: los datos personales de esta persona fueron eliminados.",
  });
});
