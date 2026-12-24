// A drawing as the rules of lint see it, for one that plain JSON does not hold: a value JSON has
// no form for, a getter, a proxy, a class instance or a list with an empty slot. The strict
// snapshot goes first, so a usual drawing never comes here.
import {
  isBigint,
  isBoolean,
  isFunction,
  isNumber,
  isObjectOrArray,
  isPlainRecord,
  isString,
} from "../src/guards.ts";
import { chargeAt, isProxy } from "./dwg-snapshot.mjs";

const { stringify } = JSON;
const lookupGetter = Object.prototype.__lookupGetter__;
const encoder = new TextEncoder();

// Numbers past any f64, in the one spelling that model_odd in model.blood knows.
const odd = {
  nan: "1.0e404404",
  undefined: "2.0e404404",
  bigint: "3.0e404404",
  symbol: "4.0e404404",
  function: "5.0e404404",
  slot: "6.0e404404",
  // An array without the methods of Array, which another realm or a changed prototype gives.
  foreign: "7.0e404404",
};

// Characters of a plane that has none, which model.blood knows too. They mark the name of a field
// that holds undefined, and the lists of the fields that no walk over an object's keys sees and of
// those it inherits, and the number an object such as a Date stands for in arithmetic. Others stand
// for each half of a surrogate pair, which UTF-8 cannot hold.
const unset = "\u{de000}";
const hidden = "\u{de001}";
const inherited = "\u{de002}";
const number = "\u{de003}";
const halves = 0xd0000;

// lint reports the first empty slot of these lists itself, and reads the items before it.
const tables = new Set([
  "layers",
  "linetypes",
  "patterns",
  "textStyles",
  "dimensionStyles",
  "leaderStyles",
  "tableStyles",
  "blocks",
  "xrefs",
  "layouts",
  "entities",
]);

const inner =
  /^(?:blocks\[\d+\]\.(?:entities|attributes)|layouts\[\d+\]\.(?:entities|viewports|links))$/;

// The rules of these two also look at the keys of the list, and of each point in a clip.
const keyed = /\.(?:pixels|clip(?:\[\d+\])?)$/;

// The most items a list needs before lint refuses it for its length alone.
const longest = 65536;

// How many times a walk meets objects it has met before.
const mostRepeated = 65536;

// The index of the first empty slot, for an array that may not have the methods of one.
function firstSlot(list) {
  for (let i = 0; i < list.length; i++) if (!(i in list)) return i;

  return -1;
}

/** Whether reading an object may run a getter of its own. Nothing reads a list past an empty slot. */
function hasGetter(value) {
  const listed = Array.isArray(value);
  const end = listed ? firstSlot(value) : -1;
  const names = Reflect.ownKeys(value);

  if (listed && end < 0 && names.length === value.length + 1) {
    // Asking for a getter takes a third of the time of reading a descriptor.
    for (let i = 0; i < value.length; i++) if (lookupGetter.call(value, i)) return true;

    return false;
  }

  return names.some((name) => lookupGetter.call(value, name) && !(end >= 0 && Number(name) > end));
}

/** Whether an array has only its indexes for keys, each a plain value. */
function plainList(list) {
  if (Reflect.ownKeys(list).length !== list.length + 1) return false;

  for (let i = 0; i < list.length; i++) {
    const item = Object.getOwnPropertyDescriptor(list, i);

    if (!item || !("value" in item)) return false;
  }

  return true;
}

// The items of these lists are records, whose problems lint reports only where it first meets them.
const items =
  /(?:^|\.)(?:entities|attributes|viewports|links|lines|cells|layers|linetypes|patterns|textStyles|dimensionStyles|leaderStyles|tableStyles|blocks|xrefs|layouts)\[\d+\]$/;

const within = /[sS]hafts\[\d+\]$/;

/** Whether many places of a plain drawing hold one record. */
export function repeats(drawing) {
  const seen = new WeakSet();

  function again(value) {
    if (!isObjectOrArray(value)) return false;

    if (!Array.isArray(value)) {
      if (seen.has(value)) return true;
      seen.add(value);
    }

    return Object.values(value).some(again);
  }

  return again(drawing);
}

/** The names of an object that `for in` leaves out, although reading them gives a value. */
function unseen(value) {
  const names = new Set();

  for (let at = value; at !== null && at !== Object.prototype; at = Object.getPrototypeOf(at)) {
    for (const name of Object.getOwnPropertyNames(at)) names.add(name);
  }

  names.delete("constructor");

  for (const name in value) names.delete(name);

  return [...names];
}

/**
 * The drawing's bytes, with the paths of the lists that have an empty slot or odd keys, whether a
 * text has half of a surrogate pair. `shared` says that many places hold a list that lint pays
 * to read again, and `twice` that they hold a record. It is undefined past `limit` characters.
 */
