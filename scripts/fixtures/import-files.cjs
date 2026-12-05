// .xlsx files written by hand, for what no spreadsheet library would write:
// formulas with a stored result, bombs and impossible cell references.
const { Buffer } = require("node:buffer");
const zlib = require("node:zlib");

/**
 * A zip of those entries. `declared` overrides the size an entry says it has
 * once expanded, and `stored` keeps the entries uncompressed.
 */
function zip(entries, { declared, stored = false, flags = 0 } = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content);
    const packed = stored ? data : zlib.deflateRawSync(data);
    const label = Buffer.from(name);
    const size = declared?.[name] ?? data.length;
    const fields = (header, at) => {
      header.writeUInt16LE(20, at);
      header.writeUInt16LE(flags, at + 2);
      header.writeUInt16LE(stored ? 0 : 8, at + 4);
      header.writeUInt32LE(zlib.crc32(data), at + 10);
      header.writeUInt32LE(packed.length, at + 14);
      header.writeUInt32LE(size, at + 18);
      header.writeUInt16LE(label.length, at + 22);
    };
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    fields(local, 4);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    fields(record, 6);
    record.writeUInt32LE(offset, 42);
    locals.push(local, label, packed);
    central.push(record, label);
    offset += local.length + label.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The parts of a workbook with one sheet holding those `<row>` elements. */
const parts = (rows, extra = {}) => ({
  "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`,
  ...extra,
});

const text = (ref, value) =>
  `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const row = (number, ...cells) => `<row r="${number}">${cells.join("")}</row>`;

/** The headers of the four columns a file must have. */
const HEADERS = row(
  1,
  text("A1", "codigo"),
  text("B1", "nombre"),
  text("C1", "categoria"),
  text("D1", "estado"),
);

const workbook = (rows, extra, options) => zip(parts(rows, extra), options);

module.exports = { HEADERS, parts, row, text, workbook, zip };
