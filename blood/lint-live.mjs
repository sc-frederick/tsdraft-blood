import { isNumber, isRecord } from "../src/guards.ts";

const position = ["at", "rotation"];
const file = [...position, "path", "invertClip", "clip"];

const fields = new Map([
  ["image", [...file, "pixels", "width", "height", "transparent"]],
  ["underlay", [...file, "pageSize", "page", "on", "monochrome"]],
  ["text", [...position, "height"]],
]);

// Called only after the bounded snapshot has verified all descriptors.
// At these positions lint tests finiteness without distinguishing NaN
// from either infinity. In a pair, undefined and an absent coordinate
// fail the same type check as null. A hole in the clip list itself has
// its own diagnostic. Count occurrences, including every use of an alias.
export function representable(drawing, left) {
  if (!isRecord(drawing) || !Array.isArray(drawing.entities)) return false;

  function count(value, depth, clip = false) {
    if (isNumber(value) && !Number.isFinite(value)) left--;

    if (!depth || !Array.isArray(value)) return;

    for (let i = 0; i < value.length; i++) {
      const item = value[i];

      if (item !== undefined) count(item, depth - 1);
      else if (!clip || Object.hasOwn(value, i)) left--;
    }
  }

  function space(owner) {
    if (!isRecord(owner) || !Array.isArray(owner.entities)) return;

    for (const entity of owner.entities) {
      if (!left) return;

      if (!isRecord(entity)) continue;
      const keys = fields.get(entity.kind);

      if (!keys) continue;

      for (const key of keys) count(entity[key], 2, key === "clip");
    }
  }

  // A viewport also measures model and block geometry. An invalid
  // position there can change which bounds the extents walk sees.
  const layouts = Array.isArray(drawing.layouts) ? drawing.layouts : [];

  if (!layouts.some((sheet) => Array.isArray(sheet?.viewports) && sheet.viewports.length)) {
    space(drawing);

    if (left && Array.isArray(drawing.blocks)) for (const block of drawing.blocks) space(block);
  }

  if (left) for (const sheet of layouts) space(sheet);

  return left === 0;
}
