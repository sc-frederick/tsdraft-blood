import { FONTS } from "../src/fonts.ts";
import { isNumber, isString } from "../src/guards.ts";
import * as reference from "../src/paragraph-codes.ts";

const fonts = Object.keys(FONTS);
const literal = 0x80000000;

// A larger value goes to the reference before either buffer grows past 100 MB.
const most = 0x400000;

// By the numbers paragraph.blood gives. Each takes the code's letter and what it quotes.
export const problems = [
  undefined,
  () => reference.PARAGRAPH_CONTROL,
  () => reference.PARAGRAPH_ASTRAL,
  () => reference.PARAGRAPH_PRIVATE_USE,
  () => reference.PARAGRAPH_TOO_DEEP,
  () => reference.PARAGRAPH_NEVER_OPENED,
  () => reference.PARAGRAPH_NEVER_CLOSED,
  () => reference.PARAGRAPH_TRAILING,
  reference.paragraphNotLaidOut,
  reference.paragraphNoSemicolon,
  (_, code) => reference.paragraphUnknownCode(code),
  reference.paragraphCodeArgument,
  reference.paragraphUnknownFont,
  reference.paragraphShxBold,
  reference.paragraphNoBold,
  reference.paragraphItalic,
  reference.paragraphFontOption,
  reference.paragraphFontOptionTwice,
  () => reference.PARAGRAPH_STACK_SEPARATOR,
  () => reference.PARAGRAPH_STACK_LINED,
  () => reference.PARAGRAPH_STACK_PART,
  () => reference.PARAGRAPH_SHX_DIAMETER,
  (_, option) => reference.paragraphPropertyUnknown(option),
  () => reference.PARAGRAPH_SPACING_AT_LEAST,
  () => reference.PARAGRAPH_TAB_KIND,
];

const fields = { i: "indent", l: "left", r: "right", b: "before", a: "after" };

const justifications = {
  l: "left",
  c: "center",
  r: "right",
  j: "justified",
  d: "distributed",
};

const letters = Object.fromEntries(Object.entries(justifications).map(([k, v]) => [v, k]));
const operations = { parse: 0, plain: 1, part: 2, format: 3, list: 4 };

function dataView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Reads the words Blood gives. Text is stretches of `source` and units it does not hold. */
class Records {
  constructor(bytes, source) {
    this.view = dataView(bytes);
    this.source = source;
    this.at = 0;
  }

  get done() {
    return this.at >= this.view.byteLength;
  }

  word() {
    const value = this.view.getUint32(this.at, true);
    this.at += 4;

    return value;
  }

  number() {
    const value = this.view.getFloat64(this.at, true);
    this.at += 8;

    return value;
  }

  text(words) {
    const end = this.at + 4 * words;
    let text = "";

    while (this.at < end) {
      const word = this.word();
      text +=
        word >= literal
          ? String.fromCharCode(word - literal)
          : this.source.slice(word, this.word());
    }

    return text;
  }
}

function format(records, word) {
  const color = records.word();
  const size = records.number();
  const height = records.number();
  const widthFactor = records.number();
  const obliqueAngle = records.number();
  const font = (word >> 16) & 0xff;

  return {
    underline: (word & 0x10) !== 0,
    overline: (word & 0x20) !== 0,
    strikeThrough: (word & 0x40) !== 0,
    bold: (word & 0x80) !== 0,
    font: font === 0 ? undefined : fonts[font - 1],
    size,
    height: word & 0x200 ? height : undefined,
    widthFactor: word & 0x400 ? widthFactor : undefined,
    obliqueAngle: word & 0x800 ? obliqueAngle : undefined,
    align: (word >> 13) & 3,
    color: word & 0x1000 ? color : undefined,
    ...(word & 0x100 && { standIn: true }),
  };
}

