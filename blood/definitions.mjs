import { isNumber, isObjectOrArray, isPlainRecord, isString } from "../src/guards.ts";
import { LINETYPE_FILE_LENGTH, parseLinetypes } from "../src/linetypes.ts";
import { hatchPatternOf, parsePatterns } from "../src/patterns.ts";
import { base64, base64Length } from "../src/raster.ts";
import { drawingBytes, isProxy } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const empty = new Uint8Array();
const limit = 64 * 1024 * 1024;

// Encode only data properties of a caller's file map. A second key for
// the same array spends no more SHX work. Separate copies spend separately.
function shxLibrary(options) {
  if (!isObjectOrArray(options)) return empty;

  try {
    if (isProxy?.(options) || !isPlainRecord(options)) return;

    if (!Object.hasOwn(options, "shx") && "shx" in options) return;
    const files = options.shx;

    if (files === undefined) return empty;

    if (isProxy?.(files) || !isPlainRecord(files)) return;
    const names = Object.keys(files);

    if (names.length > 16384) return;
    const slots = new Map();
    const data = Object.create(null);
    let left = limit;

    for (const [i, name] of names.entries()) {
      const file = files[name];

      if ((left -= name.length + 3) < 0 || !name.isWellFormed()) return;

      if (slots.has(file)) {
        data[name] = slots.get(file);
        continue;
      }

      if (!ArrayBuffer.isView(file) || !(file instanceof Uint8Array)) return;

      const proto = Object.getPrototypeOf(file);

      if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return;

      if (
        ["length", "byteLength", "buffer", "byteOffset", "subarray"].some((key) =>
          Object.hasOwn(file, key),
        )
      )
        return;

      if ((left -= base64Length(file.byteLength)) < 0) return;
      slots.set(file, i);
      data[name] = base64(new Uint8Array(file.buffer, file.byteOffset, file.byteLength));
    }

    const json = JSON.stringify(data);

    if (json.length <= limit) return encoder.encode(json);
  } catch {
    // An accessor, detached buffer or foreign object stays on the live path.
  }
}

function sourceBytes(text) {
  if (isString(text) && text.length <= 4 * 1024 * 1024 && text.isWellFormed())
    return encoder.encode(text);
}

// Only scale, turn and a user pattern's first base pair are tested for
// finiteness before the placement arithmetic. Null carries the same failed
// number check across JSON. Leave every other nonfinite input to JS.
function hatchBytes(hatch) {
  const options = { omitUndefined: true };
  const data = drawingBytes(hatch, options);

  if (data || !isProxy || isProxy(hatch) || !isPlainRecord(hatch)) return data;

  function nonfinite(value) {
    return isNumber(value) && !Number.isFinite(value);
  }

  function element(list, index) {
    if (isProxy(list) || !Array.isArray(list) || Object.getPrototypeOf(list) !== Array.prototype)
      return;

    return Object.getOwnPropertyDescriptor(list, index)?.value;
  }

  if (Object.hasOwn(hatch, "patternScale") && nonfinite(hatch.patternScale))
    return drawingBytes({ ...hatch, patternScale: null }, options);

  if (!Object.hasOwn(hatch, "patternType") || hatch.patternType !== 0) {
    if (Object.hasOwn(hatch, "patternAngle") && nonfinite(hatch.patternAngle))
      return drawingBytes({ ...hatch, patternAngle: null }, options);

    return;
  }

  // An own pattern reads only its first line. Never call a custom
  // iterator or override of Array.every to find a bad coordinate.
  if (!Object.hasOwn(hatch, "patternLines")) return;
  const first = element(hatch.patternLines, 0);

  if (isProxy(first) || !isPlainRecord(first)) return;
  const line = { ...first };

  if (Object.hasOwn(first, "angle") && nonfinite(first.angle)) line.angle = null;
  else {
    if (!Object.hasOwn(first, "base")) return;
    const x = element(first.base, 0);
    const y = element(first.base, 1);

    if (!isNumber(x) || !isNumber(y) || (!nonfinite(x) && !nonfinite(y))) return;

    if (first.base.length !== 2 || Reflect.ownKeys(first.base).length !== 3) return;
    line.base = [nonfinite(x) ? null : x, nonfinite(y) ? null : y];
  }

  return drawingBytes({ ...hatch, patternLines: [line] }, options);
}

export function definitionsAPI(call) {
  function read(mode, source, library = empty) {
    if (!source || source.length > 4 * 1024 * 1024 || library.length > limit) return;
    const input = new Uint8Array(8 + source.length + library.length);
    const view = new DataView(input.buffer);

    view.setUint32(0, mode, true);
    view.setUint32(4, source.length, true);
    input.set(source, 8);
    input.set(library, 8 + source.length);
    const data = requestBytes(call, "tsdraft_definitions", input, 4096 + source.length * 2, limit);

    if (!data) return;
    const result = JSON.parse(decoder.decode(data));

    if (Object.hasOwn(result, "error")) throw new RangeError(result.error);

    return result;
  }

  return {
    parseLinetypes(text, options) {
      const source = sourceBytes(text);

      if (source) {
        // The length check precedes any access to the shape library.
        const files = text.length > LINETYPE_FILE_LENGTH ? empty : shxLibrary(options);

        if (files) {
          const result = read(0, source, files);

          if (result) return result;
        }
      }

      return parseLinetypes(text, options);
    },
    parsePatterns(text) {
      return read(1, sourceBytes(text)) ?? parsePatterns(text);
    },
    hatchPatternOf(hatch) {
      const data = hatchBytes(hatch);
      const result = read(2, data);

      if (!result) return hatchPatternOf(hatch);

      if (result.missing) return;

      // A user pattern keeps the identity of the reader's first base point.
      if ("spacing" in result.choice) result.choice.origin = hatch.patternLines[0].base;

      return result;
    },
  };
}
