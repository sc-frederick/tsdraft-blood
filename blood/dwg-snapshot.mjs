// A drawing's JSON for the native functions, or nothing where plain JSON might not hold all
// that the standard ones would see. It reads each value once, straight from its property, so no
// getter or toJSON of the drawing runs, and the text that is checked is the text that is
// written. The caller hands every other drawing to the standard function unchanged.
import { fileOutsideText } from "../src/dimensions.ts";
import { isBoolean, isNumber, isObjectOrArray, isRecord, isString } from "../src/guards.ts";
import { lintWithin } from "../src/lint.ts";
import { textFontOf } from "../src/text-font.ts";
import { isReadHandleList } from "./read-guard-lists.mjs";

const { getOwnPropertyDescriptor, getPrototypeOf, ownKeys } = Reflect;

// A proxy can observe even a descriptor read. Where the host can
// identify one, leave its reads to the original consumer. There is no
// standard browser equivalent, so the adapter has no required import.
export const isProxy = globalThis.process?.getBuiltinModule?.("util")?.types?.isProxy;
const { getOwnPropertyNames, getOwnPropertySymbols } = Object;
const { stringify } = JSON;
const { keys: keysOf } = Object;
const lookupGetter = Object.prototype.__lookupGetter__;
const encoder = new TextEncoder();
const { isArray } = Array;
const objects = Object.prototype;
const arrays = Array.prototype;

// Match DRAWING_BYTES in model.blood. Plain option records retain their own bound.
export const drawingLimit = 16 * 1024 * 1024;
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

// lintWithin and the extents walk charge repeated reads by object
// identity. JSON would give each use its own list and erase that work.
const shaft = Symbol("shaft");
const readItem = Symbol("read item with an optional handle");

export const chargeAt = new Map([
  // FREE in lint and SHARED in extents.
  ["points", 64],
  ["bulges", 64],
  ["widths", 64],
  ["clip", 64],
  ["heights", 64],
  ["loops", 64],
  ["lines", 64],
  ["dashes", 64],
  // Even short lists can change the work budget.
  ["entities", 1],
  ["attributes", 1],
  ["links", 1],
  ["frozenLayers", 1],
  ["fitPoints", 1],
  ["controlPoints", 1],
  ["knots", 1],
  ["weights", 1],
  // Sharing even an empty part can charge the entire table or leader.
  ["shafts", 0],
  ["farShafts", 0],
  [shaft, 0],
  ["text", 0],
  ["rows", 0],
  ["header", 0],
]);

const splineLists = new Set(["fitPoints", "controlPoints", "knots", "weights"]);
const declined = Symbol("declined");

// A drawing with a shorter JSON is written as it is checked, which is quicker than two passes.
const small = 16384;
const long = Symbol("long");

// Most requests are small, and clearing a buffer this large takes longer than writing one.
let spare = new Uint8Array(65536);

// The value of an ordinary property. A getter has none.
function held(value, key) {
  const property = getOwnPropertyDescriptor(value, key);

  if (property === undefined || !property.enumerable || !("value" in property)) throw declined;

  return property.value;
}

// The bytes of plain data's JSON, or `declined` thrown for every other kind of value. Where the host
// can tell a proxy, one walk checks each value and the host's own serializer then writes them, which
// is quicker than a write from here. Nothing the walk accepts can run code, so both read the same
// values. Elsewhere a proxy may answer the second read differently, so the walk writes what it reads.
function written(source, depth, mode, options, facts) {
  if (!isProxy || "toJSON" in arrays) return walked(source, depth, mode, options);
  const { limit = drawingLimit, liveLint = false, omitUndefined = false } = options;

  if (limit > small) {
    try {
      return walked(source, depth, mode, options, undefined, facts, true);
    } catch (error) {
      if (error !== long) throw error;
    }
  }

  // The records and lists that hold a value JSON.stringify writes another way.
  const apart = new Set();
  const least = walked(source, depth, mode, options, apart, facts);
  const nulls = liveLint && !omitUndefined;

  // A large drawing goes a field at a time. One field that V8's quick serializer can't take would
  // otherwise send all of them through the slow one.
  if (least > 65536 && isObjectOrArray(source)) apart.add(source);
  const bytes = encoder.encode(piece(source, apart, nulls));

  if (bytes.length > limit) throw declined;

  return bytes;
}

