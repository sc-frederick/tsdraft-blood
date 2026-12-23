import { capHeightOf } from "../src/fonts.ts";
import { isBigint, isNumber, isObjectOrArray, isString } from "../src/guards.ts";
import { bold, underline } from "../src/paragraph-codes.ts";
import * as paragraphs from "../src/paragraphs.ts";
import { boldFontKey, pdfFace } from "../src/pdf.ts";
import { pointStyleOf } from "../src/points.ts";
import { handleText } from "../src/read/model.ts";
import { shxFileKey } from "../src/shapes.ts";
import {
  attachTextFont,
  readTextFont,
  registerTextFont,
  textFontOf,
  textInk,
  withTextFonts,
} from "../src/text-font.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const limit = 64 << 20;
const decline = Symbol("font fallback");

const inkColumns = [
  "advances",
  "heads",
  "tails",
  "low",
  "high",
  "lefts",
  "rights",
  "tops",
  "bottoms",
  "stackTops",
];

const aligns = ["left", "center", "right"];
const valigns = ["top", "middle", "bottom"];
const figures = ["dot", "none", "plus", "cross", "tick"];

function protect(fn, standard) {
  return (...args) => {
    try {
      return fn(...args);
    } catch (error) {
      if (error !== decline) throw error;

      return standard(...args);
    }
  };
}

// A fallback must not repeat a getter, an iterator, or a proxy trap.
function property(object, key, own = false) {
  if (!isObjectOrArray(object) || isProxy?.(object)) throw decline;
  const field = Object.getOwnPropertyDescriptor(object, key);

  if (!field) {
    if (!own && key in object) throw decline;

    return;
  }

  if (!("value" in field)) throw decline;

  return field;
}

function get(object, key) {
  return property(object, key)?.value;
}

function array(value) {
  if (
    isProxy?.(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    Object.hasOwn(value, Symbol.iterator) ||
    Object.hasOwn(value, "map") ||
    Object.hasOwn(value, "reduce") ||
    Object.hasOwn(value, "constructor") ||
    value.length > 500000
  )
    throw decline;

  return value;
}

function list(values) {
  const result = [];

  for (let i = 0, n = array(values).length; i < n; i++) {
    const field = property(values, i);

    if (!field) throw decline;
    result.push(field.value);
  }

  return result;
}

function tag(field) {
  if (!field) return 0;
  const v = field.value;

  return v == null ? 1 : isString(v) ? 2 : isNumber(v) ? 3 : 4;
}

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function utf8(text) {
  if (!isString(text) || text.length > limit || !text.isWellFormed()) throw decline;

  return encoder.encode(text);
}

function number(value) {
  return isNumber(value) ? value : NaN;
}

function doubles(op, values) {
  const input = new Uint8Array(1 + 8 * values.length);
  input[0] = op;
  const data = view(input);

  for (let i = 0; i < values.length; i++) data.setFloat64(1 + 8 * i, values[i], true);

  return input;
}

function fileBytes(file) {
  if (isProxy?.(file)) throw decline;

  if (!(file instanceof Uint8Array)) return;

  for (const key of ["byteLength", "length", "buffer", "byteOffset", "subarray"]) {
    if (Object.hasOwn(file, key)) throw decline;
  }

  if (file.byteLength > limit || file.buffer.detached) throw decline;

  return file;
}

// The only copy that survives registration is the measurement table.
// JS owns Unicode property matching and the shared face/style WeakMaps.
function register(file, reply) {
  const status = reply[0];
  const data = view(reply);

  if (status === 2) throw new RangeError(decoder.decode(reply.subarray(1)));
  const start = status === 1 ? 5 + data.getUint32(1, true) : reply.length;
  const family = decoder.decode(reply.subarray(status === 1 ? 5 : 1, start));

  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(family))
    throw new RangeError("The font in " + file + " needs a readable family name");

  if (status === 4) throw new RangeError("Use the regular, static face of " + family);

  if (status === 5)
    throw new RangeError("The font in " + file + " needs a capital A and a Windows descent");
  const at = (i) => data.getFloat64(start + i * 8, true);
  const rows = (reply.length - start - 32) / 81;

  const ink = {
    unit: at(1),
    below: at(2),
    afterStack: at(3),
    available: Array.from(reply.subarray(reply.length - rows), Boolean),
  };

  for (let i = 0; i < inkColumns.length; i++) {
    const column = new Array(rows);

    for (let j = 0; j < rows; j++) column[j] = at(4 + 10 * j + i);
    ink[inkColumns[i]] = column;
  }

  return registerTextFont({ file, family, capHeight: at(0) }, ink);
}

