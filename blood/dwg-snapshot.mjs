// A drawing's JSON for the native functions, or nothing where plain JSON might not hold all
// that the standard ones would see. It reads each value once, straight from its property, so no
// getter or toJSON of the drawing runs, and the text that is checked is the text that is
// written. The caller hands every other drawing to the standard function unchanged.
import { fileOutsideText } from "../src/dimensions.ts";
import { isBoolean, isNumber, isObjectOrArray, isString } from "../src/guards.ts";
import { textFontOf } from "../src/text-font.ts";

const { getOwnPropertyDescriptor, getPrototypeOf, ownKeys } = Reflect;

// A proxy can observe even a descriptor read. Where the host can
// identify one, leave its reads to the original consumer. There is no
// standard browser equivalent, so the adapter has no required import.
export const isProxy = globalThis.process?.getBuiltinModule?.("util")?.types?.isProxy;
const { stringify } = JSON;
const encoder = new TextEncoder();
const { isArray } = Array;
const objects = Object.prototype;
const arrays = Array.prototype;

// The native checks take no longer JSON.
const most = 4 * 1024 * 1024;
const deepest = 32;

// Each level of xrefs is a map and a record above its drawing.
const deepestXrefs = 2 * 32 + deepest;

// A field that a library adds to every object is one the standard writer would read.
const standard = new Set([
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "__proto__",
  "constructor",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "toString",
  "valueOf",
]);

const declined = Symbol("declined");

// Most requests are small, and clearing a buffer this large takes longer than writing one.
let spare = new Uint8Array(65536);

// The value of an ordinary property. A getter has none.
function held(value, key) {
  const property = getOwnPropertyDescriptor(value, key);

  if (property === undefined || !property.enumerable || !("value" in property)) throw declined;

  return property.value;
}

// Writes plain data as the bytes of its JSON. Every other kind of value throws `declined`. A
// string built in pieces this small would keep each one alive to the end.
function written(
  source,
  depth,
  { omitUndefined = false, dictionaries = false, limit = most, stats, initial = 65536 },
) {
  let omitted = 0;
  // A nested call, from a proxy that this host can't tell, finds no spare one.
  const reuse = initial <= 65536 ? spare : undefined;

  if (reuse) spare = undefined;
  let out = reuse ?? new Uint8Array(Math.min(limit, initial));
  let room = Math.min(limit, out.length);
  let at = 0;

  function reserve(size) {
    if (at + size <= room) return;

    // Shared values are written each time they are met, so this also bounds the walk.
    if (at + size > limit) throw declined;
    const grown = new Uint8Array(Math.min(limit, Math.max(at + size, 2 * out.length)));
    grown.set(out);
    out = grown;
    room = out.length;
  }

  function byte(value) {
    if (at === room) reserve(1);
    out[at++] = value;
  }

  function bytes(value) {
    reserve(value.length);
    out.set(value, at);
    at += value.length;
  }

  // The text of a number or a word.
  function plain(value) {
    reserve(value.length);

    for (let i = 0; i < value.length; i++) out[at++] = value.charCodeAt(i);
  }

  function string(value) {
    if (value.length > limit || !value.isWellFormed()) throw declined;
    reserve(value.length + 2);
    const start = at;
    out[at++] = 0x22;

    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);

      if (code < 0x20 || code > 0x7e || code === 0x22 || code === 0x5c) {
        at = start;
        bytes(encoder.encode(stringify(value)));

        return;
      }

      out[at++] = code;
    }

    out[at++] = 0x22;
  }

  function name(key) {
    string(key);
    byte(0x3a);
  }

  function list(value, depth) {
    if (getPrototypeOf(value) !== arrays) throw declined;
    const { length } = value;

    // No holes, and no properties besides the items and the length.
    if (length > limit || ownKeys(value).length !== length + 1) throw declined;
    byte(0x5b);

    for (let i = 0; i < length; i++) {
      if (i > 0) byte(0x2c);
      write(held(value, i), depth);
    }

    byte(0x5d);
  }

  function record(value, depth) {
    const proto = getPrototypeOf(value);

    if (proto !== objects && !(dictionaries && proto === null)) throw declined;
    byte(0x7b);
    let more = false;

    for (const key of ownKeys(value)) {
      if (!isString(key)) throw declined;
      const item = held(value, key);

      if (item === undefined && omitUndefined) {
        // They add no text, so they count on their own towards the bound of the walk.
        if (++omitted > limit) throw declined;
        continue;
      }

      if (more) byte(0x2c);
      more = true;
      name(key);
      write(item, depth);
    }

    byte(0x7d);
  }

  function write(value, depth) {
    if (isNumber(value)) {
      // JSON has no NaN or Infinity, and String(-0) has no sign.
      if (!Number.isFinite(value)) throw declined;
      plain(value === 0 && 1 / value < 0 ? "-0" : String(value));
    } else if (isString(value)) string(value);
    else if (isBoolean(value)) plain(String(value));
    else if (value === null) plain("null");
    else if (!isObjectOrArray(value) || depth === 0 || isProxy?.(value)) throw declined;
    else if (isArray(value)) list(value, depth - 1);
    else record(value, depth - 1);
  }

  try {
    write(source, depth);

    if (stats) stats.omitted = omitted;

    return out === reuse ? out.slice(0, at) : out.subarray(0, at);
  } finally {
    if (reuse) spare = reuse;
  }
}

