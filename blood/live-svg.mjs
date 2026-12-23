// Keep coercion at the live JS boundary. A view uses Number on each
// corner. Calling valueOf on an object could run the caller's code.
import { isBigint, isBoolean, isNumber, isPlainRecord, isString } from "../src/guards.ts";
import { paperInfo } from "../src/papers.ts";
import { READ_PAPER, READ_PLOT_SCALE } from "../src/picture-marks.ts";
import { textFontOf } from "../src/text-font.ts";
import { editInk } from "./edit-ink.mjs";
import { isProxy } from "./dwg-snapshot.mjs";

const unread = Symbol();

// Only for plain styles checked by the drawing or table snapshot.
// A supplied face belongs to the style object, not to its font name.
export function liveStyleFaces(styles) {
  const faces = editInk(styles);

  if (!faces) return;
  const heights = new Map(styles.map((style) => [style.name, textFontOf(style)?.capHeight]));

  for (const face of faces) face.cap = heights.get(face.styles[0]);

  return faces;
}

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
export function mediaSnapshot(drawing, svg, settings) {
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

  // Column heights are read by index. A caller can shadow slice, map
  // and the iterator, but an indexed getter must stay with the host.
  function columns(e) {
    record(e.columns);
    const heights = e.columns.heights;

    if (isProxy(heights) || !Array.isArray(heights)) return e;

    if (Object.getPrototypeOf(heights) !== Array.prototype || (left -= heights.length) < 0)
      throw unread;
    const copy = [];

    for (let i = 0; i < heights.length; i++) copy.push(item(heights, i));

    if (Reflect.ownKeys(heights).length === heights.length + 1) return e;
    changed = true;

    return { ...e, columns: { ...e.columns, heights: copy } };
  }

  function attributes(values) {
    if (
      isProxy(values) ||
      !Array.isArray(values) ||
      Object.getPrototypeOf(values) !== Array.prototype
    )
      throw unread;

    if (Object.hasOwn(values, "slice") || Object.hasOwn(values, "constructor")) throw unread;
    const out = [];

    for (let i = 0; i < values.length; i++) {
      if (--left < 0) throw unread;

      if (!(i in values)) {
        changed = true;
        break;
      }

      const value = item(values, i);

      if (value === undefined) changed = true;
      out.push(value ?? null);
    }

    return out;
  }

  function entity(e) {
    record(e);

    if (svg && e.kind === "paragraph" && e.columns !== undefined) return columns(e);

    if (svg && e.kind === "point" && !isProxy(e.at) && Array.isArray(e.at)) {
      const at = list(e.at, (n) => {
        if (!isBigint(n) && (!isNumber(n) || Number.isFinite(n))) return n;
        changed = true;

        return null;
      });

      return { ...e, at };
    }

    if (svg && (e.kind === "wipeout" || e.kind === "polyline"))
      return { ...e, points: prefix(e.points) };

    if (svg && e.kind === "hatch") {
      const loops = list(prefix(e.loops), (loop) => {
        record(loop);

        return { ...loop, points: prefix(loop.points) };
      });

      return { ...e, loops };
    }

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

    // A read may have an empty default sheet with a custom paper size.
    // Only a sheet request needs that paper. Never drop a populated sheet.
    if (
      svg &&
      settings.layout === undefined &&
      Object.hasOwn(value, "paper") &&
      value.paper === "" &&
      Object.hasOwn(value, "entities") &&
      Object.hasOwn(value, "viewports") &&
      !isProxy(value.entities) &&
      !isProxy(value.viewports) &&
      Array.isArray(value.entities) &&
      !value.entities.length &&
      Array.isArray(value.viewports) &&
      !value.viewports.length
    ) {
      changed = true;

      return undefined;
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

  if (copy.layouts !== undefined) copy.layouts = list(prefix(copy.layouts), layout).filter(Boolean);

  for (const key of ["layers", "textStyles", "linetypes", "dimensionStyles", "patterns", "xrefs"]) {
    if (copy[key] !== undefined) copy[key] = prefix(copy[key]);
  }

  if (svg && copy.linetypes !== undefined) {
    copy.linetypes = list(copy.linetypes, (line) => {
      record(line);

      return Object.hasOwn(line, "pattern") ? { ...line, pattern: prefix(line.pattern) } : line;
    });
  }

  // An attached face is a WeakMap association. Keep the ordinary snapshot
  // guard for every other field and transfer measurements separately.
  if (svg && copy.textStyles !== undefined) {
    const styles = list(copy.textStyles, (style) => {
      record(style);

      return style;
    });

    if (styles.some(textFontOf)) {
      const faces = liveStyleFaces(styles);

      if (!faces) throw unread;
      settings.liveFaces = faces;
      copy.textStyles = styles.map((style) => ({ ...style }));
      changed = true;
    }
  }

  if (copy.blocks !== undefined) {
    copy.blocks = list(prefix(copy.blocks), (block) => {
      record(block);
      const result = { ...block };

      if (result.entities !== undefined) result.entities = prefix(result.entities);

      if (result.attributes !== undefined) {
        result.attributes = svg ? attributes(result.attributes) : prefix(result.attributes);
      }

      return result;
    });
  }

  if (changed) return copy;
}
