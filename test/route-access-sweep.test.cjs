const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "apps/api/src");
const modules = path.join(root, "apps/api/node_modules");

// Every route is listed here with the access it asks for, so adding, removing
// or changing one means editing these tables on purpose.
const PUBLIC = [
  "HealthController.health",
  "InvitationAcceptanceController.acceptExisting",
  "InvitationAcceptanceController.acceptNew",
  "InvitationPageController.page",
  "InvitationPageController.script",
  "InvitationPageController.style",
  "LoginController.login",
  "LoginController.token",
];
const SESSION_ONLY = [
  "InvitationAcceptanceController.accept",
  "LogoutController.logout",
  "QrController.lookup",
  "SessionController.session",
];
// A list, not a map: two controllers sharing a name cannot hide one another.
const PERMISSIONS = [
  "AlertsController.list: read",
  "AssetController.create: inventory:manage",
  "AssetController.decommission: inventory:manage",
  "AssetController.list: read",
  "AssetController.read: read",
  "AssetController.regenerateQr: inventory:manage",
  "AssetController.remove: inventory:manage",
  "AssetController.update: inventory:manage",
  "CategoryController.create: inventory:manage",
  "CategoryController.list: read",
  "CategoryController.update: inventory:manage",
  "ChecklistController.read: read",
  "ChecklistController.replace: maintenance:manage",
  "DiscrepancyController.close: inventory:manage",
  "DiscrepancyController.list: inventory:manage",
  "DocumentController.assetHistory: inventory:manage",
  "DocumentController.personSheet: inventory:manage",
  "DueController.list: read",
  "ErasureController.erase: users:manage",
  "ExportController.inventory: inventory:manage",
  "HoldingController.list: read",
  "ImportController.create: inventory:manage",
  "ImportController.review: inventory:manage",
  "ImportController.template: inventory:manage",
  "InspectionController.list: read",
  "InspectionController.read: read",
  "InspectionController.record: inspection:record",
  "InvitationController.issue: users:manage",
  "LabelController.create: inventory:manage",
  "MemberController.changeRole: users:manage",
  "MemberController.list: users:manage",
  "MemberController.remove: users:manage",
  "MovementController.list: read",
  "MovementController.record: movement:record",
  "OfflineController.list: read",
  "OrderController.cancel: maintenance:manage",
  "OrderController.complete: maintenance:manage",
  "OrderController.create: maintenance:manage",
  "OrderController.list: read",
  "OrderController.read: read",
  "PendingInvitationController.list: users:manage",
  "PendingInvitationController.revoke: users:manage",
  "PersonController.create: inventory:manage",
  "PersonController.list: read",
  "PersonController.update: inventory:manage",
  "PhotoController.add: inventory:manage",
  "PhotoController.chooseMain: inventory:manage",
  "PhotoController.list: read",
  "PhotoController.remove: inventory:manage",
  "PlaceController.create: inventory:manage",
  "PlaceController.list: read",
  "PlaceController.update: inventory:manage",
  "PlanController.create: maintenance:manage",
  "PlanController.list: read",
  "PlanController.read: read",
  "PlanController.update: maintenance:manage",
  "ValuationController.asset: read",
  "ValuationController.inventory: read",
];
const CLOSED = [];
// These run on load, so they are not required and must not declare routes.
const ENTRY_POINTS = [
  "cli/bootstrap-administrator.ts",
  "cli/create-organization.ts",
  "cli/erase-account.ts",
  "main.ts",
];
const ORGANIZATION = "api/v1/organizations/:organizationId";

function sourceModules(directory = source) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === "generated" ? [] : sourceModules(file);
    // A declaration file emits nothing, so it can declare no route.
    return file.endsWith(".ts") && !file.endsWith(".d.ts")
      ? [path.relative(source, file)]
      : [];
  });
}