// JSON.stringify of a checked value, apart from what live lint and a negative zero need.
function piece(value, apart, nulls) {
  if (isNumber(value)) return numeral(value);

  if (!isObjectOrArray(value) || !apart.has(value)) return stringify(value) ?? "null";
  let text = "";

  if (isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (i > 0) text += ",";
      text += piece(value[i], apart, nulls);
    }

    return "[" + text + "]";
  }

  for (const key of getOwnPropertyNames(value)) {
    const item = value[key];

    if (item === undefined && !nulls) continue;

    if (text) text += ",";
    text += stringify(key) + ":" + piece(item, apart, nulls);
  }

  return "{" + text + "}";
}

// An overflowing exponent is still a number, which only live lint accepts.
function numeral(value) {
  if (!Number.isFinite(value)) return "1e999";

  return value === 0 && 1 / value < 0 ? "-0" : String(value);
}

// Checks plain data and writes the bytes of its JSON. Given a set of what is `apart`, it writes
// nothing, fills the set and returns a length that the JSON has at least. A string built in pieces
// this small would keep each one alive to the end. A `short` walk throws `long` past `small` bytes.
function walked(
  source,
  depth,
  mode,
  {
    omitUndefined = false,
    dictionaries = false,
    limit: most = drawingLimit,
    stats,
    initial = 65536,
    checkSharedSplines = false,
    liveLint = false,
    picture,
  },
  apart,
  facts,
  short = false,
) {
  const limit = short ? small : most;
  const over = short ? long : declined;
  let inserts = 0;
  let dictionary = false;
  let omitted = 0;
  let exceptional = 0;
  let broken = 0;
  let seen;
  let sharedSpline = false;
  // A top-level list spends one level on the root record and one on
  // the list itself. For example, layouts holds records, only.layouts names.
  const topListDepth = depth - 2;

  function remember(value) {
    if (seen.has(value)) throw declined;
    seen.add(value);
  }

  // A nested call, from a proxy that this host can't tell, finds no spare one.
  const reuse = !apart && initial <= 65536 ? spare : undefined;

  if (reuse) spare = undefined;
  let out = reuse ?? new Uint8Array(apart ? 0 : Math.min(limit, initial));
  let room = apart ? limit : Math.min(limit, out.length);
  let at = 0;

  function reserve(size) {
    if (at + size <= room) return;

    // Shared values are written each time they are met, so this also bounds the walk.
    if (at + size > limit) throw over;
    const grown = new Uint8Array(Math.min(limit, Math.max(at + size, 2 * out.length)));
    grown.set(out);
    out = grown;
    room = out.length;
  }

  function byte(value) {
    if (at === room) reserve(1);

    if (apart) {
      at++;

      return;
    }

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

    if (apart) {
      at += value.length;

      return;
    }

    let cursor = at;

    for (let i = 0; i < value.length; i++) out[cursor++] = value.charCodeAt(i);

    at = cursor;
  }

  function string(value, key) {
    if (value.length > limit) throw over;

    if (!value.isWellFormed()) {
      if (mode !== "editPaths" || key !== "path") throw declined;
      broken++;
    }

    reserve(value.length + 2);

    if (apart) {
      at += value.length + 2;

      return;
    }

    let cursor = at;

    out[cursor++] = 0x22;

    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);

      if (code < 0x20 || code > 0x7e || code === 0x22 || code === 0x5c) {
        bytes(encoder.encode(stringify(value)));

        return;
      }

      out[cursor++] = code;
    }

    out[cursor++] = 0x22;
    at = cursor;
  }

  function name(key) {
    string(key);
    byte(0x3a);
  }

  function list(value, depth, key) {
    if (getPrototypeOf(value) !== arrays) throw declined;
    const { length } = value;

    let member =
      mode === "checkRead" && isReadHandleList(key, depth === topListDepth) ? readItem : undefined;

    if (seen && key !== undefined && length >= (chargeAt.get(key) ?? Infinity)) {
      // Short spline lists count in the extents walk even though the
      // entity checks and the SVG planner only charge lists of 64 or more.
      if (checkSharedSplines && isProxy && length < 64 && splineLists.has(key) && seen.has(value)) {
        sharedSpline = true;
      } else remember(value);

      // Rows share the header's shape. The cells and individual shafts
      // can also be shared without their containing list being shared.
      if (key === "rows") member = "header";
      else if (key === "header") member = "title";
      else if (key === "shafts" || key === "farShafts") member = shaft;
    }

    // Only live lint can represent a missing coordinate. Reject inherited
    // values and any extra keys, including one that balances a missing slot.
    if (length > limit) throw over;
    const size = ownKeys(value).length;
    // Reading a descriptor takes three times as long as asking for a getter.
    const direct = apart !== undefined && keysOf(value).length === length;
    let special = false;
    byte(0x5b);

    if (size !== length + 1) {
      if (!liveLint || size > length || length > 64 || getPrototypeOf(arrays) !== objects)
        throw declined;
      let holes = 0;

      for (let i = 0; i < length; i++) {
        if (i > 0) byte(0x2c);

        if (Object.hasOwn(value, i)) special = write(held(value, i), depth, member) || special;
        else {
          if (Object.hasOwn(arrays, i)) throw declined;
          holes++;
          exceptional++;
          plain("null");
        }
      }

      if (size + holes !== length + 1) throw declined;
    } else {
      for (let i = 0; i < length; i++) {
        if (i > 0) byte(0x2c);
        const item = direct && lookupGetter.call(value, i) === undefined ? value[i] : undefined;

        // Most of a drawing is coordinates.
        if (isNumber(item) && item !== 0 && Number.isFinite(item)) {
          byte(0x30);
          continue;
        }

        special = write(item === undefined ? held(value, i) : item, depth, member) || special;
      }
    }

    byte(0x5d);

    if (special) apart?.add(value);

    return special;
  }

  function record(value, depth, field) {
    const proto = getPrototypeOf(value);

    if (proto !== objects && !(dictionaries && proto === null)) throw declined;

    if (proto === null) dictionary = true;
    byte(0x7b);
    let more = false;
    let special = false;

    // With proxy detection we know that this is an ordinary record. Its
    // string names (including hidden ones) can use the VM's cached key
    // list. Still reject every own symbol. Without proxy detection, keep
    // one ownKeys trap and the original order of descriptor reads.
    if (isProxy && getOwnPropertySymbols(value).length) throw declined;
    const keys = isProxy ? getOwnPropertyNames(value) : ownKeys(value);

    if (mode === "drawing" && value === source && keys.includes("entities")) seen = new WeakSet();

    if (seen && (field === "title" || field === "attributes")) remember(value);

    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];

      if (!isString(key)) throw declined;
      const item = held(value, key);

      if (key === "kind" && item === "insert") inserts++;

      if (item === undefined && (omitUndefined || (field === readItem && key === "handle"))) {
        // They add no text, so they count on their own towards the bound of the walk.
        if (++omitted > limit) throw over;
        continue;
      }

      if (more) byte(0x2c);
      more = true;
      name(key);
      special = write(item, depth, key) || special;
    }

    byte(0x7d);

    if (special) apart?.add(value);

    return special;
  }

  // Whether JSON.stringify would write the value another way.
  function write(value, depth, key) {
    if (isNumber(value)) {
      if (Number.isFinite(value)) {
        // A digit stands for the number when nothing is written.
        plain(apart ? "0" : numeral(value));

        return value === 0 && 1 / value < 0;
      }

      // Only live lint can use an exponent that overflows, and only
      // after accounting for every occurrence.
      if (!liveLint) throw declined;
      exceptional++;
      plain(numeral(value));

      return true;
    }

    if (isString(value)) string(value, key);
    else if (isBoolean(value)) plain(String(value));
    // In the read guard a present undefined record fails the same
    // rule as null. Only live lint can accept other undefined slots.
    else if (value === null || (value === undefined && key === readItem)) plain("null");
    else if (value === undefined && liveLint) {
      exceptional++;
      plain("null");

      return true;
    } else if (!isObjectOrArray(value) || depth === 0 || isProxy?.(value)) throw declined;
    else if (isArray(value)) return list(value, depth - 1, key);
    else return record(value, depth - 1, key);

    return false;
  }

  try {
    write(source, depth);

    // Only model SVG and DWG request this preflight. On the rare shared
    // path, check the live lists before dropping their identity. The base
    // lint allowance is at most the writer's or the picture's walk limit.
    if (sharedSpline && lintWithin(source, {}, 500_000).some((d) => d.rule === "check-capped")) {
      throw declined;
    }

    if (picture) picture.inserts = inserts;

    if (facts) {
      facts.inserts = inserts;
      facts.plain = !omitted && !exceptional && !dictionary && !sharedSpline;
    }

    if (stats) stats.omitted = omitted;

    if (liveLint) stats.exceptional = exceptional;

    if (mode === "editPaths") stats.broken = broken;

    if (apart) return at;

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

function snapshot(source, depth, hidden, options, mode, facts) {
  try {
    if (!ownKeys(objects).every((key) => standard.has(key))) return undefined;
    const json = written(source, depth, mode, options, facts);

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
  const { limit = drawingLimit, stats, picture } = options;
  const known = run?.get(drawing);

  if (known && known.bytes.length <= limit) {
    if (picture) picture.inserts = known.inserts;

    if (stats) stats.omitted = 0;

    if (options.liveLint) stats.exceptional = 0;

    return known.bytes;
  }

  const facts = {};
  const bytes = snapshot(drawing, deepest, attached, options, "drawing", facts);

  if (bytes?.length >= largeDrawing && isObjectOrArray(drawing)) origins.set(bytes, drawing);

  // Every caller's options give a plain drawing the same bytes.
  if (run && bytes && facts.plain) run.set(drawing, { bytes, inserts: facts.inserts });

  return bytes;
}

// The drawing that a long snapshot is of, for what is kept as long as the drawing is.
export const origins = new WeakMap();
const largeDrawing = 65536;

// The snapshots of the run in progress, by drawing.
let run;

/**
 * Runs a job that uses one drawing many times and takes one snapshot of it. A drawing can change
 * in too many ways to notice cheaply, so nothing is shared unless nothing can change it: `job`
 * has to be synchronous and must not change the drawing, and the drawing and all of `given`, which
 * is everything else of the user's that the job reads, have to be plain data, which runs no code.
 */
export function inOneRun(_library, drawing, given, job) {
  if (run || !isProxy) return job();
  const options = { omitUndefined: true, dictionaries: true, limit: 64 * 1024 * 1024 };

  const plain = given.every(
    (value) =>
      value === undefined || snapshot(value, deepestXrefs, () => false, options) !== undefined,
  );

  if (!plain) return job();
  run = new Map();

  try {
    if (!drawingBytes(drawing, { omitUndefined: true })) run = undefined;

    return job();
  } finally {
    run = undefined;
  }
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
export function plainBytes(value, limit = 4 * 1024 * 1024) {
  return snapshot(value, deepestXrefs, () => false, { limit });
}

// An isolated surrogate can be inspected in a live xref path, never
// written to a file. JSON.stringify on the string itself escapes the
// exact code unit. Tag this input outside the JSON only after accounting
// for every such string, so no other field can pass the relaxed parser.
export function editPathBytes(edit) {
  if (!isProxy) return;
  const stats = {};
  const options = { limit: drawingLimit - 1, stats };
  const bytes = snapshot(edit, deepestXrefs, () => false, options, "editPaths");

  if (!bytes || !stats.broken || !isRecord(edit) || !Array.isArray(edit.statements)) return;
  let broken = 0;

  for (let i = 0; i < edit.statements.length; i++) {
    const step = edit.statements[i];

    if (!isRecord(step) || step.kind !== "xref" || !isRecord(step.changes)) continue;
    const path = step.changes.path;

    if (isString(path) && !path.isWellFormed()) broken++;
  }

  if (broken !== stats.broken) return;
  const tagged = new Uint8Array(1 + bytes.length);
  tagged.set(bytes, 1);

  return tagged;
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

// The guard checks only the data fields. It must also accept malformed
// style lists as input, without trying to look up attached metrics.
export function readGuardBytes(read) {
  return snapshot(
    read,
    deepestXrefs,
    () => false,
    {
      limit: 64 * 1024 * 1024,
      dictionaries: true,
    },
    "checkRead",
  );
}
