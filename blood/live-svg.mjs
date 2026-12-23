// Keep coercion at the live JS boundary. A view uses Number on each
// corner. Calling valueOf on an object could run the caller's code.
import { isBoolean, isNumber, isPlainRecord, isString } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";

const unread = Symbol();

function item(list, index) {
  const field = Object.getOwnPropertyDescriptor(list, index);

  if (!field || !field.enumerable || !("value" in field)) throw unread;

  return field.value;
}

export function liveView(view, limit) {
  if (isProxy?.(view)) throw unread;

  if (!Array.isArray(view) || view.length !== 4) return view;

  if (Object.getPrototypeOf(view) !== Array.prototype || Reflect.ownKeys(view).length !== 5)
    throw unread;
  const out = [];

  for (let i = 0; i < 4; i++) {
    const value = item(view, i);

    if (isString(value)) {
      if ((limit -= value.length) < 0) throw unread;
    } else if (!isNumber(value) && !isBoolean(value) && value !== null && value !== undefined)
      throw unread;
    out.push(Number(value));
  }

  // Even after a nonfinite coordinate, check the remaining slots for getters.
  return out.every(Number.isFinite) ? out : [];
}

// Only retry a declined drawing snapshot, and only for ordinary data
// properties. An invalid coordinate or dimension can be sent as null:
// neither a nonfinite number nor a missing coordinate can be drawn.
// Blood checks which entities have geometry and which fields they use.
export function mediaSnapshot(drawing) {
  if (!isProxy) return;
  const seen = new Set();
  let left = 65536;
  let changed = false;

  function list(values, convert, media = false) {
    if (
      isProxy(values) ||
      !Array.isArray(values) ||
      Object.getPrototypeOf(values) !== Array.prototype
    )
      throw unread;

    if ((left -= values.length) < 0 || seen.has(values)) throw unread;
    seen.add(values);
    const out = [];
    let keys = 1;

    for (let i = 0; i < values.length; i++) {
      // An empty coordinate or clip slot is neither a finite number
      // nor a point. Entity lists themselves still have to be dense.
      if (media && !(i in values)) {
        changed = true;
        out.push(null);
      } else {
        keys++;
        out.push(convert(item(values, i)));
      }
    }

    if (Reflect.ownKeys(values).length !== keys) throw unread;

    return out;
  }

  function field(value, depth = 2) {
    if (isProxy(value)) throw unread;

    if (depth && Array.isArray(value)) return list(value, (v) => field(v, depth - 1), true);

    if (value !== undefined && (!isNumber(value) || Number.isFinite(value))) return value;
    changed = true;

    return null;
  }

  function record(value) {
    if (
      seen.has(value) ||
      isProxy(value) ||
      !isPlainRecord(value) ||
      Object.getPrototypeOf(value) !== Object.prototype ||
      (left -= Object.keys(value).length) < 0
    )
      throw unread;
    seen.add(value);
  }

  function entity(e) {
    record(e);

    if (e.kind !== "image" && e.kind !== "underlay") return e;
    const copy = { ...e };

    for (const key of [
      "width",
      "height",
      "scale",
      "rotation",
      "path",
      "page",
      "pixels",
      "pageSize",
      "at",
      "clip",
      "transparent",
      "invertClip",
    ]) {
      const value = copy[key];

      if (value === undefined) continue;

      if (key === "invertClip" && isNumber(value) && !Number.isFinite(value)) {
        changed = true;
        copy[key] = Boolean(value);
      } else copy[key] = field(value);
    }

    return copy;
  }

  function space(value) {
    record(value);

    return { ...value, entities: list(value.entities, entity) };
  }

  const copy = space(drawing);

  if (copy.layouts !== undefined) copy.layouts = list(copy.layouts, space);

  if (changed) return copy;
}
