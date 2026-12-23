// The current-library check lives at the worker boundary. A recovered
// drawing still belongs to that library, including its identity-keyed data.
import { isString, isNumber, isObjectOrArray } from "../src/guards.ts";
import { drawingBytes, isProxy, plainBytes, xrefBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 64 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const declined = Symbol("unsupported recovery input");

function data(object, key) {
  const field = Object.getOwnPropertyDescriptor(object, key);

  if (!field?.enumerable || !("value" in field)) throw declined;

  return field.value;
}

function record(value) {
  if (
    !isObjectOrArray(value) ||
    isProxy(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw declined;
}

function array(list) {
  if (
    isProxy(list) ||
    !Array.isArray(list) ||
    Object.getPrototypeOf(list) !== Array.prototype ||
    list.length > 500000 ||
    Reflect.ownKeys(list).length !== list.length + 1
  )
    throw declined;
}

// Represent each top-level field, entity, definition or other retained
// value by a slot. Don't inspect entity data, run getters or stringify
// unknown programs. Only the containers without() rebuilds are copied.
function recovery(drawing, items) {
  if (
    !isProxy ||
    isProxy(items) ||
    Object.getPrototypeOf(items) !== Set.prototype ||
    Reflect.ownKeys(items).length ||
    items.size > 500000
  )
    throw declined;
  const names = [];

  for (const path of items) {
    if (!isString(path)) throw declined;
    names.push(path);
  }

  const slots = [];
  let left = 500000;
  const keep = (value) => slots.push(value) - 1;

  function project(object, space) {
    record(object);
    const fields = [];

    for (const key of Reflect.ownKeys(object)) {
      if (--left < 0 || !isString(key)) throw declined;
      const value = data(object, key);

      if (value === undefined && space === "drawing" && key === "linetypeScale") continue;

      if (value === undefined && space === "layouts" && key === "links") throw declined;

      const list =
        key === "entities" ||
        (space === "drawing" &&
          [
            "layers",
            "blocks",
            "layouts",
            "linetypes",
            "patterns",
            "textStyles",
            "dimensionStyles",
            "leaderStyles",
            "xrefs",
          ].includes(key)) ||
        (space === "blocks" && key === "attributes") ||
        (space === "layouts" && (key === "links" || key === "viewports"));

      if (!list || isProxy(value) || !Array.isArray(value)) {
        if (list && isProxy(value)) throw declined;
        fields.push([key, keep(value)]);
        continue;
      }

      if ((left -= value.length) < 0) throw declined;
      array(value);
      const entries = [];

      for (let i = 0; i < value.length; i++) {
        const item = data(value, i);
        const nested = space === "drawing" && (key === "blocks" || key === "layouts");
        entries.push(nested && item != null ? project(item, key) : keep(item));
      }

      fields.push([key, entries]);
    }

    return Object.fromEntries(fields);
  }

  function restore(object, leftOut) {
    if (isNumber(object)) throw declined;

    return Object.fromEntries(
      Object.entries(object).map(([key, value]) => {
        if (isNumber(value)) return [key, slots[value]];
        const nested = key === "blocks" || key === "layouts";

        return [
          key,
          value.map((item) => {
            if (nested) return restore(item, leftOut);

            return isNumber(item) ? slots[item] : leftOut;
          }),
        ];
      }),
    );
  }

  return {
    input: plainBytes({ drawing: project(drawing, "drawing"), items: names }, limit),
    restore,
  };
}

function annotations(drawing, referenced, found, leftOut) {
  if (!isProxy) return;
  array(found);
  const diagnostics = [];

  for (let i = 0; i < found.length; i++) {
    const d = data(found, i);
    record(d);
    const row = {};

    for (const key of ["severity", "layout", "block", "entity", "viewport"]) {
      if (!(key in d)) continue;
      const v = data(d, key);

      if (v === undefined) continue;

      if (key === "entity" || key === "viewport") {
        if (!Number.isSafeInteger(v) || v < 0) throw declined;
      } else if (!isString(v)) throw declined;
      row[key] = v;
    }

    diagnostics.push(row);
  }

  const rows = plainBytes(diagnostics, limit);
  const model = drawingBytes(drawing, { omitUndefined: true });
  const refs = xrefBytes(referenced, { omitUndefined: true });

  if (!rows || !model || !refs || rows.length + model.length + refs.length + 64 > limit) return;

  // JS identifies LEFT_OUT by identity. A lookalike can be a real
  // malformed entity, and must go through the worker's original path.
  for (const spaces of [[drawing], drawing.blocks ?? [], drawing.layouts ?? []]) {
    for (const space of spaces) {
      for (const entity of space.entities) {
        if (
          entity?.kind === "polyline" &&
          entity.layer === "" &&
          !entity.points?.length &&
          entity !== leftOut
        )
          return;
      }
    }
  }

  return encoder.encode(
    `{"drawing":${decoder.decode(model)},"refs":${decoder.decode(refs)},"diagnostics":${decoder.decode(rows)}}`,
  );
}

export function cliOmitAPI(call) {
  function request(input) {
    if (!input) return;

    const bytes = requestBytes(
      call,
      "tsdraft_cli_omit",
      input,
      Math.min(limit, Math.max(65536, input.length * 2)),
      limit,
    );

    if (bytes?.length) return JSON.parse(decoder.decode(bytes));
  }

  function without(drawing, items, leftOut, fallback) {
    let projection;

    try {
      projection = recovery(drawing, items);
    } catch {
      return fallback();
    }

    const kept = request(projection.input);

    if (!kept) return fallback();

    try {
      return projection.restore(kept, leftOut);
    } catch {
      return fallback();
    }
  }

  function linted(drawing, referenced, found, leftOut, withPath, fallback) {
    let input;

    try {
      input = annotations(drawing, referenced, found, leftOut);
    } catch {
      return fallback();
    }

    const ordered = request(input);

    if (!ordered) return fallback();

    return ordered.map(({ index, ...details }) => {
      const diagnostic = withPath(found[index]);

      return details.bounds ? { ...diagnostic, ...details } : diagnostic;
    });
  }

  return { without, linted };
}
