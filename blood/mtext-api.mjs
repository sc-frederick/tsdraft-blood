// Preserve the identity of a supplied face without sending the font file.
// Only fields read by mtextToMeasure cross the ABI.
import { isObjectOrArray, isString } from "../src/guards.ts";
import * as reference from "../src/read/mtext.ts";
import { textFontOf, textInk } from "../src/text-font.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { layoutOf, measureOf, suppliedTable } from "./paragraph-layout.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { requestBytes } from "./response.mjs";

const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;
const decline = Symbol("unsupported MTEXT");
const limit = 32 << 20;

function field(record, key) {
  if (!isObjectOrArray(record) || isProxy?.(record)) throw decline;
  const prototype = Object.getPrototypeOf(record);

  if (prototype !== null && prototype !== Object.prototype && prototype !== Array.prototype)
    throw decline;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);

  if (!descriptor) {
    if (key in record) throw decline;

    return;
  }

  if (!("value" in descriptor)) throw decline;

  return descriptor.value;
}

function numbers(record, keys) {
  const data = {};

  for (const key of keys) {
    const value = field(record, key);

    if (value === undefined) continue;

    if (!Number.isFinite(value)) throw decline;
    data[key] = value;
  }

  return data;
}

function list(values, point) {
  if (
    isProxy?.(values) ||
    !Array.isArray(values) ||
    Object.getPrototypeOf(values) !== Array.prototype
  )
    throw decline;

  if (point ? values.length !== 2 : !values.length || values.length > 1000) throw decline;
  const data = [];

  for (let i = 0; i < values.length; i++) {
    const value = field(values, i);

    if (!Number.isFinite(value)) throw decline;
    data.push(value);
  }

  return data;
}

function project(mtext, style, op) {
  if (!littleEndian || !originalFaces()) return;
  const value = field(mtext, "value");

  if (!isString(value) || value.length > 0x400000) return;
  const entity = numbers(mtext, ["height", "width", "attachment", "lineSpacing", "rotation"]);
  entity.value = value;
  const at = field(mtext, "at");

  if (at !== undefined) entity.at = list(at, true);
  const spacing = field(mtext, "lineSpacingStyle");

  if (spacing !== undefined) {
    if (!isString(spacing)) return;
    entity.lineSpacingStyle = spacing;
  }

  const columns = field(mtext, "columns");

  if (columns !== undefined) {
    entity.columns = numbers(columns, ["gutter", "count", "height"]);
    const count = entity.columns.count;

    if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) return;
    const heights = field(columns, "heights");

    if (heights !== undefined) entity.columns.heights = list(heights, false);
  }

  const data = { entity };
  let fileFont, table;

  if (style !== undefined) {
    data.style = numbers(style, ["widthFactor", "oblique"]);

    for (const key of ["family", "font"]) {
      const name = field(style, key);

      if (name === undefined) continue;

      if (!isString(name) || name.length > 16384) return;
      data.style[key] = name;
    }

    fileFont = textFontOf(style);

    if (fileFont) {
      const ink = textInk(fileFont);
      const family = field(fileFont, "family");

      if (!ink || !isString(family)) return;
      data.family = family;
      table = suppliedTable(ink);
    }
  }

  const json = plainBytes(data, limit);

  if (!json || 4 + json.length + (table?.length ?? 0) > limit) return;
  const input = new Uint8Array(5 + json.length + (table?.length ?? 0));
  input[0] = op;
  new DataView(input.buffer).setUint32(1, json.length, true);
  input.set(json, 5);

  if (table) input.set(table, 5 + json.length);

  return { input, entity, fileFont };
}

export function mtextAPI(call, within = (run) => run()) {
  function ask(op, mtext, style) {
    let request;

    try {
      request = project(mtext, style, op);
    } catch (error) {
      if (error !== decline) throw error;
    }

    if (!request) return;
    const { input, entity, fileFont } = request;
    const capacity = Math.max(8192, Math.min(1 << 20, 1024 + 24 * entity.value.length));
    const result = requestBytes(call, "tsdraft_layout", input, capacity, (64 << 20) + 24);

    if (!result) return;
    const [widthFactor, obliqueAngle, lean] = new Float64Array(result.buffer, result.byteOffset, 3);
    const bytes = result.subarray(24);
    const numbers = new Float64Array(bytes.buffer, bytes.byteOffset, bytes.length >> 3);
    const answer = { bytes, numbers };

    return op === 18
      ? measureOf(answer, entity)
      : layoutOf(
          answer,
          entity.value,
          { widthFactor, obliqueAngle, fileFont, columns: entity.columns },
          lean,
        );
  }

  return {
    layoutMtext: (mtext, style) =>
      ask(17, mtext, style) ?? within(() => reference.layoutMtext(mtext, style)),
    measureMtext: (mtext, style) =>
      ask(18, mtext, style) ?? within(() => reference.measureMtext(mtext, style)),
  };
}
