// The photo service: what it writes, in which order, and what it refuses. The
// database and the storage are fakes; the rule on what can be edited is the
// asset service's own.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const crypto = require("node:crypto");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/inventario";
const shared = load("common/display-name.ts");
const domain = load(`${MODULE}/dominio/asset.ts`, {
  "../../../common/display-name": shared,
});
const photoDomain = load(`${MODULE}/dominio/photo.ts`);
const ports = load(`${MODULE}/aplicacion/photo-ports.ts`);
const { PhotoStorageError, UnsupportedImage } = ports;
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});

class NotAnInventoryManager extends Error {}

const ORG = "org-1";
const ASSET = "asset-1";
const actor = {
  organizationId: ORG,
  actorAccountId: "account-1",
  assetId: ASSET,
};
const keyOf = (photoId, assetId = ASSET) =>
  `organizations/${ORG}/assets/${assetId}/${photoId}.webp`;
const url = (photoId) => `https://photos.test/${keyOf(photoId)}?signed`;
const WRITE = {
  isolationLevel: "ReadCommitted",
  maxWait: 60_000,
  timeout: 60_000,
};

/** A photo row; `age` is its place among the others, oldest first. */
const row = (id, slot, { main = false, age = slot, assetId = ASSET } = {}) => ({
  id,
  organizationId: ORG,
  assetId,
  slot,
  main,
  createdAt: age,
});

/**
 * The service over a fake database and a fake storage. `events` has, in order,
 * what was done to each; the storage must never be called inside a transaction.
 */
