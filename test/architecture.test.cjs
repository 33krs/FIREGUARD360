const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("architecture command accepts acyclic dependencies and rejects cycles", (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "fireguard-architecture-"),
  );
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  fs.mkdirSync(path.join(scratch, "scripts"));
  fs.mkdirSync(path.join(scratch, "apps"));
  for (const file of [
    "package.json",
    ".dependency-cruiser.cjs",
    "scripts/architecture.cjs",
  ]) {
    fs.copyFileSync(path.join(root, file), path.join(scratch, file));
  }
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "first.js"),
    'require("./second");\n',
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "second.js"),
    "module.exports = {};\n",
  );

  const run = () =>
    spawnSync(process.execPath, ["scripts/architecture.cjs"], {
      cwd: scratch,
      encoding: "utf8",
    });
  const acyclic = run();
  assert.equal(acyclic.status, 0, acyclic.stderr || acyclic.stdout);

  // A built web bundle may be lying around; its files are not source.
  const bundle = path.join(scratch, "apps", "web", "dist", "assets");
  fs.mkdirSync(bundle, { recursive: true });
  fs.writeFileSync(path.join(bundle, "index.js"), 'require("./chunk");\n');
  fs.writeFileSync(path.join(bundle, "chunk.js"), 'require("./index");\n');
  const built = run();
  assert.equal(built.status, 0, built.stderr || built.stdout);

  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "apps/node_modules"),
    "dir",
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "first.js"),
    'require("@nestjs/core");\n',
  );
  const external = run();
  assert.equal(external.status, 0, external.stderr || external.stdout);

  fs.writeFileSync(
    path.join(scratch, "apps", "first.js"),
    'require("./second");\n',
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "second.js"),
    'require("./first");\n',
  );
  const cyclic = run();
  assert.ifError(cyclic.error);
  assert.equal(
    cyclic.signal,
    null,
    `Architecture command terminated by ${cyclic.signal}`,
  );
  assert.notEqual(cyclic.status, 0, cyclic.stdout);
  assert.match(cyclic.stdout + cyclic.stderr, /no-circular/);
});

