import { isPlainRecord, isString } from "../src/guards.ts";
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
  if (options === undefined) return empty;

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
      const data = drawingBytes(hatch, { omitUndefined: true });
      const result = read(2, data);

      if (!result) return hatchPatternOf(hatch);

      if (result.missing) return;

      // A user pattern keeps the identity of the reader's first base point.
      if ("spacing" in result.choice) result.choice.origin = hatch.patternLines[0].base;

      return result;
    },
  };
}
