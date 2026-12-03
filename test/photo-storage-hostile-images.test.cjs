// Verifier probes for the image cleaner (S2, S3, S5, S7): hostile metadata in
// every format, content-sniffing polyglots, all eight orientations, the pixel
// and size boundaries, and a seeded mutation run. Expected values come from the
// request and from the file formats, not from the cleaner.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const sharp = createRequire(path.join(root, "apps/api/package.json"))("sharp");

let scratch;
test.before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-hostile-"));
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
  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
});
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const load = (file) => require(path.join(scratch, "modules/inventario", file));
const clean = (input) =>
  load("infraestructura/sharp-image-cleaner.js")
    .createSharpImageCleaner()
    .clean(input);
const unsupported = (reason) => (error) =>
  error instanceof load("aplicacion/photo-ports.js").UnsupportedImage &&
  (reason === undefined || error.reason === reason);

const MARKERS = [
  "MARKEXIFDESCRIPTION",
  "MARKEXIFARTIST",
  "MARKTHUMBNAILCOM",
  "MARKXMPCREATOR",
  "MARKIPTCCAPTION",
  "MARKJPEGCOMMENT",
  "MARKTRAILER",
];
const u16 = (n, le) => {
  const b = Buffer.alloc(2);
  if (le) b.writeUInt16LE(n);
  else b.writeUInt16BE(n);
  return b;
};
const u32 = (n, le) => {
  const b = Buffer.alloc(4);
  if (le) b.writeUInt32LE(n);
  else b.writeUInt32BE(n);
  return b;
};
const ascii = (s) => Buffer.from(`${s}\0`, "latin1");
const segment = (marker, payload) =>
  Buffer.concat([
    Buffer.from([0xff, marker]),
    u16(payload.length + 2),
    payload,
  ]);

/** A little-endian TIFF block: description, artist, orientation, GPS, thumbnail. */
function tiff(orientation, thumb) {
  const entry = (tag, type, count, data) => ({ tag, type, count, data });
  const rationals = (pairs) =>
    Buffer.concat(pairs.flatMap(([n, d]) => [u32(n, true), u32(d, true)]));
  const size = (entries) =>
    6 +
    12 * entries.length +
    entries.reduce(
      (sum, e) =>
        sum + (e.data.length > 4 ? e.data.length + (e.data.length % 2) : 0),
      0,
    );
  const emit = (entries, next, base) => {
    let tail = base + 2 + 12 * entries.length + 4;
    const head = [];
    const rest = [];
    for (const e of entries.sort((a, b) => a.tag - b.tag)) {
      let value = Buffer.concat([
        e.data,
        Buffer.alloc(Math.max(0, 4 - e.data.length)),
      ]);
      if (e.data.length > 4) {
        value = u32(tail, true);
        const padded =
          e.data.length % 2 ? Buffer.concat([e.data, Buffer.alloc(1)]) : e.data;
        rest.push(padded);
        tail += padded.length;
      }
      head.push(
        Buffer.concat([
          u16(e.tag, true),
          u16(e.type, true),
          u32(e.count, true),
          value,
        ]),
      );
    }
    return Buffer.concat([
      u16(entries.length, true),
      ...head,
      u32(next, true),
      ...rest,
    ]);
  };
  const gps = [
    entry(1, 2, 2, ascii("S")),
    entry(
      2,
      5,
      3,
      rationals([
        [33, 1],
        [26, 1],
        [31337, 1],
      ]),
    ),
  ];
  const ifd0 = (gpsAt) => [
    entry(0x010e, 2, MARKERS[0].length + 1, ascii(MARKERS[0])),
    entry(0x013b, 2, MARKERS[1].length + 1, ascii(MARKERS[1])),
    entry(0x0112, 3, 1, u16(orientation, true)),
    entry(0x8825, 4, 1, u32(gpsAt, true)),
  ];
  const at0 = 8;
  const atGps = at0 + size(ifd0(0));
  const atIfd1 = atGps + size(gps);
  const ifd1 = (thumbAt) => [
    entry(0x0201, 4, 1, u32(thumbAt, true)),
    entry(0x0202, 4, 1, u32(thumb.length, true)),
  ];
  const atThumb = atIfd1 + size(ifd1(0));
  return Buffer.concat([
    Buffer.from("II"),
    u16(42, true),
    u32(8, true),
    emit(ifd0(atGps), atIfd1, at0),
    emit(gps, 0, atGps),
    emit(ifd1(atThumb), 0, atIfd1),
    thumb,
  ]);
}

