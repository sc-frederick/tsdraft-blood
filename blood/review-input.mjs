// A second, bounded projection for live validation only. The caller has
// already tried the ordinary JSON snapshot. Do not evaluate user methods,
// including a replacement for a list's every() or its iterator.
import { EDIT_LIMITS } from "../src/edit/model.ts";
import { isNumber, isPlainRecord, isRecord } from "../src/guards.ts";
import { drawingBytes, drawingLimit, isProxy } from "./dwg-snapshot.mjs";

function paths(list) {
  const copy = [];

  for (let i = 0; i < list.length; i++) {
    const slot = Object.getOwnPropertyDescriptor(list, i);

    if (!slot?.enumerable || !("value" in slot)) return;
    copy.push(slot.value);
  }

  return copy;
}

export function liveEditCheck(edit) {
  if (!isProxy || isProxy(edit) || !isPlainRecord(edit)) return;
  const copy = { ...edit };

  // Only the type of a nonnumeric ratio is observed. In particular, a
  // bigint or a cyclic object need not be converted to a number or a string.
  if (Object.hasOwn(copy, "ratio")) {
    if (copy.ratio === undefined) delete copy.ratio;
    else if (!isNumber(copy.ratio)) copy.ratio = null;
  }

  for (const key of ["workbooks", "sheets"]) {
    if (!Object.hasOwn(copy, key)) continue;
    const list = copy[key];

    if (isProxy(list)) return;

    if (!Array.isArray(list)) continue;

    if (Object.getPrototypeOf(list) !== Array.prototype) return;

    // Neither list is walked past the declaration limit.
    if (list.length > EDIT_LIMITS[key]) copy[key] = Array(EDIT_LIMITS[key] + 1).fill(null);
    else if (key === "sheets") {
      const sheets = paths(list);

      if (!sheets) return;
      copy.sheets = sheets;
    }
  }

  const stats = {};
  const bytes = drawingBytes(copy, { limit: drawingLimit, liveLint: true, stats });

  if (!bytes || !stats.exceptional) return bytes;

  if (!Array.isArray(copy.statements) || copy.statements.length > EDIT_LIMITS.statements) return;
  let count = 0;

  for (const step of copy.statements) {
    if (!isRecord(step) || (step.kind !== "move" && step.kind !== "copy")) continue;

    if (!isRecord(step.transform)) continue;
    const line = step.transform.mirror;

    if (!Array.isArray(line) || line.length !== 2) continue;

    for (const point of line) {
      if (!Array.isArray(point) || point.length !== 2) continue;

      for (const n of point) if (isNumber(n) && !Number.isFinite(n)) count++;
    }
  }

  // An overflow exponent fails the finite-coordinate check. No other
  // exceptional value may disappear from an edit or its unknown keys.
  if (count === stats.exceptional) return bytes;
}

export function liveIntentCheck(intent) {
  if (!isProxy) return;
  const stats = {};
  const bytes = drawingBytes(intent, { liveLint: true, stats });

  if (!bytes || !stats.exceptional || !isRecord(intent) || !Array.isArray(intent.setbacks)) return;
  let count = 0;

  for (const item of intent.setbacks) {
    if (!isRecord(item)) continue;
    const distances = item.distance;

    if (!Array.isArray(distances)) continue;

    // A hole fails the same per-side number check as null. The snapshot
    // has ruled out inherited indices, accessors and extra properties.
    for (let i = 0; i < distances.length; i++) {
      if (distances[i] === undefined) count++;
    }
  }

  if (count === stats.exceptional) return bytes;
}
