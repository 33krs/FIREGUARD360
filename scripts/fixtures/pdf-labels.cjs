// Reads back what a label sheet draws: each filled path with the squares it is
// made of, and each piece of text, on its page. Only as much of PDF as pdfkit
// writes. Coordinates are points from the top left corner of the page.
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const zlib = require("node:zlib");
const jsQR = require("jsqr");

const A4 = { width: 595.28, height: 841.89 };

function objectsOf(buffer) {
  const text = buffer.toString("latin1");
  const objects = new Map();
  for (const [, id, body] of text.matchAll(
    /(?:^|\n)(\d+) 0 obj\r?\n([\s\S]*?)\r?\nendobj/g,
  )) {
    const at = body.indexOf("stream\n");
    const head = at < 0 ? body : body.slice(0, at);
    let stream;
    if (at >= 0) {
      const raw = Buffer.from(
        body.slice(at + 7, body.lastIndexOf("\nendstream")),
        "latin1",
      );
      stream = /FlateDecode/.test(head) ? zlib.inflateSync(raw) : raw;
    }
    objects.set(id, { head, stream });
  }
  return objects;
}

const reference = (head, name) =>
  new RegExp(`/${name}\\s+(\\d+) 0 R`).exec(head)?.[1];

/** The characters of each glyph, as the font's ToUnicode table says. */
function charactersOf(cmap) {
  const glyphs = new Map();
  const decode = (hex) =>
    String.fromCharCode(
      ...hex.match(/.{4}/g).map((unit) => parseInt(unit, 16)),
    );
  for (const [, from, , list] of cmap.matchAll(
    /<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4})>\s*\[([^\]]*)\]/g,
  ))
    [...list.matchAll(/<([0-9a-fA-F]+)>/g)].forEach(([, hex], index) =>
      glyphs.set(parseInt(from, 16) + index, decode(hex)),
    );
  return glyphs;
}

function fontsOf(objects, page) {
  const resources = reference(page.head, "Resources");
  const head = resources ? objects.get(resources).head : page.head;
  const list = /\/Font\s*<<([\s\S]*?)>>/.exec(head)?.[1] ?? "";
  const fonts = new Map();
  for (const [, name, id] of list.matchAll(/\/(\w+)\s+(\d+) 0 R/g)) {
    const table = reference(objects.get(id).head, "ToUnicode");
    fonts.set(name, charactersOf(objects.get(table).stream.toString("latin1")));
  }
  return fonts;
}

const times = (m, n) => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