export function fontAPI(call) {
  function ask(input, capacity) {
    const reply = call("tsdraft_font", input, capacity, true);

    if (!reply) throw decline;

    return reply;
  }

  function named(op, name, rest, flag = false) {
    const bytes = utf8(name);
    const n = 6 + bytes.length + (rest?.length ?? 0);

    if (n > limit) throw decline;
    const input = new Uint8Array(n);
    input[0] = op;
    input[1] = Number(Boolean(flag));
    view(input).setUint32(2, bytes.length, true);
    input.set(bytes, 6);

    if (rest) input.set(rest, 6 + bytes.length);

    return ask(input, op === 11 ? 16384 : op === 10 ? 64 : op === 17 ? 17 : op <= 9 ? 8 : n + 16);
  }

  function written(op, name, rest) {
    return decoder.decode(named(op, name, rest).subarray(1));
  }

  function read(file, bytes) {
    if (!isString(file) || file.length > 255) return register(file, named(11, ""));
    const raw = fileBytes(bytes);

    return register(file, named(11, file, raw, raw !== undefined));
  }

  function attach(drawing, given) {
    const fonts = list(given);
    // Bound the projected name lists before making their folded copies.
    let remaining = limit;

    function project(family, file) {
      remaining -= 24 + family.length + file.length;

      if (remaining < 0) throw decline;

      return { family: family.toLowerCase(), file: file.toLowerCase() };
    }

    const names = fonts.map((face) => {
      if (!textInk(face)) throw new TypeError("Supply a face made by readTextFont");

      return project(face.family, face.file);
    });

    const textStyles = list(get(drawing, "textStyles"));

    const styles = textStyles.map((style) => {
      const family = get(style, "family") ?? "";
      const file = get(style, "font") ?? "";

      if (!isString(file) || !isString(family)) throw decline;

      if (
        get(style, "glyphFile") ||
        get(style, "bigFont") ||
        family.length > 127 ||
        file.length > 1024
      )
        return null;

      return project(family, file);
    });

    const payload = plainBytes({ fonts: names, styles }, limit - 1);

    if (!payload) throw decline;
    const input = new Uint8Array(payload.length + 1);
    input[0] = 12;
    input.set(payload, 1);
    const picked = view(ask(input, 1 + styles.length * 4));
    let changed = false;

    for (let i = 0; i < styles.length; i++) {
      const style = textStyles[i];
      const id = picked.getUint32(1 + 4 * i, true);
      const face = id ? fonts[id - 1] : undefined;

      if (face === textFontOf(style)) continue;

      // Spreading a style can otherwise change the next style in the list.
      for (const key of Reflect.ownKeys(style)) property(style, key, true);
      const measured = { ...style };

      if (face) attachTextFont(measured, face);
      textStyles[i] = measured;
      changed = true;
    }

    return changed ? { ...drawing, textStyles } : drawing;
  }

  function direction(rotation) {
    const result = view(ask(doubles(1, [number(rotation)]), 16));

    return [result.getFloat64(0, true), result.getFloat64(8, true)];
  }

  // Snapshot the origin and Blood's rounded direction once. Each point
  // placed by this closure then needs no allocation across the ABI.
  function place(paragraph) {
    const [cos, sin] = direction(get(paragraph, "rotation"));
    const [x, y] = paragraph.at ?? [0, 0];

    return (along, up) => [x + along * cos - up * sin, y + along * sin + up * cos];
  }

  function gutter(columns, height) {
    const given = get(columns, "gutter");

    if ((given != null && !isNumber(given)) || (given == null && !isNumber(height))) throw decline;
    const result = ask(doubles(2, [given ?? NaN, Number.isNaN(given) ? NaN : number(height)]), 8);

    return view(result).getFloat64(0, true);
  }

  function columnsHeld(paragraph, layout) {
    // settingsOf reads these even for a paragraph without columns.
    for (const key of [
      "lineSpacing",
      "font",
      "fileFont",
      "align",
      "valign",
      "height",
      "width",
      "widthFactor",
      "obliqueAngle",
      "lineSpacingStyle",
    ])
      property(paragraph, key);
    const columns = get(paragraph, "columns");

    if (!isObjectOrArray(columns)) return;
    const boxes = array(get(layout, "columns"));
    const heights = get(columns, "heights");
    const gutter = get(columns, "gutter");
    const count = get(columns, "count");
    const n = Array.isArray(heights) ? Math.min(1000, array(heights).length) : -1;

    const values = [
      number(get(paragraph, "height")),
      number(get(paragraph, "width")),
      gutter == null ? NaN : Number.isFinite(gutter) ? gutter : 0,
      count === undefined ? NaN : Number.isFinite(count) ? count : Infinity,
      n,
    ];

    if (n < 0) values.push(number(get(columns, "height")));

    for (let i = 0; i < n; i++) values.push(number(get(heights, i)));

    for (let i = 0; i < boxes.length; i++) {
      const box = array(get(boxes, i));
      // Destructuring advances through x as well as y.
      property(box, 0);
      property(box, 2);

      const bottom = get(box, 1),
        top = get(box, 3);

      if (!isNumber(bottom) || !isNumber(top)) throw decline;
      values.push(bottom, top);
    }

    const data = view(ask(doubles(7, values), 8 * (7 + Math.max(boxes.length, 1))));
    const at = (i) => data.getFloat64(i * 8, true);
    const type = at(0);

    return {
      type,
      count: at(1),
      width: at(2),
      gutter: at(3),
      height: at(4),
      auto: type === 2 && n < 0,
      heights: Array.from({ length: data.byteLength / 8 - 7 }, (_, i) => at(7 + i)),
      total: at(5),
      tallest: at(6),
    };
  }

  function inStyle(paragraph, style) {
    const keys = ["font", "widthFactor", "obliqueAngle"];
    const local = keys.map((k) => property(paragraph, k));
    const own = keys.map((k) => (isObjectOrArray(style) ? property(style, k, true) : undefined));
    const face = textFontOf(style);

    const picked = ask(
      Uint8Array.of(8, ...local.map(tag), ...own.map(tag), Number(Boolean(face))),
      4,
    );

    const field = (i) => [undefined, local[i]?.value, own[i]?.value, ""][picked[i]];
    const fileFont = picked[3] === 2 ? face : get(paragraph, "fileFont");

    return {
      value: paragraph.value,
      height: paragraph.height,
      width: paragraph.width,
      at: paragraph.at,
      rotation: paragraph.rotation,
      align: paragraph.align,
      valign: paragraph.valign,
      lineSpacing: paragraph.lineSpacing,
      lineSpacingStyle: paragraph.lineSpacingStyle,
      columns: paragraph.columns,
      font: field(0),
      ...(fileFont && { fileFont }),
      widthFactor: field(1),
      obliqueAngle: field(2),
    };
  }

  function attachment(paragraph) {
    const a = get(paragraph, "align"),
      v = get(paragraph, "valign");

    return named(3, isString(a) ? a : "", utf8(isString(v) ? v : ""))[0];
  }

  function attachmentPlace(value) {
    const result = ask(doubles(4, [number(value)]), 2);

    if (result.length === 2) return { align: aligns[result[0]], valign: valigns[result[1]] };
  }

  function spacing(paragraph) {
    const value = get(paragraph, "lineSpacingStyle");

    return named(5, isString(value) ? value : "")[0];
  }

  function pointStyle(mode, size) {
    const bytes = ask(doubles(6, [number(mode), number(size)]), 9);

    const code = bytes[8],
      value = view(bytes).getFloat64(0, true);

    return {
      figure: figures[code & 31],
      ...(code & 32 && { circle: true }),
      ...(code & 64 && { square: true }),
      size: value > 0 ? value : { percent: -value },
    };
  }

  function handle(value, below) {
    // A long group needs only its ends examined. Do not encode it all.
    if (isString(value) && value.length > 4096) throw decline;
    let bound;

    if (below !== undefined) {
      if (!isBigint(below)) throw decline;

      if (below <= 0xffffffffffffffffn) {
        bound = new Uint8Array(8);
        view(bound).setBigUint64(0, below < 0n ? 0n : below, true);
      }
    }

    const answer = named(17, value, bound);

    return answer[0] === 0 ? undefined : decoder.decode(answer.subarray(1));
  }

  return {
    readTextFont: protect(read, readTextFont),
    textFontOf,
    withTextFonts: protect(attach, withTextFonts),
    paragraphColumnsHeld: protect(columnsHeld, paragraphs.paragraphColumnsHeld),
    paragraphGutter: protect(gutter, paragraphs.paragraphGutter),
    paragraphDirection: protect(direction, paragraphs.paragraphDirection),
    placer: protect(place, paragraphs.placer),
    paragraphInStyle: protect(inStyle, paragraphs.paragraphInStyle),
    paragraphAttachment: protect(attachment, paragraphs.paragraphAttachment),
    attachmentPlace: protect(attachmentPlace, paragraphs.attachmentPlace),
    lineSpacingStyleCode: protect(spacing, paragraphs.lineSpacingStyleCode),
    bold: protect((text, font) => written(13, font, utf8(text)), bold),
    boldFontKey: protect((font) => written(14, font), boldFontKey),
    underline: protect((text) => written(15, text), underline),
    capHeightOf: protect(
      (font, bold) => view(named(9, font, undefined, bold)).getFloat64(0, true) || undefined,
      capHeightOf,
    ),
    pdfFace: protect(
      (font, file, bold) => decoder.decode(named(10, font, fileBytes(file), bold).subarray(1)),
      pdfFace,
    ),
    pointStyleOf: protect(pointStyle, pointStyleOf),
    shxFileKey: protect((file) => written(16, file), shxFileKey),
    handleText: protect(handle, handleText),
  };
}