function service({ photos = [], asset = {}, others = [] } = {}) {
  const assets = [
    {
      id: ASSET,
      organizationId: ORG,
      state: "OPERATIVO",
      deletedAt: null,
      residualValue: 0,
      cost: null,
      acquisitionDate: null,
      expiryDate: null,
      ...asset,
    },
    ...others,
  ];
  const fake = fakeDatabase({ asset: assets, assetPhoto: photos });
  const hooks = {};
  const events = [];
  let open = 0;
  const work = fake.db.$transaction;
  fake.db.$transaction = async (body, options) => {
    open += 1;
    try {
      const result = await work(body, options);
      // A commit that fails, whether or not it happened.
      await hooks.commit?.();
      return result;
    } finally {
      open -= 1;
    }
  };
  const table = fake.tables.assetPhoto;
  const delegate = fake.tx.assetPhoto;
  const found = delegate.findMany;
  // The fake keeps rows as they were written: order them as asked.
  delegate.findMany = async (args = {}) => {
    const rows = await found({ where: args.where });
    rows.sort((a, b) => {
      for (const order of [args.orderBy ?? []].flat()) {
        const [[field, direction]] = Object.entries(order);
        if (a[field] !== b[field])
          return a[field] < b[field] === (direction === "asc") ? -1 : 1;
      }
      return 0;
    });
    return rows.map((entry) =>
      Object.fromEntries(
        Object.keys(args.select ?? entry).map((name) => [name, entry[name]]),
      ),
    );
  };
  const create = delegate.create;
  delegate.create = async (args) => {
    await hooks.create?.();
    return create(args);
  };
  const update = delegate.update;
  delegate.update = async (args) => {
    events.push(`row ${args.where.id} main=${args.data.main}`);
    return update(args);
  };
  delegate.delete = async ({ where }) => {
    events.push(`row ${where.id} deleted`);
    const [gone] = table.splice(
      table.findIndex((entry) => entry.id === where.id),
      1,
    );
    return gone;
  };

  const objects = new Map(
    photos.map((photo) => [keyOf(photo.id, photo.assetId), Buffer.from("old")]),
  );
  const storageCall = async (name, key) => {
    assert.equal(open, 0, `${name} was called inside a transaction`);
    events.push(`${name} ${key}`);
    await hooks[name]?.(key);
  };
  const storage = {
    async put(key, body) {
      await storageCall("put", key);
      objects.set(key, body);
    },
    async remove(key) {
      await storageCall("remove", key);
      objects.delete(key);
    },
    async presignedUrl(key) {
      return `https://photos.test/${key}?signed`;
    },
  };
  const cleaned = [];
  const cleaner = {
    async clean(input) {
      assert.equal(open, 0, "an image was decoded inside a transaction");
      cleaned.push(input.toString());
      await hooks.clean?.();
      return {
        data: Buffer.from(`clean ${input}`),
        contentType: "image/webp",
        width: 1,
        height: 1,
      };
    },
  };
  const orphans = [];
  const orphaned = (key, error) => orphans.push([key, error.message]);

  const role = { manages: true };
  const organizaciones = {
    PlaceNotFound: class extends Error {},
    assertPlaceExists: async () => {},
    lockOrganization: async (_tx, organizationId) => {
      fake.log.push(["lock", organizationId]);
      await hooks.lock?.();
    },
    assertStillManagesInventory: async (_tx, organizationId, accountId) => {
      fake.log.push(["recheck", organizationId, accountId]);
      if (!role.manages) throw new NotAnInventoryManager();
    },
  };
  const scope = {
    ...fake.modules["../../../common/organization-scope"],
    canonicalOrganizationId,
  };
  const assetService = load(`${MODULE}/aplicacion/assets.ts`, {
    ...fake.modules,
    "../../../common/organization-scope": scope,
    "../../organizaciones": organizaciones,
    // Photos neither create, retire nor delete an asset: it is not asked.
    "../../mantenciones": {},
    "../../../common/clock": load("common/clock.ts"),
    "../dominio/cart": load(`${MODULE}/dominio/cart.ts`),
    "../dominio/asset": domain,
    "../dominio/asset-list": load(`${MODULE}/dominio/asset-list.ts`, {
      "node:buffer": require("node:buffer"),
    }),
    "../dominio/asset-decommission": load(
      `${MODULE}/dominio/asset-decommission.ts`,
      { "./asset": domain },
    ),
    "../dominio/qr-token": load(`${MODULE}/dominio/qr-token.ts`, {
      "node:crypto": crypto,
    }),
    "./categories": { CategoryNotFound: class extends Error {} },
  });
  const loaded = load(`${MODULE}/aplicacion/photos.ts`, {
    ...fake.modules,
    "../../../common/organization-scope": scope,
    "../../organizaciones": organizaciones,
    "node:crypto": crypto,
    "../dominio/photo": photoDomain,
    "./assets": assetService,
  });
  const tools = { storage, cleaner, orphaned };
  return {
    ...fake,
    events,
    hooks,
    objects,
    orphans,
    cleaned,
    role,
    asset: assets[0],
    errors: { ...loaded, ...assetService },
    list: (assetId = ASSET) =>
      loaded.listPhotos(fake.db, storage, ORG, assetId).then(plain),
    add: (input = {}) =>
      loaded
        .addPhoto(fake.db, tools, {
          ...actor,
          file: Buffer.from("original"),
          ...input,
        })
        .then(plain),
    choose: (photoId, input = {}) =>
      loaded
        .chooseMainPhoto(fake.db, storage, { ...actor, photoId, ...input })
        .then(plain),
    remove: (photoId, input = {}) =>
      loaded.removePhoto(fake.db, tools, { ...actor, photoId, ...input }),
    rows: () =>
      plain(table.map(({ id, slot, main }) => ({ id, slot, main: !!main }))),
    stored: () => [...objects.keys()].sort(),
  };
}

const audited = (entry) => ({
  organizationId: ORG,
  actorAccountId: "account-1",
  entityId: ASSET,
  ...entry,
});

/** Nothing was written: no row, no object, no record. */
function unchanged(photos, rows, objects) {
  assert.deepEqual(photos.rows(), rows);
  assert.deepEqual(photos.stored(), objects);
  assert.deepEqual(photos.audit, []);
}

test("the key of a photo is made from the three identifiers", () => {
  assert.equal(
    photoDomain.photoKey("o", "a", "p"),
    "organizations/o/assets/a/p.webp",
  );
});

