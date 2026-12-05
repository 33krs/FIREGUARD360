// An .xlsx file is a zip of XML parts. The parts the reader needs are expanded
// here, within a total size, and packed again uncompressed: the reading library
// allocates whatever a zip says an entry holds, so it only ever sees sizes that
// were counted here. Anything unusual about the zip is refused. Cells with no
// value to read are marked on the way.
import { crc32, inflateRawSync } from "node:zlib";
import { FileRefused } from "../dominio/sheet";
import { markCellsWithoutValue } from "./cells-without-value";

/**
 * What the XML parts of a file may expand to, all together: a sheet of 1,000
 * rows takes less than 1 MB.
 */
export const MAX_EXPANDED_BYTES = 20 * 1024 * 1024;
/** A workbook has a few dozen parts. */
const MAX_PARTS = 1_000;

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
/** The mark that a size or an offset is elsewhere, as zip64 does. */
const ELSEWHERE = 0xffffffff;
const STORED = 0;
const DEFLATED = 8;

interface Part {
  name: Buffer;
  data: Buffer;
}

const unreadable = () => new FileRefused("unreadable");

/** Where the record that ends the archive begins. */
function endOf(file: Buffer): number {
  const lowest = Math.max(0, file.length - END_SIZE - MAX_COMMENT);
  for (let at = file.length - END_SIZE; at >= lowest; at -= 1)
    if (
      file.readUInt32LE(at) === END &&
      at + END_SIZE + file.readUInt16LE(at + 20) === file.length
    )
      return at;
  throw unreadable();
}

/** One entry expanded, to no more than `room` bytes. */
function expand(data: Buffer, method: number, room: number): Buffer {
  let expanded = data;
  if (method === DEFLATED) {
    try {
      // One more than there is room for, to tell that it does not fit.
      expanded = inflateRawSync(data, { maxOutputLength: room + 1 });
    } catch (error) {
      if ((error as { code?: unknown }).code === "ERR_BUFFER_TOO_LARGE")
        throw new FileRefused("expands_too_much");
      throw unreadable();
    }
  } else if (method !== STORED) throw unreadable();
  if (expanded.length > room) throw new FileRefused("expands_too_much");
  return expanded;
}

/** The XML parts of the archive, as its central directory lists them. */
function xmlParts(file: Buffer, maxBytes: number): Part[] {
  const end = endOf(file);
  const entries = file.readUInt16LE(end + 10);
  if (entries > MAX_PARTS) throw unreadable();
  let at = file.readUInt32LE(end + 16);
  let room = maxBytes;
  const names = new Set<string>();
  const parts: Part[] = [];
  for (let entry = 0; entry < entries; entry += 1) {
    if (file.readUInt32LE(at) !== CENTRAL) throw unreadable();
    const flags = file.readUInt16LE(at + 8);
    const method = file.readUInt16LE(at + 10);
    const size = file.readUInt32LE(at + 20);
    const nameLength = file.readUInt16LE(at + 28);
    const local = file.readUInt32LE(at + 42);
    const name = file.subarray(at + 46, at + 46 + nameLength);
    at +=
      46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);

    const written = name.toString("utf8");
    // The same parts the library reads; nothing else is ever expanded.
    if (!written.endsWith(".xml") && !written.endsWith(".xml.rels")) continue;
    // The first bit says the entry is encrypted.
    if (flags & 1 || size === ELSEWHERE || names.has(written))
      throw unreadable();
    names.add(written);
    if (file.readUInt32LE(local) !== LOCAL) throw unreadable();
    const start =
      local +
      30 +
      file.readUInt16LE(local + 26) +
      file.readUInt16LE(local + 28);
    if (start + size > file.length) throw unreadable();
    // The size an entry says it expands to is not looked at.
    const data = expand(file.subarray(start, start + size), method, room);
    room -= data.length;
    parts.push({ name, data: markCellsWithoutValue(data) });
  }
  return parts;
}

/** A zip of those parts, none of them compressed. */
function pack(parts: readonly Part[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of parts) {
    // Version, flags (UTF-8 names), method, time, date, check, sizes, lengths.
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x0800, 2);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL);
    locals.push(local, fields, name, data);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(CENTRAL, 0);
    record.writeUInt16LE(20, 4);
    fields.copy(record, 6);
    record.writeUInt32LE(offset, 42);
    central.push(record, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(END_SIZE);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * The file again with only its XML parts, uncompressed. Throws `FileRefused`
 * when it is not a zip that can be taken or its parts expand beyond `maxBytes`.
 */
export function boundedZip(
  file: Buffer,
  maxBytes = MAX_EXPANDED_BYTES,
): Buffer {
  try {
    return pack(xmlParts(file, maxBytes));
  } catch (error) {
    // Reading past the end of the file: its records point outside of it.
    throw error instanceof FileRefused ? error : unreadable();
  }
}
