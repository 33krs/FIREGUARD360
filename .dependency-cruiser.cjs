// The API is split into `common/` and `modules/<name>/`. A module may have the
// layers dominio, aplicacion, infraestructura and http, and offers the rest of
// the code only what its index.ts exports.
const SOURCE = "^apps/api/src/";
const MODULES = `${SOURCE}modules/`;
const INDEX = `${MODULES}[^/]+/index\\.ts$`;

const rule = (name, from, to) => ({ name, severity: "error", from, to });

module.exports = {
  forbidden: [
    // Generated clients, wherever they are written, have type cycles of their own.
    rule("no-circular", { pathNot: "(^|/)generated/" }, { circular: true }),
    rule(
      "common-uses-no-module",
      { path: `${SOURCE}common/` },
      { path: MODULES },
    ),
    rule(
      "modules-only-through-index",
      { path: `${MODULES}([^/]+)/` },
      { path: MODULES, pathNot: [`${MODULES}$1/`, INDEX] },
    ),
    rule(
      "entry-points-through-index",
      { path: SOURCE, pathNot: MODULES },
      { path: MODULES, pathNot: INDEX },
    ),
    // organizaciones may use identidad, never the other way around.
    rule(
      "identidad-below-organizaciones",
      { path: `${MODULES}identidad/` },
      { path: `${MODULES}organizaciones/` },
    ),
    // inventario builds on the other modules; they never use it back.
    rule(
      "inventario-above-the-others",
      { path: `${MODULES}(identidad|organizaciones)/` },
      { path: `${MODULES}inventario/` },
    ),
    // mantenciones builds on identidad and organizaciones: inventario, which
    // keeps an asset's state in step with its orders, and the modules above it
    // use it, and it never uses them back. What it needs of their tables it
    // reads and writes through the transaction.
    rule(
      "mantenciones-above-organizaciones",
      { path: `${MODULES}(identidad|organizaciones)/` },
      { path: `${MODULES}mantenciones/` },
    ),
    rule(
      "mantenciones-below-inventario",
      { path: `${MODULES}mantenciones/` },
      { path: `${MODULES}(inventario|reportes|movimientos|importacion)/` },
    ),
    // discrepancias keeps what movimientos and mantenciones refuse: they use it,
    // and it reads and writes their tables only through the transaction.
    rule(
      "discrepancias-below-what-it-serves",
      { path: `${MODULES}discrepancias/` },
      {
        path: `${MODULES}(inventario|mantenciones|movimientos|reportes|importacion|alertas)/`,
      },
    ),
    // reportes reads from the others to print; they never use it back.
    rule(
      "reportes-above-the-others",
      { path: `${MODULES}(identidad|organizaciones|inventario)/` },
      { path: `${MODULES}reportes/` },
    ),
    // movimientos builds on the others to record what happens to an asset; they
    // never use it back, and read its tables only through the transaction.
    rule(
      "movimientos-above-the-others",
      { path: `${MODULES}(identidad|organizaciones|inventario|reportes)/` },
      { path: `${MODULES}movimientos/` },
    ),
    // alertas reads what the others keep to warn about it; no module uses it.
    rule(
      "alertas-above-the-others",
      {
        path: `${MODULES}(identidad|organizaciones|mantenciones|inventario|reportes|movimientos|auditoria|importacion)/`,
      },
      { path: `${MODULES}alertas/` },
    ),
    // importacion creates assets and assignments from a file, with the rules of
    // the modules it builds on; no module uses it.
    rule(
      "importacion-above-the-others",
      {
        path: `${MODULES}(identidad|organizaciones|mantenciones|inventario|reportes|movimientos|auditoria)/`,
      },
      { path: `${MODULES}importacion/` },
    ),
    rule(
      "auditoria-uses-no-module",
      { path: `${MODULES}auditoria/` },
      { path: MODULES, pathNot: `${MODULES}auditoria/` },
    ),
    // A list of what is allowed, so that no file in between can carry Prisma,
    // Nest or an outer layer into the domain. A new library is added here.
    rule(
      "dominio-stays-pure",
      { path: `${MODULES}[^/]+/dominio/` },
      {
        pathNot: [
          `${MODULES}[^/]+/dominio/`,
          `${SOURCE}common/email\\.ts$`,
          `${SOURCE}common/display-name\\.ts$`,
          `${SOURCE}common/chilean-rut\\.ts$`,
        ],
        dependencyTypesNot: ["core"],
      },
    ),
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // The web's bundle: its files import each other as the bundler pleased.
    exclude: { path: "^apps/web/dist/" },
    // Type-only imports count as dependencies too.
    tsPreCompilationDeps: true,
  },
};
