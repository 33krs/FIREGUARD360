const test = require("node:test");
const assert = require("node:assert/strict");

const { DOMException } = globalThis;

const scanned = () => import("../apps/web/src/inventory/scan/scanned-code.ts");
const camera = () => import("../apps/web/src/inventory/scan/camera.ts");

const ORIGIN = "https://fireguard.example";
const TOKEN = "abcdefghij_KLMNOPQ-012";

test("web: a scanned code of this application gives its own address", async () => {
  const { scannedAddress } = await scanned();
  assert.equal(scannedAddress(`${ORIGIN}/q/${TOKEN}`, ORIGIN), `/q/${TOKEN}`);
});

test("web: any other scanned code is not followed", async () => {
  const { scannedAddress } = await scanned();
  for (const text of [
    "",
    TOKEN,
    `/q/${TOKEN}`,
    `http://fireguard.example/q/${TOKEN}`,
    `https://otro.example/q/${TOKEN}`,
    `${ORIGIN}.otro.example/q/${TOKEN}`,
    `${ORIGIN}@otro.example/q/${TOKEN}`,
    `${ORIGIN}/organizaciones`,
    `${ORIGIN}/q/`,
    `${ORIGIN}/q/${TOKEN.slice(1)}`,
    `${ORIGIN}/q/${TOKEN}a`,
    `${ORIGIN}/q/${TOKEN}/`,
    `${ORIGIN}/q/${TOKEN}?a=1`,
    `${ORIGIN}/q/${TOKEN}#a`,
    `${ORIGIN}/q/../organizaciones`,
    ` ${ORIGIN}/q/${TOKEN}`,
    `javascript:alert(1)//${ORIGIN}/q/${TOKEN}`,
  ])
    assert.equal(scannedAddress(text, ORIGIN), undefined, text);
});

test("web: a camera that cannot be used is explained", async () => {
  const { cameraProblem, CameraLost, NoCameraAccess, ReaderNotLoaded } =
    await camera();
  const says = (error, expected) =>
    assert.match(cameraProblem(error), expected, error.name);
  const named = (name) => new DOMException("", name);
  for (const name of ["NotAllowedError", "SecurityError"])
    says(named(name), /^No se permitió usar la cámara\./);
  for (const name of ["NotFoundError", "OverconstrainedError"])
    says(named(name), /^No se encontró una cámara en este dispositivo\./);
  for (const name of ["NotReadableError", "AbortError"])
    says(named(name), /^No se pudo usar la cámara\. Cierre otras aplicaciones/);
  says(new NoCameraAccess(), /HTTPS/);
  says(new CameraLost(), /^Se interrumpió el uso de la cámara\./);
  says(
    new ReaderNotLoaded(),
    /^No se pudo cargar el lector de códigos\. Recargue la página/,
  );
  says(new Error("anything"), /^No se pudo abrir la cámara\./);
});