const pixels = (
  width,
  height,
  fill = (x, y) => [x & 255, y & 255, (x ^ y) & 255],
) => {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) raw.set(fill(x, y), (y * width + x) * 3);
  return sharp(raw, { raw: { width, height, channels: 3 } });
};

async function hostileJpeg(orientation = 1) {
  const base = await pixels(120, 80).jpeg().toBuffer();
  const thumbBase = await pixels(8, 8).jpeg().toBuffer();
  const thumb = Buffer.concat([
    thumbBase.subarray(0, 2),
    segment(0xfe, Buffer.from(MARKERS[2])),
    thumbBase.subarray(2),
  ]);
  const xmp = Buffer.concat([
    Buffer.from("http://ns.adobe.com/xap/1.0/\0"),
    Buffer.from(
      `<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>${MARKERS[3]}</dc:creator></x:xmpmeta>`,
    ),
  ]);
  const caption = Buffer.concat([
    Buffer.from([0x1c, 2, 120]),
    u16(MARKERS[4].length),
    Buffer.from(MARKERS[4]),
  ]);
  const iptc = Buffer.concat([
    Buffer.from("Photoshop 3.0\0"),
    Buffer.from("8BIM"),
    u16(0x0404),
    Buffer.from([0, 0]),
    u32(caption.length),
    caption,
    Buffer.alloc(caption.length % 2),
  ]);
  return Buffer.concat([
    base.subarray(0, 2),
    segment(
      0xe1,
      Buffer.concat([Buffer.from("Exif\0\0"), tiff(orientation, thumb)]),
    ),
    segment(0xe1, xmp),
    segment(0xed, iptc),
    segment(0xfe, Buffer.from(MARKERS[5])),
    base.subarray(2),
    Buffer.from(MARKERS[6]),
  ]);
}

const riff = (id, data) => {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
};
const webpOf = (...chunks) => {
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  return Buffer.concat([Buffer.from("RIFF"), u32(body.length, true), body]);
};
const pngChunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  return Buffer.concat([u32(data.length), body, u32(zlib.crc32(body))]);
};
const withPngChunks = (png, chunks) => {
  const end = 8 + 12 + png.readUInt32BE(8);
  return Buffer.concat([png.subarray(0, end), ...chunks, png.subarray(end)]);
};
const chunkNames = (webp) => {
  const names = [];
  for (let at = 12; at + 8 <= webp.length;) {
    names.push(webp.toString("latin1", at, at + 4));
    const length = webp.readUInt32LE(at + 4);
    at += 8 + length + (length % 2);
  }
  return names;
};
async function assertNothingKept(input) {
  assert.ok(
    MARKERS.some((m) => input.includes(m)),
    "the input must carry markers",
  );
  const out = await clean(input);
  assert.deepEqual(
    chunkNames(out.data).filter(
      (n) => !["VP8 ", "VP8L", "VP8X", "ALPH"].includes(n),
    ),
    [],
  );
  const meta = await sharp(out.data).metadata();
  assert.equal(meta.exif ?? meta.xmp ?? meta.iptc ?? meta.icc, undefined);
  for (const marker of MARKERS) assert.ok(!out.data.includes(marker), marker);
}

test("I-11: EXIF with GPS and a thumbnail, XMP, IPTC, a comment and trailing bytes leave nothing in the output", async () => {
  await assertNothingKept(await hostileJpeg());
});