export function lintSource(drawing, limit) {
  let out = "";
  const names = new Map();
  const irregular = [];
  const seen = new WeakSet();
  let broken = false;
  let shared = false;
  let twice = false;
  let repeated = 0;

  // What can give another value each time it is read is not in the values themselves, nor is
  // which of them are one object.
  function guard(value, path) {
    if (isProxy?.(value)) throw odd;

    if (hasGetter(value)) throw odd;

    if (seen.has(value)) {
      // Lists within lists that each hold one twice are written out far longer than they are.
      if (++repeated > mostRepeated) throw odd;
      const key = path.slice(path.lastIndexOf(".") + 1);
      const most = within.test(path) ? 0 : (chargeAt.get(key) ?? Infinity);

      twice ||= items.test(path) || key === "title";
      shared ||= (value.length ?? 0) >= most;
    }

    seen.add(value);
  }

  function push(text) {
    out += text;

    if (out.length > limit) throw odd;
  }

  function string(value) {
    if (value.isWellFormed()) return stringify(value);
    broken = true;

    return stringify(
      value.replace(/\p{Surrogate}/gu, (half) => String.fromCodePoint(halves + half.charCodeAt(0))),
    );
  }

  // A drawing has few names of fields, each in many places.
  function field(key) {
    let text = names.get(key);

    if (text === undefined) names.set(key, (text = string(key)));

    return text;
  }

  // Whether a value needs its path: an object, or a function, which can stand for an xref.
  const nested = (value) => isObjectOrArray(value) || isFunction(value);

  function scalar(value) {
    if (isString(value)) return string(value);

    if (isNumber(value)) {
      if (Number.isFinite(value)) return Object.is(value, -0) ? "-0" : String(value);

      return Number.isNaN(value) ? odd.nan : value > 0 ? "1e999" : "-1e999";
    }

    if (value === null || isBoolean(value)) return String(value);

    if (value === undefined) return odd.undefined;

    return isFunction(value) ? odd.function : isBigint(value) ? odd.bigint : odd.symbol;
  }

  function list(value, path, depth) {
    if (!(value instanceof Array)) return push(odd.foreign);
    const outer = tables.has(path) || (path.endsWith("s") && inner.test(path));

    if (
      (path.endsWith("]") || !path.endsWith("s") || path.endsWith("pixels")) &&
      keyed.test(path)
    ) {
      if (!plainList(value)) irregular.push(path);
    }

    push("[");

    for (let i = 0; i < value.length; i++) {
      const item = value[i];

      // The checks of a list end at its first empty slot.
      if (item === undefined && !(i in value)) {
        if (outer) irregular.push(path);
        else push((i > 0 ? "," : "") + odd.slot);

        // A rule can still ask how many items it has.
        if (!outer)
          push(",null".repeat(Math.min(value.length, longest) - Math.min(i + 1, longest)));
        break;
      }

      if (i > 0) push(",");

      if (nested(item)) write(item, `${path}[${i}]`, depth);
      else push(scalar(item));
    }

    push("]");
  }

  function record(value, path, depth) {
    const plain = isPlainRecord(value);
    const missed = plain ? [] : unseen(value);

    // lint takes only a plain object for these.
    if (!plain && /^pointStyle(?:\.size)?$/.test(path)) irregular.push(path);

    const given = [];
    let more = false;

    function start(text) {
      push((more ? "," : "") + text + ":");
      more = true;
    }

    function put(key, item) {
      if (nested(item)) write(item, path ? `${path}.${key}` : key, depth);
      else push(scalar(item));
    }

    push("{");

    for (const key in value) {
      if (!plain && !Object.hasOwn(value, key)) given.push(key);
      const item = value[key];
      start(field(item === undefined ? unset + key : key));
      put(key, item);
    }

    for (const key of missed) {
      const item = value[key];

      if (item === undefined) continue;
      start(field(key));
      put(key, item);
    }

    for (const [mark, names] of [
      [hidden, missed],
      [inherited, given],
    ]) {
      if (!names.length) continue;
      start(string(mark));
      push("[" + names.map(string).join(",") + "]");
    }

    if (!plain && isNumber(value.valueOf?.())) {
      start(string(number));
      push(scalar(value.valueOf()));
    }

    push("}");
  }

  // Each value is read once. The rules read a field many times, and a getter gives them one value.
  function write(value, path, depth) {
    if (!isObjectOrArray(value)) {
      // lint names an xref by its name, and a function has one.
      if (isFunction(value) && /^xrefs\[\d+\]$/.test(path) && isString(value.name)) {
        irregular.push(`${path}=${value.name.toWellFormed()}`);
      }

      push(scalar(value));
    }
    // Nothing in a drawing nests so far, but a field that nobody knows can hold itself.
    else if (depth === 0) push("null");
    else {
      guard(value, path);

      if (Array.isArray(value)) list(value, path, depth - 1);
      else record(value, path, depth - 1);
    }
  }

  try {
    write(drawing, "", 32);
  } catch (error) {
    if (error === odd) return undefined;
    throw error;
  }

  return { bytes: encoder.encode(out), irregular, broken, shared: shared || twice, twice };
}

/** Puts each half of a surrogate pair back in what lint reports of a drawing. */
export function restoreHalves(diagnostics) {
  return diagnostics.map((found) =>
    Object.fromEntries(
      Object.entries(found).map(([key, value]) => [
        key,
        isString(value)
          ? value.replace(/[\u{dd800}-\u{ddfff}]/gu, (mark) => {
              const half = String.fromCharCode(mark.codePointAt(0) - halves);

              // A message quotes a value as JSON.
              return key === "message" ? stringify(half).slice(1, -1) : half;
            })
          : value,
      ]),
    ),
  );
}

/**
 * The request of a drawing and what goes with it, which lint-arrays.blood reads. `fields` holds
 * more of `meta`, each value as the bytes of its JSON.
 */
export function lintPacket(bytes, meta, fields = {}) {
  const parts = [encoder.encode(stringify(meta).slice(0, -1))];

  for (const [key, value] of Object.entries(fields)) {
    if (value) parts.push(encoder.encode(`,"${key}":`), value);
  }

  parts.push(encoder.encode("}"));
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const packet = new Uint8Array(5 + size + bytes.length);
  packet[0] = 255;
  new DataView(packet.buffer).setUint32(1, size, true);
  let at = 5;

  for (const part of [...parts, bytes]) {
    packet.set(part, at);
    at += part.length;
  }

  return packet;
}