function properties(records) {
  const words = records.word();
  const end = records.at + 4 * words;
  const out = {};

  const reset = (what) => {
    if (!out.reset?.includes(what)) out.reset = [...(out.reset ?? []), what];
  };

  while (records.at < end) {
    const word = records.word();
    const letter = String.fromCharCode(word & 0xff);
    const extra = word >>> 8;
    const kind = String.fromCharCode(extra & 0xff);

    if (letter === "x") out.heights = true;
    else if (letter === "q") {
      if (kind === "*") reset("justification");
      else out.justification = justifications[kind];
    } else if (letter === "s") {
      if (kind === "*") reset("spacing");
      else out.spacing = { style: kind, value: records.number() };
    } else if (letter === "t") {
      const tabs = [];

      for (let i = 0; i < extra; i++) tabs.push(records.number());
      out.tabs = tabs;
    } else out[fields[letter]] = records.number();
  }

  return out;
}

function piece(records, word, formats) {
  switch (word & 15) {
    case 2: {
      const run = formats[records.word()];
      const value = records.text(records.word());

      return { kind: "characters", value, format: run, diameter: (word & 16) !== 0 };
    }

    case 3:
      return word & 16 ? { kind: "break", column: true } : { kind: "break" };
    case 4: {
      const run = formats[records.word()];
      const over = records.word();
      const under = records.word();
      const top = records.text(over);
      const bottom = records.text(under);

      return {
        kind: "stack",
        top,
        bottom,
        separator: String.fromCharCode((word >> 8) & 0xff),
        format: run,
      };
    }

    default:
      return { kind: "properties", properties: properties(records) };
  }
}

function parsed(records, value) {
  const head = records.word();
  const letter = String.fromCharCode(records.word());
  const from = records.word();
  const quoted = value.slice(from, records.word());
  const flags = head >> 8;
  const formats = [];
  const pieces = [];

  while (!records.done) {
    const word = records.word();

    if ((word & 15) === 1) formats.push(format(records, word));
    else pieces.push(piece(records, word, formats));
  }

  return {
    pieces,
    problem: problems[head & 0xff]?.(letter, quoted),
    ownDiameter: (flags & 1) !== 0,
    columnBreak: (flags & 2) !== 0,
    fileFonts: [],
    fileProperties: [],
    malformed: (flags & 4) !== 0,
  };
}

/** The options of a `\p` code as [word, ...numbers], or undefined for the reference to read. */
function options(given) {
  const { indent, left, right, tabs, justification, before, after, spacing } = given;
  const out = [];
  const code = (letter, extra = 0) => letter.charCodeAt(0) | (extra << 8);

  const add = (letter, value) => {
    if (value !== undefined) out.push([code(letter), value]);
  };

  add("i", indent);
  add("l", left);
  add("r", right);

  if (tabs) {
    if (!Array.isArray(tabs)) return undefined;
    out.push([code("t", tabs.length), ...tabs]);
  }

  if (justification) {
    if (!Object.hasOwn(letters, justification)) return undefined;
    out.push([code("q", letters[justification].charCodeAt(0))]);
  }

  add("b", before);
  add("a", after);

  if (spacing) {
    if (spacing.style !== "m" && spacing.style !== "e") return undefined;

    if (spacing.value !== undefined) {
      out.push([code("s", spacing.style.charCodeAt(0)), spacing.value]);
    }
  }

  return out.every((option) => option.every(isNumber)) ? out : undefined;
}

const marks = new Map(
  ["1.", "1)", "A.", "a."].map((m) => [m, m.charCodeAt(0) | (m.charCodeAt(1) << 8)]),
);

/** The texts of a list end to end, with the lengths paragraph.blood takes, or undefined. */
function listed(items) {
  const texts = [];
  const lengths = [];

  for (const item of items) {
    const { text, items: under = [] } = isString(item) ? { text: item } : (item ?? {});

    if (!isString(text) || !Array.isArray(under)) return undefined;
    texts.push(text);
    lengths.push(text.length, under.length);

    for (const sub of under) {
      if (!isString(sub)) return undefined;
      texts.push(sub);
      lengths.push(sub.length);
    }
  }

  return { source: texts.join(""), lengths, rows: texts.length };
}

