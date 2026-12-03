// A4 sheets of QR labels with pdfmake, to be cut along dashed guides.
import path from "node:path";
import pdfmake from "pdfmake";
import fonts from "pdfmake/fonts/Roboto";
import qr from "pdfmake/js/qrEnc";
import type { Label, LabelSize } from "../dominio/label-sheet";

const CM = 72 / 2.54;
const A4 = { width: 595.28, height: 841.89 };
/** What printers cannot reach is left blank. */
const MARGIN = CM;
const GUIDE = 0.5;
/** At each side of a text, within its cell. */
const SIDE_PADDING = 4;
/** The smallest a long code is printed. */
const SMALLEST = 5;

/** By the side of the QR. Fonts in points, `above` and `below` the QR too. */
const GRIDS: Record<
  LabelSize,
  {
    columns: number;
    rows: number;
    code: number;
    name: number;
    above: number;
    below: number;
  }
> = {
  2: { columns: 5, rows: 7, code: 8, name: 6, above: 7, below: 4 },
  3: { columns: 4, rows: 5, code: 9, name: 7, above: 9, below: 5 },
  5: { columns: 3, rows: 3, code: 11, name: 8, above: 14, below: 8 },
};

const fontDirectory = path.dirname(fonts.Roboto.normal) + path.sep;
pdfmake.setFonts(fonts);
// The document is made of what it is given: it reads its fonts and no more.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((file) => file.startsWith(fontDirectory));

/** Far more than a QR has modules, so that each comes out a whole number. */
const ENLARGED = 17_700;

/**
 * The QR of an address as an image of exact size. pdfmake's own `qr` node
 * rounds each module down to a whole point, which would print a 2 cm code at
 * 1.3 cm.
 */
function qrImage(address: string): string {
  const [background, ...modules] = qr.measure({
    qr: address,
    eccLevel: "Q",
    fit: ENLARGED,
  })._canvas;
  const unit = modules[0].w;
  const count = background.w / unit;
  // Neighbours in a row are drawn as one, which halves the document.
  const runs: { x: number; y: number; width: number }[] = [];
  for (const module of modules) {
    const x = module.x / unit;
    const y = module.y / unit;
    const run = runs.at(-1);
    if (run && run.y === y && run.x + run.width === x) run.width += 1;
    else runs.push({ x, y, width: 1 });
  }
  const shape = runs
    .map(({ x, y, width }) => `M${x} ${y}h${width}v1h-${width}z`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${count} ${count}"><path d="${shape}" fill="#000"/></svg>`;
}

/**
 * The widest a character of Roboto can be, in ems. Estimated upwards, so that
 * pdfmake never has to wrap a line again.
 */
function advance(character: string): number {
  if (/[MWm]/.test(character)) return 0.92;
  if (character === "w") return 0.8;
  if (/[ ijlI.,:;'!|]/.test(character)) return 0.3;
  if (/\p{Lu}/u.test(character)) return 0.74;
  // Latin letters, digits and their punctuation; anything else may be square.
  return /[\u0020-\u024f]/.test(character) ? 0.6 : 1;
}

const widthOf = (text: string) =>
  Array.from(text).reduce((sum, character) => sum + advance(character), 0);

/** Lines of `most` ems at most; a word is broken only when no line holds it. */
function wrap(text: string, most: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const joined = line ? `${line} ${word}` : word;
    if (widthOf(joined) <= most) {
      line = joined;
      continue;
    }
    if (line && widthOf(word) <= most) {
      lines.push(line);
      line = word;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (line && widthOf(line + character) > most) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** A code is never cut: a long one is printed smaller. */
function codeLines(code: string, width: number, size: number) {
  let fitting = size;
  while (fitting > SMALLEST && wrap(code, width / fitting).length > 2)
    fitting -= 0.5;
  return { lines: wrap(code, width / fitting), size: fitting };
}

/** A name that would take more than two lines ends in an ellipsis. */
function nameLines(name: string, width: number, size: number): string[] {
  const most = width / size;
  const lines = wrap(name, most);
  if (lines.length <= 2) return lines;
  const second = Array.from(lines[1]);
  while (second.length && widthOf(`${second.join("")}…`) > most) second.pop();
  return [lines[0], `${second.join("").trimEnd()}…`];
}

function cell(size: LabelSize, { code, name, address }: Label, width: number) {
  const grid = GRIDS[size];
  const text = width - 2 * SIDE_PADDING;
  const margin = [SIDE_PADDING, 0, SIDE_PADDING, 0];
  const centred = { alignment: "center", margin };
  const printed = codeLines(code, text, grid.code);
  return {
    stack: [
      {
        svg: qrImage(address),
        width: size * CM,
        height: size * CM,
        alignment: "center",
        margin: [0, grid.above, 0, grid.below],
      },
      {
        ...centred,
        text: printed.lines.join("\n"),
        fontSize: printed.size,
        bold: true,
      },
      {
        ...centred,
        text: nameLines(name, text, grid.name).join("\n"),
        fontSize: grid.name,
      },
    ],
  };
}

const dashed = () => ({ dash: { length: 3 } });
const none = () => 0;

const GUIDES = {
  hLineWidth: () => GUIDE,
  vLineWidth: () => GUIDE,
  hLineColor: () => "#999999",
  vLineColor: () => "#999999",
  hLineStyle: dashed,
  vLineStyle: dashed,
  paddingLeft: none,
  paddingRight: none,
  paddingTop: none,
  paddingBottom: none,
};

const slices = <T>(items: readonly T[], length: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / length) }, (_, at) =>
    items.slice(at * length, (at + 1) * length),
  );

/** One table for each page, so that a page never breaks inside a label. */
export function drawLabelSheet(
  size: LabelSize,
  labels: readonly Label[],
): Promise<Buffer> {
  const { columns, rows } = GRIDS[size];
  const width = (A4.width - 2 * MARGIN - (columns + 1) * GUIDE) / columns;
  // A little less than the page, so that the last row never moves on.
  const height = (A4.height - 2 * MARGIN - CM / 4) / rows - GUIDE;
  const content = slices(labels, columns * rows).map((page, number) => ({
    table: {
      widths: Array<number>(columns).fill(width),
      heights: height,
      dontBreakRows: true,
      body: slices(page, columns).map((row) => [
        ...row.map((label) => cell(size, label, width)),
        ...Array<string>(columns - row.length).fill(""),
      ]),
    },
    layout: GUIDES,
    ...(number > 0 && { pageBreak: "before" }),
  }));
  return pdfmake
    .createPdf({
      pageSize: "A4",
      pageMargins: MARGIN,
      info: { title: "Etiquetas" },
      content,
    })
    .getBuffer();
}
