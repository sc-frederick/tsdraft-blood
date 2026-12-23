// Only retry snapshots which could not be represented as plain JSON.
// Keep named style objects and source arrays intact for font and call
// site lookup. The normal serializer checks the resulting graph again.
import { isNumber, isPlainRecord, isString } from "../src/guards.ts";
import { tableStylesByName } from "../src/tables.ts";
import { PAPERS } from "../src/papers.ts";
import { READ_PAPER, READ_PLOT_SCALE } from "../src/picture-marks.ts";
import { drawingBytes, isProxy } from "./dwg-snapshot.mjs";

const decline = Symbol();

// inspectText rejects a nonnumeric tolerance with the same diagnostic
// as a nonfinite number. Keep its check in Blood, after units and scale.
export function toleranceOptions(options) {
  if (!isProxy || isProxy(options) || !isPlainRecord(options)) return;

  if (!Object.hasOwn(options, "checkLeaderTips") || !Object.hasOwn(options, "leaderTipTolerance"))
    return;

  const value = options.leaderTipTolerance;

  if (options.checkLeaderTips === true && isNumber(value) && !Number.isFinite(value))
    return { ...options, leaderTipTolerance: String(value) };
}

// A modified prototype could supply missing fields or change filled()'s slice.
const slice = Object.getOwnPropertyDescriptor(Array.prototype, "slice")?.value;
const species = Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get;

function inspectionCopy(drawing, allowHoles) {
  // Reuse the serializer's Object.prototype guard before reading any
  // optional property. A polluted prototype may itself be why it declined.
  if (
    !drawingBytes({}) ||
    !slice ||
    !species ||
    Object.getPrototypeOf(Array.prototype) !== Object.prototype ||
    Object.getOwnPropertyNames(Array.prototype).some((key) => /^\d+$/.test(key)) ||
    Object.getOwnPropertyDescriptor(Array.prototype, "slice")?.value !== slice ||
    Object.getOwnPropertyDescriptor(Array.prototype, "constructor")?.value !== Array ||
    Object.getOwnPropertyDescriptor(Array, Symbol.species)?.get !== species
  )
    throw decline;

  let left = 65536;
  let changed = false;
  const lists = new Set();
  const content = new Map();

  // Repeated references to a wide record must also spend the allowance.
  function ordinary(value) {
    if (
      isProxy(value) ||
      !isPlainRecord(value) ||
      Object.getPrototypeOf(value) !== Object.prototype ||
      (left -= Object.keys(value).length) < 0
    )
      throw decline;
  }

  // Only the fields read via filled() may end at a hole. Array length
  // can be 2^32-1, so never walk the holes. Reject extra properties,
  // including shadowed slice, custom species and inherited indices.
  function list(items, member, attributes = false) {
    if (items === undefined) return;

    if (
      isProxy(items) ||
      !Array.isArray(items) ||
      Object.getPrototypeOf(items) !== Array.prototype ||
      lists.has(items)
    )
      throw decline;
    lists.add(items);

    if (items.length && !(0 in items)) {
      if (!allowHoles || Reflect.ownKeys(items).length !== 1) throw decline;
      changed = true;

      return [];
    }

    if (!member && !attributes) return items;

    if ((left -= items.length) < 0) throw decline;
    const out = [];
    let ended = false;
    let keys = 1;

    for (let i = 0; i < items.length; i++) {
      if (allowHoles && attributes && !(i in items)) {
        ended = changed = true;
        continue;
      }

      const field = Object.getOwnPropertyDescriptor(items, i);

      if (!field?.enumerable || !("value" in field)) throw decline;
      keys++;

      if (ended) {
        if (field.value !== undefined) throw decline;
        continue;
      }

      if (allowHoles && attributes && field.value === undefined) {
        changed = true;
        out.push(null);
      } else out.push(member ? member(field.value) : field.value);
    }

    if (Reflect.ownKeys(items).length !== keys) throw decline;

    return out;
  }

  function fields(record, ...names) {
    ordinary(record);

    const copy = { ...record };

    for (const name of names) {
      if (Object.hasOwn(copy, name)) copy[name] = list(copy[name]);
    }

    return copy;
  }

  function entity(value) {
    ordinary(value);

    if (value.kind === "polyline" || value.kind === "wipeout") return fields(value, "points");

    if (value.kind === "hatch")
      return { ...value, loops: list(value.loops, (loop) => fields(loop, "points")) };

    return value;
  }

  function layout(value) {
    if (isProxy(value)) throw decline;
    let item = value;

    if (Object.hasOwn(value, READ_PAPER)) {
      if (Object.getPrototypeOf(value) !== Object.prototype) throw decline;
      const keys = Reflect.ownKeys(value);

      if ((left -= keys.length) < 0) throw decline;

      for (const key of keys) {
        if (!isString(key) && key !== READ_PAPER && key !== READ_PLOT_SCALE) throw decline;
        const field = Object.getOwnPropertyDescriptor(value, key);

        if (!field?.enumerable || !("value" in field)) throw decline;
      }

      if (Object.hasOwn(value, READ_PLOT_SCALE) && value[READ_PLOT_SCALE] !== 1) throw decline;
      const info = value[READ_PAPER];
      ordinary(info);

      if (!["height", "width", "units"].every((key) => Object.hasOwn(info, key))) throw decline;

      // The two inspections use just the paper's dimensions and units.
      const stock = Object.entries(PAPERS).find(
        ([, p]) => p.units === info.units && p.width === info.width && p.height === info.height,
      );

      if (!stock) {
        // An empty imported tab contributes neither notes nor views.
        for (const key of ["entities", "viewports"]) {
          if (!Object.hasOwn(value, key)) throw decline;
          const a = value[key];

          if (
            isProxy(a) ||
            !Array.isArray(a) ||
            Object.getPrototypeOf(a) !== Array.prototype ||
            a.length ||
            Reflect.ownKeys(a).length !== 1
          )
            throw decline;
        }

        changed = true;

        return;
      }

      item = { ...value, paper: stock[0] };
      delete item[READ_PAPER];
      delete item[READ_PLOT_SCALE];
      changed = true;
    }

    const copy = fields(item, "viewports");
    copy.entities = list(item.entities, entity);

    return copy;
  }

  const out = fields(drawing, "layers", "dimensionStyles", "textStyles", "xrefs");
  out.entities = list(drawing.entities, entity);
  out.layouts = list(drawing.layouts, layout)?.filter(Boolean);
  out.blocks = list(drawing.blocks, (block) => {
    const copy = fields(block);
    const entities = copy.entities;

    // A reader's block-content alias may share the original's simple
    // strokes. Cloning a short list of these cannot duplicate a nested
    // walk, text measure or point list. Decline any other shared list.
    if (content.has(entities) && copy.name === content.get(entities)) {
      if (entities.length > 64 || (left -= entities.length) < 0) throw decline;
      changed = true;
      copy.entities = [];

      for (let i = 0; i < entities.length; i++) {
        const field = Object.getOwnPropertyDescriptor(entities, i);

        if (!field?.enumerable || !("value" in field)) throw decline;
        ordinary(field.value);

        if (!["circle", "line", "arc"].includes(field.value.kind)) throw decline;
        copy.entities.push(field.value);
      }
    } else {
      copy.entities = list(entities);

      if (entities && isString(copy.name)) content.set(entities, copy.name + "\u0001content");
    }

    if (Object.hasOwn(block, "attributes"))
      copy.attributes = list(block.attributes, undefined, true);

    return copy;
  });
  out.linetypes = list(drawing.linetypes, (line) => fields(line, "pattern"));
  out.patterns = list(drawing.patterns, (p) => {
    const copy = fields(p);
    copy.lines = list(p.lines, (line) => fields(line, "dashes"));

    return copy;
  });

  if (changed) return out;
}

