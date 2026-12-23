// The command owns discovery, caching and filesystem access. Only project
// strings used by the particular decision, keeping the Map's original face
// objects on the host for pictureFaces and its original bold for projectFace.
import { isBoolean, isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const symbol = "tsdraft_cli_fonts";
const mb = 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const declined = Symbol("font fallback");

function property(object, key) {
  if (!isObjectOrArray(object) || isProxy?.(object)) throw declined;
  const desc = Object.getOwnPropertyDescriptor(object, key);

  if (desc && "value" in desc) return desc.value;

  if (desc || key in object) throw declined;
}

function metadata(call, op, bytes, reference) {
  if (
    !ArrayBuffer.isView(bytes) ||
    (Object.getPrototypeOf(bytes) !== Uint8Array.prototype &&
      Object.getPrototypeOf(bytes) !== globalThis.Buffer?.prototype) ||
    ["buffer", "byteOffset", "byteLength", "length", "subarray", "constructor"].some((key) =>
      Object.hasOwn(bytes, key),
    ) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.buffer.detached ||
    bytes.buffer.resizable ||
    bytes.length > 64 * mb
  )
    return reference(bytes);

  const input = new Uint8Array(bytes.length + 1);
  input[0] = op;
  input.set(bytes, 1);
  const reply = call(symbol, input, op === 1 ? Math.min(65535, bytes.length + 1) : 9, true);

  if (!reply) return reference(bytes);

  if (!reply[0]) return;
  const view = new DataView(reply.buffer, reply.byteOffset, reply.byteLength);

  if (op === 2) return view.getFloat64(1, true);

  // TextDecoder would replace isolated surrogates or discard a BOM.
  let family = "";

  for (let i = 1; i < reply.length; i += 2) family += String.fromCharCode(view.getUint16(i));

  return family;
}

function run(call, op, request, svg = "") {
  if (!isString(svg) || svg.length > 32 * mb || !svg.isWellFormed()) throw declined;
  const settings = plainBytes(request, 4 * mb);

  if (!settings) throw declined;
  const picture = encoder.encode(svg);

  if (picture.length > 32 * mb) throw declined;
  const input = new Uint8Array(5 + settings.length + picture.length);
  input[0] = op;
  new DataView(input.buffer).setUint32(1, settings.length, true);
  input.set(settings, 5);
  input.set(picture, 5 + settings.length);
  const output = requestBytes(call, symbol, input, Math.min(65536, settings.length + 128), 16 * mb);

  if (!output) throw declined;

  return JSON.parse(decoder.decode(output));
}

function select(call, op, known, svg, fonts) {
  // Do not invoke custom iterators, accessors, or map methods before a
  // possible fallback. Fall back with the caller's original arguments.
  if (
    !known ||
    isProxy?.(known) ||
    Object.getPrototypeOf(known) !== Map.prototype ||
    [Symbol.iterator, "values", "get", "size"].some((key) => Object.hasOwn(known, key))
  )
    throw declined;
  let size;

  try {
    size = known.size;
  } catch {
    throw declined;
  }

  if (size > 4096) throw declined;
  const originals = [];
  const faces = [];

  for (const [font, item] of known) {
    if (op === 5) {
      const row = { font, file: property(item, "file") };
      const bold = property(item, "bold");

      if (bold) row.bold = property(bold, "file");

      if (!isString(font) || !isString(row.file) || (bold && !isString(row.bold))) throw declined;
      faces.push(row);
    } else {
      const family = property(item, "family");

      if (!isString(family)) throw declined;

      if (op === 4) {
        if (!isString(font) || !isString(property(item, "face"))) throw declined;
        faces.push({ font, family });
      } else faces.push({ family });
      originals.push(item);
    }
  }

  if (op === 3) return run(call, op, { faces }, svg).entries.map((i) => originals[i]);

  if (op === 5) return Object.fromEntries(run(call, op, { faces }).entries);

  if (
    isProxy?.(fonts) ||
    !Array.isArray(fonts) ||
    Object.getPrototypeOf(fonts) !== Array.prototype ||
    fonts.length > 100000 ||
    ["map", "constructor"].some((key) => Object.hasOwn(fonts, key))
  )
    throw declined;
  const names = [];

  for (let i = 0; i < fonts.length; i++) {
    const name = property(fonts, i);

    if (!isString(name)) throw declined;
    names.push(name);
  }

  const result = run(call, op, { faces, fonts: names }, svg);

  return result.entries.map((index, i) => ({
    font: names[i],
    face: index === null ? result.fallback : originals[index].face,
  }));
}

function adapt(fn) {
  return (...args) => {
    const reference = args.pop();

    try {
      return fn(...args);
    } catch (error) {
      if (error !== declined) throw error;

      return reference(...args);
    }
  };
}

export function cliFontsAPI(call) {
  return {
    familyName: (bytes, reference) => metadata(call, 1, bytes, reference),
    capHeight: (bytes, reference) => metadata(call, 2, bytes, reference),
    pictureFaces: adapt((svg, known) => {
      if (!isString(svg)) throw declined;

      return select(call, 3, known, svg);
    }),
    pngFonts: adapt((fonts, svg, known) => {
      if (!isString(svg)) throw declined;

      return select(call, 4, known, svg, fonts);
    }),
    pdfFiles: adapt((known) => select(call, 5, known)),
    projectFace: adapt((font, file, measured, bold) => {
      if (!isString(font) || !Number.isFinite(measured) || measured <= 0) throw declined;
      const { family, capHeight } = run(call, 6, { font, measured });

      return { face: font, family, file, capHeight, ...(bold && { bold }) };
    }),
    systemCap: adapt((font, face, measured, bold) => {
      if (
        !isString(font) ||
        !isString(face) ||
        !isBoolean(bold) ||
        (measured !== undefined && (!Number.isFinite(measured) || measured <= 0))
      )
        throw declined;
      const settings = { font, face, bold };

      if (measured !== undefined) settings.measured = measured;

      return run(call, 7, settings).capHeight ?? undefined;
    }),
  };
}
