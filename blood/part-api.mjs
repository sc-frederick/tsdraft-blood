// Send only the values the read helper consumes. The JS side retains object
// identity for shared field lists, block caches, Sets, Maps and filter methods.
import { isPlainRecord, isString, isNumber, isObjectOrArray } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
import {
  canonicalHandle,
  dimensionTextParts,
  gradientDegrees,
  handleKey,
  readColor,
} from "../src/read/model.ts";
import { markOf } from "../src/read/mark.ts";
import {
  MOST_OWN_BLOCKS,
  fieldReachOf,
  ownBlocks,
  partFilter,
  viewportWindow,
} from "../src/read/part.ts";
import { FIELD_PARTS, FIELD_STRING } from "../src/read/fields.ts";
import { readAlpha, storedTransparency } from "../src/transparency.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const refused = Symbol("use reference");
const decoder = new TextDecoder("utf-8", { fatal: true });
const max = 64 * 1024 * 1024;

// Avoid invoking a getter, iterator or proxy before deciding to leave
// the original call to the reference implementation.
function prop(value, name) {
  if (!isObjectOrArray(value) || isProxy?.(value)) throw refused;
  const attr = Object.getOwnPropertyDescriptor(value, name);

  if (!attr && !(name in value)) return;

  if (!attr || !("value" in attr)) throw refused;

  return attr.value;
}