// Visibility reads the style tables lazily. A table at the start of
// model space reaches them unconditionally on a default text walk. Make
// the very same one-read copies there, never as a speculative probe.
// In particular a cell style can be shared by thousands of table styles,
// and a proxy's keys must never be enumerated to find its known fields.
export function inspectionTables(drawing) {
  if (
    !isProxy ||
    isProxy(drawing) ||
    !isPlainRecord(drawing) ||
    !Object.hasOwn(drawing, "tableStyles")
  )
    return;
  const { tableStyles, ...copy } = drawing;

  if (
    isProxy(tableStyles) ||
    !Array.isArray(tableStyles) ||
    Object.getPrototypeOf(tableStyles) !== Array.prototype ||
    !tableStyles.length ||
    tableStyles.length > 65536 ||
    Reflect.ownKeys(tableStyles).length !== tableStyles.length + 1 ||
    !drawingBytes(copy, { omitUndefined: true }) ||
    !Array.isArray(copy.entities) ||
    !copy.entities.length ||
    copy.entities[0]?.kind !== "table"
  )
    return;

  for (let i = 0; i < tableStyles.length; i++) {
    const slot = Object.getOwnPropertyDescriptor(tableStyles, i);

    if (!slot?.enumerable || !("value" in slot)) return;
  }

  const styles = tableStylesByName(tableStyles, new WeakMap());

  // The drawing serializer guards shared table titles (content). These
  // are already captured cell styles with a fixed number of known fields.
  const rows = [];

  for (const style of styles.values()) {
    if (isPlainRecord(style.title)) style.title = { ...style.title };
    rows.push(style);
  }

  return { ...copy, tableStyles: rows };
}

export function inspectionDrawing(drawing, allowHoles) {
  const capture = { omitUndefined: true };
  const original = drawingBytes(drawing, capture);

  if (original || !isProxy) return original;

  try {
    const copy = inspectionCopy(drawing, allowHoles);

    if (copy) return drawingBytes(copy, capture);
  } catch {
    // Leave observable JS reads, nonstandard paper scales and shared
    // geometry whose identity affects work limits to the original walk.
  }
}