test("architecture command keeps the module boundaries of the API", (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "fireguard-boundaries-"),
  );
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const write = (file, content) => {
    const target = path.join(scratch, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  for (const file of [
    "package.json",
    ".dependency-cruiser.cjs",
    "scripts/architecture.cjs",
  ]) {
    write(file, fs.readFileSync(path.join(root, file), "utf8"));
  }
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  const run = () =>
    spawnSync(process.execPath, ["scripts/architecture.cjs"], {
      cwd: scratch,
      encoding: "utf8",
    });
  const source = (file, ...imports) =>
    write(
      `apps/api/src/${file}.ts`,
      [...imports, "export const value = 1;", ""].join("\n"),
    );
  const use = (from) => `import "${from}";`;

  // What the layout allows: other modules through their index, shared code
  // from anywhere, and inner layers from outer ones.
  source("common/email");
  source("common/display-name");
  source("common/chilean-rut");
  source("common/database");
  source("generated/prisma/client");
  for (const name of [
    "auditoria",
    "identidad",
    "importacion",
    "inventario",
    "mantenciones",
    "movimientos",
    "organizaciones",
    "reportes",
  ])
    source(`modules/${name}/index`);
  source(
    "modules/identidad/dominio/rule",
    use("../../../common/email"),
    use("node:crypto"),
  );
  source("modules/identidad/http/route", use("../dominio/rule"));
  source(
    "modules/organizaciones/dominio/rule",
    use("../../../common/display-name"),
    use("../../../common/chilean-rut"),
  );
  source(
    "modules/organizaciones/aplicacion/case",
    use("../../identidad"),
    use("../../auditoria"),
    use("../dominio/rule"),
    use("../../../common/database"),
  );
  source(
    "modules/inventario/dominio/rule",
    use("../../../common/display-name"),
  );
  // mantenciones builds on identidad and organizaciones; inventario uses it.
  source(
    "modules/mantenciones/aplicacion/case",
    use("../../organizaciones"),
    use("../../identidad"),
    use("../../auditoria"),
    use("../dominio/rule"),
    use("../../../common/database"),
  );
  source(
    "modules/mantenciones/dominio/rule",
    use("../../../common/display-name"),
    use("node:buffer"),
  );
  source(
    "modules/inventario/aplicacion/case",
    use("../../mantenciones"),
    use("../../organizaciones"),
    use("../../identidad"),
    use("../../auditoria"),
    use("../dominio/rule"),
    use("../../../common/database"),
  );
  // movimientos builds on the others, through their indexes.
  source(
    "modules/movimientos/aplicacion/case",
    use("../../organizaciones"),
    use("../../inventario"),
    use("../../identidad"),
    use("../../auditoria"),
    use("../dominio/rule"),
    use("../../../common/database"),
  );
  source(
    "modules/movimientos/dominio/rule",
    use("../../../common/display-name"),
  );
  // importacion builds on the others too, and creates through their rules.
  source(
    "modules/importacion/aplicacion/case",
    use("../../organizaciones"),
    use("../../inventario"),
    use("../../movimientos"),
    use("../../identidad"),
    use("../../auditoria"),
    use("../dominio/rule"),
    use("../../../common/database"),
  );
  source(
    "modules/importacion/dominio/rule",
    use("../../../common/display-name"),
    use("../../../common/chilean-rut"),
  );
  source(
    "app",
    use("./modules/organizaciones"),
    use("./modules/inventario"),
    use("./modules/mantenciones"),
    use("./modules/movimientos"),
    use("./modules/importacion"),
  );
  const allowed = run();
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);

  source("common/reaches", use("../modules/auditoria"));
  // A file beside the index is as private as one inside a layer.
  source("modules/identidad/loose");
  source("modules/organizaciones/http/beside", use("../../identidad/loose"));
  source("cli/command", use("../modules/identidad/loose"));
  source("modules/identidad/dominio/web", use("../../../common/json-request"));
  source("common/json-request");
  source("modules/organizaciones/http/deep", use("../../identidad/http/route"));
  source("main", use("./modules/identidad/http/route"));
  source("modules/identidad/aplicacion/upward", use("../../organizaciones"));
  source("modules/auditoria/infraestructura/outward", use("../../identidad"));
  source(
    "modules/identidad/dominio/typed",
    'import type { value } from "../../../generated/prisma/client";',
    "export type Seen = typeof value;",
  );
  source("modules/identidad/dominio/stored", use("../../../common/database"));
  source("modules/identidad/dominio/framework", use("@nestjs/common"));
  source("modules/identidad/dominio/layered", use("../http/route"));
  source("modules/organizaciones/dominio/indexed", use("../../identidad"));
  source("common/wrapper");
  source("modules/identidad/dominio/wrapped", use("../../../common/wrapper"));
  // Only that file is shared with the domain, not whatever sits beside it.
  source("common/display-names");
  source(
    "modules/inventario/dominio/neighbour",
    use("../../../common/display-names"),
  );
  source("modules/organizaciones/aplicacion/stocked", use("../../inventario"));
  source("modules/identidad/aplicacion/stocked", use("../../inventario"));
  source("modules/auditoria/infraestructura/stocked", use("../../inventario"));
  source("modules/inventario/aplicacion/moved", use("../../movimientos"));
  source("modules/organizaciones/aplicacion/moved", use("../../movimientos"));
  source("modules/movimientos/aplicacion/imported", use("../../importacion"));
  source("modules/inventario/aplicacion/imported", use("../../importacion"));
  source("modules/identidad/aplicacion/imported", use("../../importacion"));
  source("modules/mantenciones/aplicacion/stocked", use("../../inventario"));
  source("modules/mantenciones/aplicacion/moved", use("../../movimientos"));
  source("modules/mantenciones/aplicacion/reported", use("../../reportes"));
  source("modules/mantenciones/aplicacion/imported", use("../../importacion"));
  source(
    "modules/organizaciones/aplicacion/maintained",
    use("../../mantenciones"),
  );
  source("modules/identidad/aplicacion/maintained", use("../../mantenciones"));
  source(
    "modules/auditoria/infraestructura/maintained",
    use("../../mantenciones"),
  );
  const refused = run();
  assert.notEqual(refused.status, 0, refused.stdout);
  const report = refused.stdout + refused.stderr;
  for (const [rule, file] of [
    ["common-uses-no-module", "common/reaches"],
    ["modules-only-through-index", "modules/organizaciones/http/deep"],
    ["entry-points-through-index", "main"],
    ["identidad-below-organizaciones", "modules/identidad/aplicacion/upward"],
    ["auditoria-uses-no-module", "modules/auditoria/infraestructura/outward"],
    ["dominio-stays-pure", "modules/identidad/dominio/typed"],
    ["dominio-stays-pure", "modules/identidad/dominio/stored"],
    ["dominio-stays-pure", "modules/identidad/dominio/framework"],
    ["dominio-stays-pure", "modules/identidad/dominio/layered"],
    ["modules-only-through-index", "modules/organizaciones/http/beside"],
    ["entry-points-through-index", "cli/command"],
    ["dominio-stays-pure", "modules/identidad/dominio/web"],
    ["dominio-stays-pure", "modules/organizaciones/dominio/indexed"],
    ["dominio-stays-pure", "modules/identidad/dominio/wrapped"],
    ["dominio-stays-pure", "modules/inventario/dominio/neighbour"],
    [
      "inventario-above-the-others",
      "modules/organizaciones/aplicacion/stocked",
    ],
    ["inventario-above-the-others", "modules/identidad/aplicacion/stocked"],
    ["auditoria-uses-no-module", "modules/auditoria/infraestructura/stocked"],
    ["movimientos-above-the-others", "modules/inventario/aplicacion/moved"],
    ["movimientos-above-the-others", "modules/organizaciones/aplicacion/moved"],
    ["importacion-above-the-others", "modules/movimientos/aplicacion/imported"],
    ["importacion-above-the-others", "modules/inventario/aplicacion/imported"],
    ["importacion-above-the-others", "modules/identidad/aplicacion/imported"],
    [
      "importacion-above-the-others",
      "modules/mantenciones/aplicacion/imported",
    ],
    [
      "mantenciones-below-inventario",
      "modules/mantenciones/aplicacion/stocked",
    ],
    ["mantenciones-below-inventario", "modules/mantenciones/aplicacion/moved"],
    [
      "mantenciones-below-inventario",
      "modules/mantenciones/aplicacion/reported",
    ],
    [
      "mantenciones-below-inventario",
      "modules/mantenciones/aplicacion/imported",
    ],
    [
      "mantenciones-above-organizaciones",
      "modules/organizaciones/aplicacion/maintained",
    ],
    [
      "mantenciones-above-organizaciones",
      "modules/identidad/aplicacion/maintained",
    ],
    [
      "auditoria-uses-no-module",
      "modules/auditoria/infraestructura/maintained",
    ],
  ])
    assert.ok(
      report.includes(`${rule}: apps/api/src/${file}.ts`),
      `${rule} did not refuse ${file}\n${report}`,
    );
});