test("I-11: a WebP with ICCP, EXIF, XMP and unknown chunks, and a PNG with text chunks and trailing bytes, leave nothing", async () => {
  const lossy = await pixels(64, 48).webp().toBuffer();
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x20 | 0x08 | 0x04;
  vp8x.writeUIntLE(63, 4, 3);
  vp8x.writeUIntLE(47, 7, 3);
  const exif = Buffer.concat([
    Buffer.from("Exif\0\0"),
    tiff(1, await pixels(8, 8).jpeg().toBuffer()),
  ]);
  await assertNothingKept(
    webpOf(
      riff("VP8X", vp8x),
      riff("ICCP", Buffer.from("profile")),
      lossy.subarray(12),
      riff("EXIF", exif),
      riff("XMP ", Buffer.from(MARKERS[3])),
      riff("JUNK", Buffer.from(MARKERS[6])),
    ),
  );
  const png = await pixels(64, 48).png().toBuffer();
  await assertNothingKept(
    Buffer.concat([
      withPngChunks(png, [
        pngChunk("tEXt", Buffer.from(`Comment\0${MARKERS[5]}`)),
        pngChunk(
          "iTXt",
          Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${MARKERS[3]}`),
        ),
        pngChunk(
          "zTXt",
          Buffer.concat([
            Buffer.from("k\0\0"),
            zlib.deflateSync(Buffer.from(MARKERS[0])),
          ]),
        ),
        pngChunk("eXIf", tiff(1, await pixels(8, 8).jpeg().toBuffer())),
      ]),
      Buffer.from(MARKERS[6]),
    ]),
  );
});

test("every EXIF orientation is applied, in JPEG, PNG and WebP", async () => {
  const colors = {
    R: [255, 0, 0],
    G: [0, 255, 0],
    B: [0, 0, 255],
    Y: [255, 255, 0],
  };
  const quadrants = (x, y) =>
    colors["RGBY"[(y < 20 ? 0 : 2) + (x < 40 ? 0 : 1)]];
  // Corners as displayed (top-left, top-right, bottom-left, bottom-right) per EXIF orientation 1-8.
  const displayed = {
    1: "RGBY",
    2: "GRYB",
    3: "YBGR",
    4: "BYRG",
    5: "RBGY",
    6: "BRYG",
    7: "YGBR",
    8: "GYRB",
  };
  const nearest = ([r, g, b]) =>
    Object.entries(colors).sort(
      (a, c) =>
        a[1].reduce((s, v, i) => s + (v - [r, g, b][i]) ** 2, 0) -
        c[1].reduce((s, v, i) => s + (v - [r, g, b][i]) ** 2, 0),
    )[0][0];
  for (let orientation = 1; orientation <= 8; orientation++) {
    const block = tiff(orientation, await pixels(8, 8).jpeg().toBuffer());
    const jpeg = await pixels(80, 40, quadrants)
      .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
      .toBuffer();
    const png = await pixels(80, 40, quadrants).png().toBuffer();
    const lossless = await pixels(80, 40, quadrants)
      .webp({ lossless: true })
      .toBuffer();
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x08;
    vp8x.writeUIntLE(79, 4, 3);
    vp8x.writeUIntLE(39, 7, 3);
    const inputs = {
      jpeg: Buffer.concat([
        jpeg.subarray(0, 2),
        segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0"), block])),
        jpeg.subarray(2),
      ]),
      png: withPngChunks(png, [pngChunk("eXIf", block)]),
      webp: webpOf(
        riff("VP8X", vp8x),
        lossless.subarray(12),
        riff("EXIF", Buffer.concat([Buffer.from("Exif\0\0"), block])),
      ),
    };
    for (const [format, input] of Object.entries(inputs)) {
      const out = await clean(input);
      const { data, info } = await sharp(out.data)
        .raw()
        .toBuffer({ resolveWithObject: true });
      assert.deepEqual(
        [out.width, out.height],
        orientation > 4 ? [40, 80] : [80, 40],
        `${format} ${orientation}`,
      );
      const at = (fx, fy) => {
        const i =
          (Math.floor(info.height * fy) * info.width +
            Math.floor(info.width * fx)) *
          info.channels;
        return nearest([data[i], data[i + 1], data[i + 2]]);
      };
      assert.equal(
        at(0.25, 0.25) + at(0.75, 0.25) + at(0.25, 0.75) + at(0.75, 0.75),
        displayed[orientation],
        `${format} orientation ${orientation}`,
      );
    }
  }
});

test("a file is judged by its content: magic bytes followed by SVG, HTML, ZIP or GIF, and other RIFF files, are refused", async () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>',
  );
  const magic = {
    jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    webp: Buffer.concat([
      Buffer.from("RIFF"),
      u32(100, true),
      Buffer.from("WEBP"),
    ]),
  };
  const gif = Buffer.from(
    "GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;",
    "latin1",
  );
  for (const head of Object.values(magic))
    for (const payload of [
      svg,
      Buffer.from("<html><script>1</script></html>"),
      Buffer.from("PK\x03\x04", "latin1"),
      gif,
    ])
      await assert.rejects(
        clean(Buffer.concat([head, payload])),
        unsupported("unreadable"),
      );
  for (const form of ["WAVE", "AVI "])
    await assert.rejects(
      clean(
        Buffer.concat([
          Buffer.from("RIFF"),
          u32(40, true),
          Buffer.from(form),
          Buffer.alloc(40),
        ]),
      ),
      unsupported("type"),
    );
  for (const file of [
    svg,
    gif,
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), svg]),
  ])
    await assert.rejects(clean(file), unsupported("type"));
});

test("the limit is 50 million pixels and 10 MiB, exactly", async () => {
  const grey = (width, height) =>
    sharp({ create: { width, height, channels: 3, background: "#888" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
  assert.deepEqual(
    [await clean(await grey(10000, 5000))].map((r) => [r.width, r.height])[0],
    [1600, 800],
  );
  await assert.rejects(clean(await grey(10000, 5001)), unsupported("size"));
  const small = await pixels(32, 32).png().toBuffer();
  const padded = (bytes) =>
    withPngChunks(small, [
      pngChunk("prVt", Buffer.alloc(bytes - small.length - 12, 0x41)),
    ]);
  assert.equal(
    (await clean(padded(10 * 1024 * 1024))).contentType,
    "image/webp",
  );
  await assert.rejects(
    clean(Buffer.concat([padded(10 * 1024 * 1024), Buffer.alloc(1)])),
    unsupported("size"),
  );
});

test("damaged and mutated files end as a clean WebP or an UnsupportedImage, never another error", async () => {
  let seed = 20261202;
  const random = (n) => (seed = (seed * 1664525 + 1013904223) >>> 0) % n;
  const seeds = [
    await hostileJpeg(6),
    await pixels(96, 64).jpeg({ progressive: true }).toBuffer(),
    await pixels(96, 64).png({ palette: true, colours: 16 }).toBuffer(),
    await pixels(96, 64)
      .toColourspace("rgb16")
      .png({ interlace: true })
      .toBuffer(),
    await pixels(96, 64).webp().toBuffer(),
    await pixels(96, 64).webp({ lossless: true }).toBuffer(),
  ];
  const mutate = (input) => {
    let b = Buffer.from(input);
    switch (random(4)) {
      case 0:
        for (let i = 1 + random(12); i > 0; i--)
          b[random(b.length)] ^= 1 << random(8);
        break;
      case 1:
        b = b.subarray(0, random(b.length));
        break;
      case 2: {
        const at = random(b.length);
        b = Buffer.concat([
          b.subarray(0, at),
          Buffer.from([random(256), random(256)]),
          b.subarray(at),
        ]);
        break;
      }
      default:
        for (let i = 1 + random(6); i > 0; i--)
          b[random(Math.min(b.length, 48))] = random(256);
    }
    return b;
  };
  const { UnsupportedImage } = load("aplicacion/photo-ports.js");
  for (let i = 0; i < 600; i++) {
    const input = mutate(seeds[i % seeds.length]);
    try {
      const out = await clean(input);
      assert.ok(out.width <= 1600 && out.height <= 1600);
      assert.deepEqual(
        chunkNames(out.data).filter(
          (n) => !["VP8 ", "VP8L", "VP8X", "ALPH"].includes(n),
        ),
        [],
      );
    } catch (error) {
      assert.ok(error instanceof UnsupportedImage, `iteration ${i}: ${error}`);
    }
  }
});