function items(value, limit = 1000000) {
  if (
    isProxy?.(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > limit ||
    Object.hasOwn(value, Symbol.iterator)
  )
    throw refused;

  return value;
}

// markOf tests each slot for string type before decoding the five fields.
// A present non-string can travel as null. A hole is different: every()
// skips it, and an overridden method can observe the original array.
function markValues(values) {
  const list = items(values, 64);

  if (Object.hasOwn(list, "every")) throw refused;
  const out = [];

  for (let i = 0; i < list.length; i++) {
    if (!Object.hasOwn(list, i)) throw refused;
    const value = prop(list, i);
    out.push(isString(value) ? value : null);
  }

  return out;
}

function project(record, keys) {
  const result = {};

  for (const key of keys) result[key] = prop(record, key);

  return result;
}

function collect(list, fn) {
  const out = [];
  items(list);

  for (let i = 0; i < list.length; i++) out.push(fn(prop(list, i)));

  return out;
}

function viewport(v) {
  const result = project(v, ["ratio", "width", "viewHeight", "twist", "viewCenter", "turnedView"]);

  if (!Number.isFinite(result.ratio)) throw refused;

  if (
    result.ratio > 0 &&
    (!Number.isFinite(result.twist) ||
      !Number.isFinite(result.viewHeight) ||
      !Number.isFinite(result.width) ||
      !Array.isArray(result.viewCenter) ||
      !Number.isFinite(prop(result.viewCenter, 0)) ||
      !Number.isFinite(prop(result.viewCenter, 1)))
  )
    throw refused;

  return result;
}

function fieldInput(read) {
  const slots = new WeakMap();
  const lists = [];
  const entries = [];
  let remaining = 1000000;

  function space(record) {
    const list = items(prop(record, "entities") ?? []);

    for (let i = 0; i < list.length; i++) {
      const entity = prop(list, i);

      if (prop(entity, "kind") !== "mtext") continue;
      const field = prop(entity, "fieldText");

      if (field === undefined || field === "not kept") continue;
      const parts = prop(field, "parts");

      if (!Array.isArray(parts)) continue;
      let slot = slots.get(parts);

      if (slot === undefined) {
        items(parts);
        remaining -= Math.min(parts.length, FIELD_PARTS);

        if (remaining < 0) throw refused;
        slot = lists.length;
        slots.set(parts, slot);
        const codes = [];

        for (let k = 0; k < Math.min(parts.length, FIELD_PARTS); k++) {
          const p = prop(parts, k);

          if (isProxy?.(p)) throw refused;
          codes.push(
            isPlainRecord(p) &&
              isString(p.code) &&
              p.code.length <= FIELD_STRING &&
              isNumber(p.evaluation)
              ? [p.code, p.evaluation]
              : null,
          );
        }

        lists.push(codes);
      }

      const h = prop(entity, "handle");

      if (isString(h) && h.length <= 16) {
        if (entries.length >= 1000000) throw refused;
        entries.push([h, slot]);
      }
    }
  }

  space(prop(read, "model"));

  for (const key of ["layouts", "blocks"]) {
    const list = items(prop(read, key));

    for (let i = 0; i < list.length; i++) space(prop(list, i));
  }

  return { lists, entries };
}

// Index identifiers once. A query for a line sends no styles or blocks.
// A block goes across once, then only its computed box and base are needed.
function inventory(first, fields) {
  if (
    fields !== undefined &&
    (isProxy?.(fields) ||
      !(fields instanceof Map) ||
      Object.getPrototypeOf(fields) !== Map.prototype ||
      Object.hasOwn(fields, "get"))
  )
    throw refused;
  const names = new Map();
  const handles = new Map();
  const memo = new WeakMap();
  const blocks = items(prop(first, "blocks"));

  for (let i = 0; i < blocks.length; i++) {
    const block = prop(blocks, i);
    const name = prop(block, "name");
    const raw = prop(block, "handle");

    if (!isString(name) || (raw !== undefined && !isString(raw))) throw refused;
    const key = layerKey(name);
    const handle = handleKey(raw);

    if (handle !== undefined && !handles.has(handle)) handles.set(handle, block);
    names.set(key, names.has(key) ? null : block);
  }

  const styles = collect(prop(first, "textStyles"), (s) =>
    project(s, ["name", "widthFactor", "oblique"]),
  );

  const dimensions = collect(prop(first, "dimensionStyles"), (s) =>
    project(s, ["name", "arrowSize", "textHeight", "scale", "annotative"]),
  );

  return { names, handles, memo, styles, dimensions, fields };
}

function query(index, entity, windows) {
  const reached = new Set();
  const reach = Object.create(null);
  let text = false;
  let dimension = false;

  function visit(e) {
    const kind = prop(e, "kind");

    if (!isString(kind)) throw refused;

    if (kind === "text" || kind === "mtext" || kind === "insert" || kind === "multileader")
      text = true;

    if (kind === "leader" || kind.endsWith("dimension")) dimension = true;

    if (kind === "mtext" && index.fields) {
      const h = prop(e, "handle");

      if (h !== undefined && !isString(h)) throw refused;
      const key = handleKey(h);

      if (key !== undefined) {
        const n = index.fields.get(key);

        if (n !== undefined) {
          if (!Number.isSafeInteger(n) || n < 0) throw refused;
          reach[key] = n;
        }
      }
    }

    let name = prop(e, "block");

    if (kind === "multileader" && name !== undefined) name = prop(name, "name");
    const raw = prop(e, "blockHandle");

    if (name === undefined && raw === undefined) return;

    if ((name !== undefined && !isString(name)) || (raw !== undefined && !isString(raw)))
      throw refused;
    const key = name === undefined ? undefined : layerKey(name);
    let block = index.handles.get(handleKey(raw));

    if (!block || (key !== undefined && layerKey(prop(block, "name")) !== key))
      block = index.names.get(key);

    if (block === null) throw refused;

    if (block) reached.add(block);
  }

  visit(entity);
  const blocks = [];
  const sources = [];

  for (const block of reached) {
    sources.push(block);
    const record = project(block, ["name", "handle", "base"]);

    if (index.memo.has(block)) record.bounds = index.memo.get(block);
    else {
      Object.assign(record, project(block, ["other", "attributeDefinitions", "entities"]));
      const list = items(record.entities);

      for (let i = 0; i < list.length; i++) visit(prop(list, i));

      if (items(record.attributeDefinitions).length) text = true;
    }

    blocks.push(record);
  }

  return {
    sources,
    input: {
      entity,
      windows,
      blocks,
      fields: reach,
      styles: text ? index.styles : [],
      dimensions: dimension ? index.dimensions : [],
    },
  };
}

function attempt(task, fallback) {
  try {
    return task();
  } catch (error) {
    if (error !== refused) throw error;
  }

  return fallback();
}

export function partAPI(call) {
  function ask(op, value) {
    const packet = { op, value };

    const bytes =
      isNumber(value) || value === null || (isString(value) && value.length <= 64)
        ? plainBytes(packet, 512)
        : readBytes(packet, true);

    if (!bytes) throw refused;

    const data = requestBytes(
      call,
      "tsdraft_part",
      bytes,
      Math.min(65536, 128 + bytes.length),
      max,
    );

    if (!data) throw refused;

    return JSON.parse(decoder.decode(data)).value ?? undefined;
  }

  function filter(first, only, fields) {
    if (isProxy?.(only) || Array.isArray(only)) throw refused;
    const selection = project(only, ["layouts", "areas"]);

    const layouts = collect(prop(first, "layouts"), (l) => ({
      name: prop(l, "name"),
      viewports: collect(prop(l, "viewports"), viewport),
    }));

    const plan = ask("partFilter", { options: { geometry: true, only: selection }, layouts });
    const keys = new Set(plan.keys);
    const index = plan.everything ? undefined : inventory(first, fields);
    let reference;
    const original = () => (reference ??= partFilter(first, only, fields));

    return {
      part: plan.only,
      keepsLayout: (name) =>
        attempt(
          () => keys.has(ask("keepsLayout", name)),
          () => original().keepsLayout(name),
        ),
      keeps: plan.everything
        ? () => true
        : (entity) =>
            attempt(
              () => {
                const { sources, input } = query(index, entity, plan.windows);
                const { kept, memo } = ask("keeps", input);

                for (const [slot, bounds] of memo) index.memo.set(sources[slot], bounds);

                return kept;
              },
              () => original().keeps(entity),
            ),
    };
  }

  function scalar(op, value, reference) {
    return attempt(
      () => ask(op, value === undefined ? null : value),
      () => reference(value),
    );
  }

  return {
    canonicalHandle: (h) => scalar("canonicalHandle", h, canonicalHandle),
    dimensionTextParts: (text) => scalar("dimensionTextParts", text, dimensionTextParts),
    gradientDegrees: (r) => scalar("gradientDegrees", r, gradientDegrees),
    readColor: (bits) => scalar("readColor", bits, readColor),
    markOf: (values) =>
      attempt(
        // Let Blood reject extra fields too, while bounding malformed lists.
        () => ask("markOf", markValues(values)),
        () => markOf(values),
      ),
    readAlpha: (value) => scalar("readAlpha", value, readAlpha),
    storedTransparency: (value) =>
      value === null
        ? storedTransparency(value)
        : scalar("storedTransparency", value, storedTransparency),
    ownBlocks: (blocks) =>
      attempt(
        () => {
          if (blocks !== undefined) items(blocks, MOST_OWN_BLOCKS);

          return new Set(ask("ownBlocks", { blocks }));
        },
        () => ownBlocks(blocks),
      ),
    viewportWindow: (v) =>
      attempt(
        () => ask("viewportWindow", viewport(v)),
        () => viewportWindow(v),
      ),
    fieldReachOf: (read) =>
      attempt(
        () => new Map(ask("fieldReachOf", fieldInput(read))),
        () => fieldReachOf(read),
      ),
    partFilter: (first, only, fields) =>
      attempt(
        () => filter(first, only, fields),
        () => partFilter(first, only, fields),
      ),
  };
}
