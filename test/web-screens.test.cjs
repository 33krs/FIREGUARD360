const test = require("node:test");
const assert = require("node:assert/strict");

const http = () => import("../apps/web/src/api/http.ts");
const messages = () => import("../apps/web/src/session/messages.ts");
const organizations = () =>
  import("../apps/web/src/organizations/organizations.ts");

const UNREACHABLE =
  "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
const SERVER =
  "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";

test("web: a failed login says what happened", async () => {
  const { ApiError } = await http();
  const { loginProblem } = await messages();
  for (const [status, message] of [
    [401, "El correo o la contraseña no son correctos."],
    [429, "Demasiados intentos. Espere unos minutos e inténtelo de nuevo."],
    [
      403,
      "El servidor rechazó la solicitud. Compruebe que la dirección de esta página es la correcta.",
    ],
    [null, UNREACHABLE],
    [502, UNREACHABLE],
    // The API's own answer when it cannot check a session.
    [503, SERVER],
    [504, UNREACHABLE],
    [500, SERVER],
    [404, SERVER],
    [400, SERVER],
  ])
    assert.equal(loginProblem(new ApiError(status)), message, `${status}`);
  assert.equal(loginProblem(new Error("a bug")), SERVER);
});

test("web: other failures tell no answer from a broken one", async () => {
  const { ApiError } = await http();
  const { serverProblem, signOutProblem } = await messages();
  for (const [status, message] of [
    [null, UNREACHABLE],
    [502, UNREACHABLE],
    [503, SERVER],
    [504, UNREACHABLE],
    [500, SERVER],
    [200, SERVER],
    // Nothing but a login can get a password wrong.
    [401, SERVER],
    [429, SERVER],
  ]) {
    const error = new ApiError(status);
    assert.equal(serverProblem(error), message, `${status}`);
    assert.equal(
      signOutProblem(error),
      `No se pudo cerrar la sesión. ${message}`,
    );
  }
});

test("web: only a single organization opens without asking", async () => {
  const { onlyOrganization, findOrganization, organizationPath, roleLabel } =
    await organizations();
  const first = { id: "0a0a", name: "Primera", role: "Consulta" };
  const second = { id: "0b0b", name: "Segunda", role: "Operador" };
  assert.equal(onlyOrganization([]), null);
  assert.equal(onlyOrganization([first]), first);
  assert.equal(onlyOrganization([first, second]), null);

  assert.equal(organizationPath("0a0a"), "/organizaciones/0a0a");
  assert.equal(findOrganization([first, second], "0b0b"), second);
  // The API reads identifiers ignoring case, and so does the address.
  assert.equal(findOrganization([first, second], "0B0B"), second);
  assert.equal(findOrganization([first], "0b0b"), undefined);
  assert.equal(findOrganization([first], undefined), undefined);

  assert.deepEqual(
    [
      "Consulta",
      "Operador",
      "EncargadoMaterial",
      "Administrador",
      "Nuevo",
      "toString",
    ].map(roleLabel),
    [
      "Consulta",
      "Operador",
      "Encargado de material",
      "Administrador",
      "Nuevo",
      "toString",
    ],
  );
});