test("I-02: every route asks for the access listed for it", (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-routes-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const compile = spawnSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "-p",
      path.join(root, "apps/api/tsconfig.json"),
      "--outDir",
      scratch,
    ],
    { encoding: "utf8" },
  );
  assert.ifError(compile.error);
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  fs.symlinkSync(modules, path.join(scratch, "node_modules"), "dir");
  require(path.join(modules, "reflect-metadata"));
  const { applyDecorators, Controller, Get, Post } = require(
    path.join(modules, "@nestjs/common"),
  );
  const { MetadataScanner } = require(path.join(modules, "@nestjs/core"));
  const {
    AUTHENTICATED_ROUTE,
    AuthenticatedRoute,
    PUBLIC_ROUTE,
    PublicRoute,
    REQUIRED_PERMISSION,
    RequirePermission,
  } = require(path.join(scratch, "modules/identidad/http/access.js"));

  // Record controllers and repeated permissions while decorators run, so
  // exports, import aliases and composed decorators cannot hide a route.
  const declared = new Set();
  const repeated = new Set();
  const define = Reflect.defineMetadata;
  Reflect.defineMetadata = (key, value, target, ...rest) => {
    if (key === "__controller__") declared.add(target);
    if (
      key === REQUIRED_PERMISSION &&
      Reflect.getOwnMetadata(key, target) !== undefined
    )
      repeated.add(target);
    return define(key, value, target, ...rest);
  };
  t.after(() => {
    Reflect.defineMetadata = define;
  });

  const scoped = (route) =>
    route === ORGANIZATION || route.startsWith(`${ORGANIZATION}/`);
  function sweep(controllers) {
    const result = {
      public: [],
      sessionOnly: [],
      permissions: [],
      closed: [],
      invalid: [],
    };
    const scanner = new MetadataScanner();
    for (const controller of controllers) {
      const classMarked = [
        PUBLIC_ROUTE,
        AUTHENTICATED_ROUTE,
        REQUIRED_PERMISSION,
      ].some((key) => Reflect.getMetadata(key, controller) !== undefined);
      if (classMarked)
        result.invalid.push(`${controller.name}: class marker is ignored`);
      const bases = [Reflect.getMetadata("path", controller)].flat();
      for (const name of scanner.getAllMethodNames(controller.prototype)) {
        const handler = controller.prototype[name];
        if (Reflect.getMetadata("method", handler) === undefined) continue;
        const route = `${controller.name}.${name}`;
        const isPublic = Reflect.getMetadata(PUBLIC_ROUTE, handler) === true;
        const authenticated =
          Reflect.getMetadata(AUTHENTICATED_ROUTE, handler) === true;
        const permission = Reflect.getMetadata(REQUIRED_PERMISSION, handler);
        const markers = [isPublic, authenticated, permission !== undefined];
        const paths = bases.flatMap((base) =>
          [Reflect.getMetadata("path", handler)]
            .flat()
            .map((sub) => `${base}/${sub}`.split("/").filter(Boolean))
            .map((parts) => parts.join("/")),
        );
        const reject = (reason) => result.invalid.push(`${route}: ${reason}`);
        if (repeated.has(handler)) reject("permission declared twice");
        else if (markers.filter(Boolean).length > 1)
          reject("conflicting access markers");
        else if (permission !== undefined && !paths.every(scoped))
          reject("permission outside the organization path");
        else if (
          authenticated &&
          paths.some((full) => full.split("/").includes(":organizationId"))
        )
          reject("organization route without a permission");
        else if (isPublic) result.public.push(route);
        else if (authenticated) result.sessionOnly.push(route);
        else if (permission !== undefined)
          result.permissions.push(`${route}: ${permission}`);
        else result.closed.push(route);
      }
    }
    for (const list of Object.values(result)) list.sort();
    return result;
  }

  for (const file of sourceModules()) {
    if (ENTRY_POINTS.includes(file)) {
      const content = fs.readFileSync(path.join(source, file), "utf8");
      assert.doesNotMatch(content, /Controller/, file);
    } else require(path.join(scratch, file.replace(/\.ts$/, ".js")));
  }
  assert.deepEqual(sweep([...declared]), {
    public: PUBLIC,
    sessionOnly: SESSION_ONLY,
    permissions: PERMISSIONS,
    closed: CLOSED,
    invalid: [],
  });

  // The app's token changes something only through these.
  const scanner = new MetadataScanner();
  assert.deepEqual(
    [...declared].flatMap(({ name, prototype }) =>
      scanner
        .getAllMethodNames(prototype)
        .filter((method) =>
          Reflect.getMetadata("fireguard:app-may-change", prototype[method]),
        )
        .map((method) => `${name}.${method}`),
    ),
    [
      "LogoutController.logout",
      "InspectionController.record",
      "MovementController.record",
    ],
  );

  const controller = (decorator) => {
    const target = { Careless: class {} }.Careless;
    decorator(target);
    return target;
  };
  const add = (target, name, ...decorators) => {
    target.prototype[name] = function () {};
    const descriptor = Object.getOwnPropertyDescriptor(target.prototype, name);
    for (const decorate of decorators)
      decorate(target.prototype, name, descriptor);
  };
  const plain = controller(applyDecorators(Controller("careless")));
  assert.ok(declared.has(plain), "composed decorators are recorded");
  add(plain, "forgotten", Get("forgotten"));
  add(plain, "open", Get("open"), PublicRoute());
  add(plain, "signedIn", Get("signed-in"), AuthenticatedRoute());
  add(plain, "unscoped", Post("unscoped"), RequirePermission("read"));
  add(
    plain,
    "elsewhere",
    Get("api/v1/other/:organizationId"),
    RequirePermission("read"),
  );
  const organization = controller(Controller(ORGANIZATION));
  add(organization, "scoped", Get("ok"), RequirePermission("read"));
  add(
    organization,
    "mixed",
    Get("mixed"),
    RequirePermission("read"),
    PublicRoute(),
  );
  add(organization, "memberless", Get("memberless"), AuthenticatedRoute());
  add(
    organization,
    "twice",
    Get("twice"),
    RequirePermission("users:manage"),
    RequirePermission("read"),
  );
  const legacy = controller(Controller(["legacy", ORGANIZATION]));
  add(legacy, "listed", Get("listed"), RequirePermission("read"));
  const classwide = controller(Controller("classwide"));
  RequirePermission("users:manage")(classwide);
  assert.deepEqual(sweep([plain, organization, legacy, classwide]), {
    public: ["Careless.open"],
    sessionOnly: ["Careless.signedIn"],
    permissions: ["Careless.scoped: read"],
    closed: ["Careless.forgotten"],
    invalid: [
      "Careless.elsewhere: permission outside the organization path",
      "Careless.listed: permission outside the organization path",
      "Careless.memberless: organization route without a permission",
      "Careless.mixed: conflicting access markers",
      "Careless.twice: permission declared twice",
      "Careless.unscoped: permission outside the organization path",
      "Careless: class marker is ignored",
    ],
  });
});