function readPage(content, fonts) {
  const fills = [];
  const texts = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  const saved = [];
  let path = [];
  let font;
  let size = 0;
  let line = [1, 0, 0, 1, 0, 0];
  let operands = [];
  const point = (x, y) => [
    matrix[0] * x + matrix[2] * y + matrix[4],
    A4.height - (matrix[1] * x + matrix[3] * y + matrix[5]),
  ];
  const tokens = content.match(/\[[^\]]*\]|<[0-9a-fA-F]*>|\/[^\s/<[]+|[^\s]+/g);
  for (const token of tokens ?? []) {
    if (/^[-+]?[\d.]+(e-?\d+)?$/.test(token)) {
      operands.push(Number(token));
      continue;
    }
    if (/^[[<]/.test(token) || token.startsWith("/")) {
      operands.push(token);
      continue;
    }
    const n = operands;
    if (token === "q") saved.push(matrix);
    else if (token === "Q") matrix = saved.pop();
    else if (token === "cm") matrix = times(n, matrix);
    else if (token === "m") path.push([point(n[0], n[1])]);
    else if (token === "l") path.at(-1).push(point(n[0], n[1]));
    else if (token === "c") path.at(-1).push(point(n[4], n[5]));
    else if (token === "re") {
      const [x, y, w, h] = n;
      path.push([point(x, y), point(x + w, y + h)]);
    } else if (["f", "f*", "B", "B*"].includes(token)) {
      fills.push(
        path.map((points) => {
          const xs = points.map(([x]) => x);
          const ys = points.map(([, y]) => y);
          return {
            left: Math.min(...xs),
            top: Math.min(...ys),
            right: Math.max(...xs),
            bottom: Math.max(...ys),
          };
        }),
      );
      path = [];
    } else if (["n", "S", "s"].includes(token)) path = [];
    else if (token === "Tm") line = [...n];
    else if (token === "Tf") {
      font = fonts.get(n[0].slice(1));
      size = n[1];
    } else if (token === "Tj" || token === "TJ") {
      const value = [...n[0].matchAll(/<([0-9a-fA-F]*)>/g)]
        .flatMap(([, hex]) => hex.match(/.{4}/g) ?? [])
        .map((glyph) => font.get(parseInt(glyph, 16)) ?? "�")
        .join("");
      const [x, y] = point(line[4], line[5]);
      texts.push({ text: value, x, y, size });
    }
    operands = [];
  }
  return { fills, texts };
}

/** Every page of the document, in order. */
function readSheet(buffer) {
  const objects = objectsOf(buffer);
  const tree = [...objects.values()].find(({ head }) =>
    /\/Type\s*\/Pages\b/.test(head),
  );
  const kids = /\/Kids\s*\[([^\]]*)\]/.exec(tree.head)[1];
  return [...kids.matchAll(/(\d+) 0 R/g)].map(([, id]) => {
    const page = objects.get(id);
    const media = /\/MediaBox\s*\[([^\]]*)\]/.exec(page.head)[1];
    const content = objects.get(reference(page.head, "Contents")).stream;
    return {
      media: media.trim().split(/\s+/).map(Number),
      ...readPage(content.toString("latin1"), fontsOf(objects, page)),
    };
  });
}

/** The square a filled path covers. */
function boundsOf(squares) {
  return {
    left: Math.min(...squares.map(({ left }) => left)),
    top: Math.min(...squares.map(({ top }) => top)),
    right: Math.max(...squares.map(({ right }) => right)),
    bottom: Math.max(...squares.map(({ bottom }) => bottom)),
  };
}

/** What a reader finds in the drawing, with a white margin around it. */
function decode(squares) {
  const box = boundsOf(squares);
  const scale = 360 / (box.right - box.left);
  const margin = 40;
  const side = 360 + margin * 2;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const square of squares) {
    const [x0, x1] = [square.left, square.right].map((x) =>
      Math.round((x - box.left) * scale + margin),
    );
    const [y0, y1] = [square.top, square.bottom].map((y) =>
      Math.round((y - box.top) * scale + margin),
    );
    for (let y = y0; y < y1; y += 1)
      for (let x = x0; x < x1; x += 1)
        pixels.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
  }
  return jsQR(pixels, side, side)?.data;
}

/**
 * The labels of a document in reading order: where each QR is, what it says and
 * the lines printed under it. Every line of a page must belong to one label.
 */
function readLabels(buffer) {
  return readSheet(buffer).flatMap((page, number) => {
    const labels = page.fills
      .filter((squares) => squares.length > 20)
      .map((squares) => ({
        page: number,
        box: boundsOf(squares),
        address: decode(squares),
        lines: [],
      }))
      .sort(
        (one, other) =>
          Math.round(one.box.top) - Math.round(other.box.top) ||
          one.box.left - other.box.left,
      );
    const centre = ({ box }) => (box.left + box.right) / 2;
    // A cell is as wide as the least distance between two columns.
    const columns = [...new Set(labels.map((l) => Math.round(centre(l))))];
    const cell = Math.min(
      A4.width * 2,
      ...columns.flatMap((x) =>
        columns.filter((other) => other > x).map((other) => other - x),
      ),
    );
    for (const text of page.texts) {
      // The nearest QR above, whose cell holds where the line starts.
      const owner = labels
        .filter(
          (label) =>
            label.box.bottom < text.y &&
            Math.abs(text.x - centre(label)) <= cell / 2,
        )
        .sort((one, other) => other.box.top - one.box.top)[0];
      assert.ok(owner, `a line belongs to no label: ${text.text}`);
      owner.lines.push(text);
    }
    return labels;
  });
}

module.exports = { A4, readLabels, readSheet };