test("a photo takes the lowest slot that is free, of five", () => {
  const { freeSlot } = photoDomain;
  assert.equal(freeSlot([]), 0);
  assert.equal(freeSlot([0, 2]), 1);
  assert.equal(freeSlot([4, 0, 1, 2]), 3);
  assert.equal(freeSlot([0, 1, 2, 3, 4]), undefined);
});

test("the first photo of an asset is its main one, and only the cleaned image is stored", async () => {
  const photos = service();
  const added = await photos.add();
  assert.match(added.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(added, { id: added.id, main: true, url: url(added.id) });
  assert.deepEqual(photos.rows(), [{ id: added.id, slot: 0, main: true }]);
  assert.equal(photos.tables.assetPhoto[0].organizationId, ORG);
  assert.equal(photos.tables.assetPhoto[0].assetId, ASSET);
  assert.deepEqual(photos.cleaned, ["original"]);
  assert.deepEqual(photos.stored(), [keyOf(added.id)]);
  assert.equal(
    photos.objects.get(keyOf(added.id)).toString(),
    "clean original",
  );
  // The object is written first; the row comes after, under the lock.
  assert.deepEqual(photos.events, [`put ${keyOf(added.id)}`]);
  assert.deepEqual(
    photos.log.map(([step]) => step),
    [
      "asset.findFirst",
      "assetPhoto.findMany",
      "lock",
      "recheck",
      "asset.findFirst",
      "assetPhoto.findMany",
      "assetPhoto.create",
      "audit",
    ],
  );
  assert.deepEqual(plain(photos.transactions.at(-1)), WRITE);
  assert.deepEqual(photos.audit, [
    audited({ action: "asset.photo_added", after: { photoId: added.id } }),
  ]);
  assert.deepEqual(photos.orphans, []);
});

test("a later photo takes a free slot and is not the main one", async () => {
  const photos = service({
    photos: [row("a", 0, { main: true }), row("c", 2)],
  });
  const added = await photos.add();
  assert.equal(added.main, false);
  assert.deepEqual(photos.rows().at(-1), {
    id: added.id,
    slot: 1,
    main: false,
  });
});

const five = () =>
  [0, 1, 2, 3, 4].map((slot) => row(`p${slot}`, slot, { main: slot === 0 }));

test("an asset with five photos takes no more: nothing is decoded or stored", async () => {
  const photos = service({ photos: five() });
  const rows = photos.rows();
  const objects = photos.stored();
  await assert.rejects(photos.add(), (error) => {
    assert.ok(error instanceof photos.errors.PhotoLimitReached, String(error));
    assert.equal(error.message, "An asset can have at most 5 photos");
    return true;
  });
  assert.deepEqual(photos.cleaned, []);
  assert.deepEqual(photos.events, []);
  unchanged(photos, rows, objects);
});

test("a fifth photo that arrives first is seen once locked, and the object is removed", async () => {
  const photos = service({ photos: five().slice(0, 4) });
  photos.hooks.put = () => {
    photos.tables.assetPhoto.push(row("other", 4));
  };
  await assert.rejects(photos.add(), /at most 5 photos/);
  assert.equal(photos.rows().length, 5);
  assert.equal(photos.stored().length, 4);
  assert.deepEqual(
    photos.events.map((event) => event.split(" ")[0]),
    ["put", "remove"],
  );
  assert.deepEqual(photos.audit, []);
  assert.deepEqual(photos.orphans, []);
});

test("a decommissioned asset keeps and shows its photos, and none is added, chosen or removed", async () => {
  const photos = service({
    photos: [row("a", 0, { main: true }), row("b", 1)],
    asset: { state: "DE_BAJA" },
  });
  const rows = photos.rows();
  const objects = photos.stored();
  for (const attempt of [
    () => photos.add(),
    () => photos.choose("b"),
    () => photos.remove("a"),
  ])
    await assert.rejects(attempt(), (error) => {
      assert.ok(error instanceof photos.errors.AssetDecommissioned);
      assert.equal(error.message, "A decommissioned asset cannot be edited");
      return true;
    });
  assert.deepEqual(photos.cleaned, []);
  assert.deepEqual(photos.events, []);
  unchanged(photos, rows, objects);
  assert.deepEqual(await photos.list(), [
    { id: "a", main: true, url: url("a") },
    { id: "b", main: false, url: url("b") },
  ]);
});

test("a deleted asset, or one the organization does not have, is not found", async () => {
  const elsewhere = {
    id: "asset-2",
    organizationId: "org-2",
    state: "OPERATIVO",
    deletedAt: null,
  };
  for (const [assetId, options] of [
    [ASSET, { asset: { deletedAt: new Date() } }],
    ["asset-2", { others: [elsewhere] }],
    ["asset-9", {}],
  ]) {
    const photos = service({
      ...options,
      photos: [row("a", 0, { main: true })],
    });
    const rows = photos.rows();
    const objects = photos.stored();
    for (const attempt of [
      () => photos.list(assetId),
      () => photos.add({ assetId }),
      () => photos.choose("a", { assetId }),
      () => photos.remove("a", { assetId }),
    ])
      await assert.rejects(
        attempt(),
        (error) => error instanceof photos.errors.AssetNotFound,
        assetId,
      );
    assert.deepEqual(photos.cleaned, []);
    assert.deepEqual(photos.events, []);
    unchanged(photos, rows, objects);
  }
});

test("what changes while the image is stored is seen once locked, and the object is removed", async () => {
  for (const [change, refusal] of [
    [
      (photos) => (photos.asset.state = "DE_BAJA"),
      (photos) => photos.errors.AssetDecommissioned,
    ],
    [
      (photos) => (photos.asset.deletedAt = new Date()),
      (photos) => photos.errors.AssetNotFound,
    ],
    [(photos) => (photos.role.manages = false), () => NotAnInventoryManager],
  ]) {
    const photos = service();
    photos.hooks.put = () => change(photos);
    await assert.rejects(
      photos.add(),
      (error) => error instanceof refusal(photos),
    );
    assert.deepEqual(
      photos.events.map((event) => event.split(" ")[0]),
      ["put", "remove"],
    );
    assert.equal(photos.events[0].slice(4), photos.events[1].slice(7));
    unchanged(photos, [], []);
    assert.deepEqual(photos.orphans, []);
  }
});

test("a file that is not a photo stores nothing and records nothing", async () => {
  const photos = service();
  photos.hooks.clean = () => {
    throw new UnsupportedImage("type");
  };
  await assert.rejects(photos.add(), { name: "UnsupportedImage" });
  assert.deepEqual(photos.events, []);
  unchanged(photos, [], []);
});

test("a storage that refuses the object leaves no row, and the key is reported", async () => {
  const photos = service();
  photos.hooks.put = () => {
    throw new PhotoStorageError("TimeoutError");
  };
  await assert.rejects(photos.add(), {
    name: "PhotoStorageError",
    reason: "TimeoutError",
  });
  unchanged(photos, [], []);
  // A call that timed out may still have written it.
  assert.deepEqual(photos.orphans, [
    [photos.events[0].slice(4), "Photo storage failed"],
  ]);
  assert.ok(!photos.log.some(([step]) => step === "lock"));
});

test("a failed insert removes the object", async () => {
  const photos = service();
  photos.hooks.create = () => {
    throw new Error("insert failed");
  };
  await assert.rejects(photos.add(), /insert failed/);
  assert.deepEqual(
    photos.events.map((event) => event.split(" ")[0]),
    ["put", "remove"],
  );
  unchanged(photos, [], []);
  assert.deepEqual(photos.orphans, []);
});

test("an object that cannot be removed after a failed insert is reported, and the insert's error stays", async () => {
  const photos = service();
  photos.hooks.create = () => {
    throw new Error("insert failed");
  };
  photos.hooks.remove = () => {
    throw new PhotoStorageError("AccessDenied");
  };
  await assert.rejects(photos.add(), /insert failed/);
  assert.deepEqual(photos.rows(), []);
  assert.equal(photos.stored().length, 1);
  assert.deepEqual(photos.orphans, [
    [photos.stored()[0], "Photo storage failed"],
  ]);
});

test("when the commit fails after the last statement, the object goes only if the row is surely not there", async () => {
  // The commit happened and only its answer was lost: the row names the object.
  const kept = service();
  let writing = true;
  kept.hooks.commit = () => {
    if (writing && kept.tables.assetPhoto.length === 1) {
      writing = false;
      throw new Error("connection lost");
    }
  };
  await assert.rejects(kept.add(), /connection lost/);
  assert.equal(kept.rows().length, 1);
  assert.equal(kept.stored().length, 1);

  // It did not happen: no row, no object.
  const gone = service();
  gone.hooks.commit = () => {
    if (gone.tables.assetPhoto.length === 1) {
      gone.tables.assetPhoto.length = 0;
      throw new Error("commit refused");
    }
  };
  await assert.rejects(gone.add(), /commit refused/);
  assert.deepEqual(gone.stored(), []);
  assert.deepEqual(gone.orphans, []);

  // The commit is still under way when its answer is lost: the row cannot be
  // seen until the organization's lock, which that commit holds, is free.
  const late = service();
  let pending;
  late.hooks.commit = () => {
    if (late.tables.assetPhoto.length === 1) {
      late.hooks.commit = undefined;
      pending = late.tables.assetPhoto.splice(0);
      throw new Error("connection lost");
    }
  };
  late.hooks.lock = () => {
    if (pending) late.tables.assetPhoto.push(...pending.splice(0));
  };
  await assert.rejects(late.add(), /connection lost/);
  assert.equal(late.rows().length, 1);
  assert.equal(late.stored().length, 1);
  assert.deepEqual(late.orphans, []);
  // Read committed: an older snapshot would not see what the wait was for.
  assert.deepEqual(plain(late.transactions.at(-1)), WRITE);

  // The lock cannot be had: nothing is asked or removed, and the key is told.
  const stuck = service();
  stuck.hooks.commit = () => {
    if (stuck.tables.assetPhoto.length === 1) {
      stuck.hooks.commit = undefined;
      stuck.hooks.lock = () => {
        throw new Error("lock not available");
      };
      throw new Error("connection lost");
    }
  };
  await assert.rejects(stuck.add(), /connection lost/);
  assert.equal(stuck.stored().length, 1);
  assert.deepEqual(stuck.orphans, [[stuck.stored()[0], "lock not available"]]);

  // Nobody can say: the object stays and its key is reported.
  const unknown = service();
  unknown.hooks.commit = () => {
    if (unknown.tables.assetPhoto.length === 1) {
      unknown.hooks.commit = undefined;
      unknown.tx.assetPhoto.findFirst = async () => {
        throw new Error("database gone");
      };
      throw new Error("connection lost");
    }
  };
  await assert.rejects(unknown.add(), /connection lost/);
  assert.equal(unknown.stored().length, 1);
  assert.deepEqual(unknown.orphans, [[unknown.stored()[0], "database gone"]]);
});

test("photos are listed oldest first, with the main one marked and a signed address each", async () => {
  const photos = service({
    photos: [
      row("c", 0, { age: 3 }),
      row("a", 1, { age: 1 }),
      row("b", 2, { age: 2, main: true }),
      row("z", 0, { assetId: "asset-2" }),
    ],
  });
  assert.deepEqual(await photos.list(), [
    { id: "a", main: false, url: url("a") },
    { id: "b", main: true, url: url("b") },
    { id: "c", main: false, url: url("c") },
  ]);
  assert.deepEqual(photos.events, []);
  assert.deepEqual(photos.audit, []);
});

test("choosing another main photo moves the mark and records both identifiers", async () => {
  const photos = service({
    photos: [row("a", 0, { main: true }), row("b", 1)],
  });
  assert.deepEqual(await photos.choose("b"), {
    id: "b",
    main: true,
    url: url("b"),
  });
  assert.deepEqual(photos.rows(), [
    { id: "a", slot: 0, main: false },
    { id: "b", slot: 1, main: true },
  ]);
  // Taken from one before it is given to the other: the database allows one.
  assert.deepEqual(photos.events, ["row a main=false", "row b main=true"]);
  assert.deepEqual(
    photos.log.slice(0, 2).map(([step]) => step),
    ["lock", "recheck"],
  );
  assert.deepEqual(plain(photos.transactions), [WRITE]);
  assert.deepEqual(photos.audit, [
    audited({
      action: "asset.main_photo_changed",
      before: { photoId: "a" },
      after: { photoId: "b" },
    }),
  ]);
});

test("choosing the photo that is already the main one changes and records nothing", async () => {
  const photos = service({ photos: [row("a", 0, { main: true })] });
  assert.deepEqual(await photos.choose("a"), {
    id: "a",
    main: true,
    url: url("a"),
  });
  assert.deepEqual(photos.events, []);
  assert.deepEqual(photos.audit, []);
});

test("a photo the asset does not have is not found", async () => {
  const photos = service({
    photos: [row("a", 0, { main: true }), row("z", 0, { assetId: "asset-2" })],
  });
  const rows = photos.rows();
  const objects = photos.stored();
  for (const photoId of ["z", "missing"])
    for (const attempt of [
      () => photos.choose(photoId),
      () => photos.remove(photoId),
    ])
      await assert.rejects(
        attempt(),
        (error) => error instanceof photos.errors.PhotoNotFound,
        photoId,
      );
  assert.deepEqual(photos.events, []);
  unchanged(photos, rows, objects);
});

test("removing a photo deletes the row under the lock and the object after the commit", async () => {
  const photos = service({
    photos: [row("a", 0, { main: true }), row("b", 1)],
  });
  await photos.remove("b");
  assert.deepEqual(photos.rows(), [{ id: "a", slot: 0, main: true }]);
  assert.deepEqual(photos.stored(), [keyOf("a")]);
  assert.deepEqual(photos.events, ["row b deleted", `remove ${keyOf("b")}`]);
  assert.deepEqual(
    photos.log.slice(0, 2).map(([step]) => step),
    ["lock", "recheck"],
  );
  assert.deepEqual(plain(photos.transactions), [WRITE]);
  assert.deepEqual(photos.audit, [
    audited({ action: "asset.photo_removed", before: { photoId: "b" } }),
  ]);
});

test("removing the main photo makes the oldest of the rest the main one", async () => {
  const photos = service({
    photos: [
      row("main", 0, { main: true, age: 1 }),
      row("newer", 1, { age: 3 }),
      row("older", 2, { age: 2 }),
    ],
  });
  await photos.remove("main");
  assert.deepEqual(photos.rows(), [
    { id: "newer", slot: 1, main: false },
    { id: "older", slot: 2, main: true },
  ]);
  assert.deepEqual(photos.events, [
    "row main deleted",
    "row older main=true",
    `remove ${keyOf("main")}`,
  ]);
  assert.deepEqual(photos.audit, [
    audited({
      action: "asset.photo_removed",
      before: { photoId: "main" },
      after: { mainPhotoId: "older" },
    }),
  ]);

  const last = service({ photos: [row("only", 0, { main: true })] });
  await last.remove("only");
  assert.deepEqual(last.rows(), []);
  assert.deepEqual(last.stored(), []);
  assert.deepEqual(last.audit, [
    audited({ action: "asset.photo_removed", before: { photoId: "only" } }),
  ]);
});

test("an object that cannot be removed is reported, and the photo is gone all the same", async () => {
  const photos = service({ photos: [row("a", 0, { main: true })] });
  photos.hooks.remove = () => {
    throw new PhotoStorageError("TimeoutError");
  };
  await photos.remove("a");
  assert.deepEqual(photos.rows(), []);
  assert.deepEqual(photos.stored(), [keyOf("a")]);
  assert.deepEqual(photos.orphans, [[keyOf("a"), "Photo storage failed"]]);
  assert.equal(photos.audit.length, 1);
});
