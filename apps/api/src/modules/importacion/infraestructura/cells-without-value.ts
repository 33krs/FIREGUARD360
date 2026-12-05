// The cells of a sheet with no value to read: a formula that failed, or one
// stored without a result. The reading library answers them as empty, which
// would lose them without a word, so they are marked in the XML before it sees
// it. Nothing is evaluated: only whether a value is stored is looked at. The
// XML is bounded already and gone through once.

/** `NO_VALUE` (dominio/sheet) as a sheet writes it; the library undoes it. */
const marked = (reference: string) =>
  `<c r="${reference}" t="str"><v>_x0000_</v></c>`;

/** What is not an element, by how it starts and how it ends. */
const ASIDES = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"],
  ["<!", ">"],
] as const;

// A prefix is left out of a name, as the library does.
const NAME = /^\/?(?:[^\s/:]*:)?([^\s/]*)/;
const REFERENCE =
  /\s(?:[\w.-]+:)?r\s*=\s*(?:"([A-Za-z]+\d+)"|'([A-Za-z]+\d+)')/;
const TYPE = /\s(?:[\w.-]+:)?t\s*=\s*(?:"([^"]*)"|'([^']*)')/;

const attribute = (tag: string, pattern: RegExp): string | undefined => {
  const found = pattern.exec(tag);
  return found?.[1] ?? found?.[2];
};

/** What has been seen of the cell being gone through. */
interface OpenCell {
  start: number;
  reference: string | undefined;
  type: string | undefined;
  formula: boolean;
  /** Whether it has an element for a stored value, even an empty one. */
  value: boolean;
  /** Whether something is stored as its value. */
  stored: boolean;
}

const hasNoValue = ({ type, formula, value, stored }: OpenCell): boolean =>
  type === "e" ||
  // A formula may result in empty text, which is stored as an empty value.
  (formula && !stored && !(value && type === "str"));

/** Where the tag that starts at `from` ends, past quoted values; -1 if never. */
function endOfTag(xml: string, from: number): number {
  for (let at = from + 1; at < xml.length; at += 1) {
    const character = xml[at];
    if (character === ">") return at;
    if (character === '"' || character === "'") {
      at = xml.indexOf(character, at + 1);
      if (at < 0) return -1;
    }
  }
  return -1;
}

/**
 * The part with each such cell marked, or the same part when it has none. What
 * cannot be gone through is left as it is, for the library to refuse.
 */
export function markCellsWithoutValue(part: Buffer): Buffer {
  // Only a worksheet has cells.
  if (!part.includes("sheetData")) return part;
  const xml = part.toString("utf8");
  const pieces: string[] = [];
  let copied = 0;
  let inSheet = false;
  let inValue = false;
  let cell: OpenCell | undefined;
  /** Mark the cell that ends before `end`, if it has no value. */
  const close = (end: number) => {
    if (cell?.reference && hasNoValue(cell)) {
      pieces.push(xml.slice(copied, cell.start), marked(cell.reference));
      copied = end;
    }
    cell = undefined;
  };

  let from = 0;
  for (let at = xml.indexOf("<"); at >= 0; at = xml.indexOf("<", from)) {
    if (inValue && cell && xml.slice(from, at).trim() !== "")
      cell.stored = true;
    const aside = ASIDES.find(([start]) => xml.startsWith(start, at));
    if (aside) {
      const [start, finish] = aside;
      const end = xml.indexOf(finish, at + start.length);
      if (end < 0) break;
      if (inValue && cell && start === "<![CDATA[" && end > at + start.length)
        cell.stored = true;
      from = end + finish.length;
      continue;
    }
    const end = endOfTag(xml, at);
    if (end < 0) break;
    from = end + 1;
    const tag = xml.slice(at + 1, end);
    const closing = tag.startsWith("/");
    const empty = tag.endsWith("/");
    const name = NAME.exec(tag)?.[1];
    if (name === "sheetData") inSheet = true;
    else if (!inSheet) continue;
    else if (name === "c") {
      if (!closing)
        cell = {
          start: at,
          reference: attribute(tag, REFERENCE),
          type: attribute(tag, TYPE),
          formula: false,
          value: false,
          stored: false,
        };
      if (closing || empty) close(from);
    } else if (cell) {
      if (name === "v") {
        cell.value = true;
        inValue = !closing && !empty;
      } else if (!closing && name === "f") cell.formula = true;
      // A text written inside the cell is its value.
      else if (!closing && name === "is") cell.stored = true;
    }
  }
  if (pieces.length === 0) return part;
  pieces.push(xml.slice(copied));
  return Buffer.from(pieces.join(""));
}