// A reader can attach a font's measurements or a rule to a style, which JSON doesn't show. The
// drawing is plain data by now.
function attached(drawing) {
  return (
    drawing?.textStyles?.some((style) => textFontOf(style)) ||
    drawing?.dimensionStyles?.some((style) => fileOutsideText.has(style))
  );
}

function attachedXrefs(xrefs) {
  return Object.values(xrefs).some(
    (given) =>
      attached(given) || attached(given?.drawing) || (given?.xrefs && attachedXrefs(given.xrefs)),
  );
}

function snapshot(source, depth, hidden, options) {
  try {
    if (!ownKeys(objects).every((key) => standard.has(key))) return undefined;
    const json = written(source, depth, options);

    return hidden(source) ? undefined : json;
  } catch {
    // The standard function reports what is wrong with a value that can't be read.
    return undefined;
  }
}

/**
 * The UTF-8 JSON of a plain drawing, or undefined to leave it to the standard function.
 *
 * `omitUndefined` leaves out a field that is undefined, as `toJSON` does. The checks take that
 * for a missing field too, except that they report an unknown field even when it is undefined.
 * So a caller that checks the drawing keeps the default, which leaves such a drawing alone.
 * `limit` is the most bytes of JSON.
 */
export function drawingBytes(drawing, options = {}) {
  return snapshot(drawing, deepest, attached, options);
}

/**
 * The same for the drawings given for xrefs, by name: each a drawing, or a record of a
 * `drawing` and its own `xrefs`. One with `images` or `underlays` holds bytes, which aren't
 * JSON, so it is left to the standard function.
 */
export function xrefBytes(xrefs, options = {}) {
  return snapshot(xrefs, deepestXrefs, attachedXrefs, options);
}

// Like a sheet, inspection can use attached drawings with reader-only
// metrics. The option record itself is also checked for accessors.
export function inspectionBytes(options) {
  return snapshot(
    options,
    deepestXrefs + 1,
    (record) => record?.xrefs && attachedXrefs(record.xrefs),
    { limit: 64 * 1024 * 1024 },
  );
}

// A separate snapshot for non-drawing records such as resolved standards.
// Their style sections are name dictionaries, not lists of drawing styles.
export function plainBytes(value, limit = most) {
  return snapshot(value, deepestXrefs, () => false, { limit });
}

// Readers return null-prototype count maps. Unlike authored diagrams, these
// carry optional handles as own undefined properties as well as omitted ones.
export function readBytes(read, omitUndefined = false, stats, initial) {
  return snapshot(read, deepestXrefs, attached, {
    limit: 64 * 1024 * 1024,
    dictionaries: true,
    initial,
    stats,
    omitUndefined,
  });
}
