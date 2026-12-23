// Keep coercion at the live JS boundary. A view uses Number on each
// corner. Calling valueOf on an object could run the caller's code.
import { isBoolean, isNumber, isPlainRecord, isString } from "../src/guards.ts";
import { paperInfo } from "../src/papers.ts";
import { READ_PAPER, READ_PLOT_SCALE } from "../src/picture-marks.ts";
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

  // filled() stops at the first missing index. For a leading hole a
  // standard array's slice(0, 0) cannot observe any later elements.
  // Do not enumerate the remaining indices or call a custom slice.
  function prefix(values) {
    if (isProxy(values)) throw unread;

    if (
      Array.isArray(values) &&
      values.length &&
      Object.getPrototypeOf(values) === Array.prototype &&
      !(0 in values) &&
      !Object.hasOwn(values, "slice") &&
      !Object.hasOwn(values, "constructor")
    ) {
      changed = true;

      return [];
    }

    return values;
  }

  function list(values, convert, media = false, geometry = false) {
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

    if (Reflect.ownKeys(values).length !== keys) {
      // Drawable points, pixel sizes and clips require plain indexed
      // slots only. Never inspect an extra property or invoke an iterator.
      if (!geometry) throw unread;
      changed = true;

      return null;
    }

    return out;
  }

  function field(value, geometry, depth = 2) {
    if (isProxy(value)) throw unread;

    if (depth && Array.isArray(value))
      return list(value, (v) => field(v, geometry, depth - 1), true, geometry);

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
      } else copy[key] = field(value, ["pixels", "pageSize", "at", "clip"].includes(key));
    }

    return copy;
  }

  // The reader attaches paper metadata even for the exact catalog
  // object that an authored layout uses. Only that identity and the
  // default scale travel losslessly without extra fields.
  function layout(value) {
    if (isProxy(value)) throw unread;

    if (!Object.hasOwn(value, READ_PAPER)) return space(value);

    if (Object.getPrototypeOf(value) !== Object.prototype || seen.has(value)) throw unread;
    seen.add(value);

    const keys = Reflect.ownKeys(value);

    if (keys.length > left) throw unread;

    for (const key of keys) {
      if (key !== READ_PAPER && key !== READ_PLOT_SCALE && !isString(key)) throw unread;
      item(value, key);
    }

    if (
      !Object.hasOwn(value, "paper") ||
      !isString(value.paper) ||
      !value[READ_PAPER] ||
      value[READ_PAPER] !== paperInfo(value.paper)
    )
      throw unread;

    if (Object.hasOwn(value, READ_PLOT_SCALE) && value[READ_PLOT_SCALE] !== 1) throw unread;
    const copy = { ...value };
    delete copy[READ_PAPER];
    delete copy[READ_PLOT_SCALE];
    changed = true;

    return space(copy);
  }

  function space(value) {
    record(value);

    const copy = { ...value, entities: list(prefix(value.entities), entity) };

    if (copy.viewports !== undefined) copy.viewports = prefix(copy.viewports);

    return copy;
  }

  const copy = space(drawing);

  if (copy.layouts !== undefined) copy.layouts = list(prefix(copy.layouts), layout);

  for (const key of ["layers", "textStyles", "linetypes", "dimensionStyles", "patterns", "xrefs"]) {
    if (copy[key] !== undefined) copy[key] = prefix(copy[key]);
  }

  if (copy.blocks !== undefined) {
    copy.blocks = list(prefix(copy.blocks), (block) => {
      record(block);
      const result = { ...block };

      if (result.entities !== undefined) result.entities = prefix(result.entities);

      if (result.attributes !== undefined) result.attributes = prefix(result.attributes);

      return result;
    });
  }

  if (changed) return copy;
}
