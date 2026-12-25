const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const { buildAlertMessage } = load("modules/alertas/aplicacion/message.ts");

const URL = "https://app.example.test/";
const alert = (kind, stage, code, referenceOn, planName = null) => ({
  kind,
  stage,
  code,
  name: `Asset ${code}`,
  referenceOn,
  planName,
});
const summary = (alerts) =>
  buildAlertMessage(URL, {
    to: "material@example.test",
    organizationName: "Primera Compañía",
    day: "2026-12-24",
    alerts,
  });

test("S4, S6.5: one email with every new alert, grouped, the failures first", () => {
  const message = summary([
    alert("PRESTAMO", "VENCIDO", "L-1", "2026-12-20"),
    alert("MANTENCION", "DIAS_30", "M-2", "2027-01-20", "Anual"),
    alert("MANTENCION", "VENCIDO", "M-1", "2026-12-01", "Mensual"),
    alert("VENCIMIENTO", "DIAS_7", "V-2", "2026-12-30"),
    alert("VENCIMIENTO", "VENCIDO", "V-1", "2026-12-23"),
    alert("INSPECCION", "INMEDIATA", "I-1", "2026-12-23"),
  ]);
  assert.deepEqual(plain(message), {
    to: "material@example.test",
    subject: "6 avisos nuevos en Primera Compañía - FireGuard360",
    text: [
      "Avisos nuevos de Primera Compañía al 24 de diciembre de 2026.",
      "",
      "Inspecciones con falla crítica",
      "- I-1 Asset I-1: falló la inspección del 23 de diciembre de 2026",
      "",
      "Mantenciones",
      "- M-1 Asset M-1: «Mensual» venció el 1 de diciembre de 2026",
      "- M-2 Asset M-2: «Anual» vence el 20 de enero de 2027",
      "",
      "Activos por vencer o vencidos",
      "- V-1 Asset V-1: venció el 23 de diciembre de 2026",
      "- V-2 Asset V-2: vence el 30 de diciembre de 2026",
      "",
      "Préstamos no devueltos",
      "- L-1 Asset L-1: debía devolverse el 20 de diciembre de 2026",
      "",
      "Revíselos en FireGuard360:",
      URL,
    ].join("\n"),
  });
});

test("S4: one alert reads in the singular, with only its section", () => {
  const { subject, text } = summary([
    alert("VENCIMIENTO", "DIAS_7", "V-1", "2026-12-24"),
  ]);
  assert.equal(subject, "1 aviso nuevo en Primera Compañía - FireGuard360");
  assert.doesNotMatch(text, /Mantenciones|Préstamos|Inspecciones/);
});

test("S9: a section lists 50 alerts and counts the rest", () => {
  const many = Array.from({ length: 53 }, (_, index) =>
    alert(
      "VENCIMIENTO",
      "VENCIDO",
      `V-${String(index).padStart(2, "0")}`,
      "2026-12-01",
    ),
  );
  const { subject, text } = summary(many);
  assert.match(subject, /^53 avisos nuevos/);
  const lines = text.split("\n").filter((line) => line.startsWith("- "));
  assert.equal(lines.length, 51);
  assert.match(lines[49], /^- V-49 /);
  assert.equal(lines[50], "- y 3 más");
});