export function paragraphAPI(call) {
  /** Blood's records for a value, or undefined for one the reference must read. */
  function read(operation, value, capacity) {
    if (!isString(value) || value.length > most) return undefined;
    const input = new Uint8Array(4 + 2 * value.length);
    const view = dataView(input);
    view.setUint32(0, operations[operation], true);

    for (let i = 0; i < value.length; i++) view.setUint16(4 + 2 * i, value.charCodeAt(i), true);
    const bytes = call("tsdraft_paragraph", input, capacity, true);

    return bytes && new Records(bytes, value);
  }

  /** The text Blood writes after a zero word. */
  function written(records) {
    records.word();

    return records.text(records.view.byteLength / 4 - 1);
  }

  /** A stack's part, escaped, or undefined. */
  function part(text) {
    const records = read("part", text, 64 + 20 * (text?.length ?? 0));

    return records && written(records);
  }

  function stack(top, bottom, separator = "/") {
    const over = part(top);
    const under = part(bottom);

    if (over === undefined || under === undefined) return reference.stack(top, bottom, separator);

    return `\\S${over}${separator}${under};`;
  }

  return {
    parseParagraph(value) {
      // A format takes 40 bytes and at least two units, a run 20 and one, a number 8 and one.
      const records = read("parse", value, 64 + 20 * (value?.length ?? 0));

      return records ? parsed(records, value) : reference.parseParagraph(value);
    },
    plain(text) {
      const records = read("plain", text, 64 + 20 * (text?.length ?? 0));

      return records ? written(records) : reference.plain(text);
    },
    stack,
    superscript(text) {
      const over = part(text);

      return over === undefined ? reference.superscript(text) : `\\S${over}^ ;`;
    },
    subscript(text) {
      const under = part(text);

      return under === undefined ? reference.subscript(text) : `\\S^${under};`;
    },
    paragraphFormat(given) {
      const list = options(given);

      if (!list) return reference.paragraphFormat(given);
      const numbers = list.reduce((n, option) => n + option.length - 1, 0);
      const input = new Uint8Array(4 + 4 * list.length + 8 * numbers);
      const view = dataView(input);
      view.setUint32(0, operations.format, true);
      let at = 4;

      for (const [word, ...values] of list) {
        view.setUint32(at, word, true);
        at += 4;

        for (const value of values) {
          view.setFloat64(at, value, true);
          at += 8;
        }
      }

      // Each number takes at most 24 characters and a comma, each a word.
      const bytes = call("tsdraft_paragraph", input, 64 + 16 * list.length + 100 * numbers, true);

      return bytes ? written(new Records(bytes, "")) : reference.paragraphFormat(given);
    },
    list(items, settings = {}) {
      const { marks: first = "1.", subMarks = "A.", indent = 3 } = settings;
      const held = Array.isArray(items) && items.length > 0 ? listed(items) : undefined;

      if (
        !held ||
        !marks.has(first) ||
        !marks.has(subMarks) ||
        !isNumber(indent) ||
        held.source.length > most
      ) {
        return reference.list(items, settings);
      }

      const { source, lengths, rows } = held;
      const input = new Uint8Array(20 + 4 * lengths.length);
      const view = dataView(input);
      view.setUint32(0, operations.list, true);
      view.setUint32(4, marks.get(first), true);
      view.setUint32(8, marks.get(subMarks), true);
      view.setFloat64(12, indent, true);
      lengths.forEach((length, i) => view.setUint32(20 + 4 * i, length, true));

      // Three numbers, a mark and the codes between take fewer than 100 characters.
      const bytes = call("tsdraft_paragraph", input, 64 + 408 * rows, true);

      return bytes ? written(new Records(bytes, source)) : reference.list(items, settings);
    },
  };
}
