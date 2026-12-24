// Blood takes about a tenth of a second to load, for which TypeScript draws a few hundred entities.
// The package loads it at the first drawing that is larger.
import { isRecord } from "../src/guards.ts";
import { isProxy } from "./proxy.mjs";
import * as tsdraft from "../src/index.ts";

/** The entities TypeScript lints, checks and draws in the time Blood takes to load. */
const most = 400;

/** An own list, read without running any code of the drawing's. */
function listOf(object, field) {
  if (!isRecord(object) || isProxy(object)) return;
  const own = Object.getOwnPropertyDescriptor(object, field);

  if (!own) return field in object ? undefined : [];

  return Array.isArray(own.value) && !isProxy(own.value) ? own.value : undefined;
}

/** True for a drawing with few entities, counting those of the model again in each viewport. */
export function small(drawing) {
  if (!isProxy || listOf(drawing, "xrefs")?.length !== 0) return false;
  const model = listOf(drawing, "entities")?.length;
  let count = model ?? Infinity;

  for (const name of ["blocks", "layouts"]) {
    const spaces = listOf(drawing, name);

    if (!spaces) return false;

    for (const space of spaces) {
      if (count > most) return false;
      const entities = listOf(space, "entities")?.length ?? Infinity;
      const viewports = listOf(space, "viewports")?.length ?? Infinity;
      count += 1 + entities + viewports * model;
    }
  }

  return count <= most;
}

/** The engine, with TypeScript for small drawings. */
export function smallInTypeScript(engine) {
  const { lint, toDXF, inOneRun, drawingPictures } = engine;

  const checks = Object.fromEntries(
    ["textWarnings", "dimensionWarnings", "drawingSummaries"].map((name) => [
      name,
      (library, drawing, ...given) =>
        small(drawing)
          ? given.pop()(library, drawing, ...given)
          : engine[name](library, drawing, ...given),
    ]),
  );

  return {
    ...engine,
    ...checks,
    lint: (drawing, options) => (small(drawing) ? tsdraft.lint : lint)(drawing, options),
    toDXF: (drawing, options) => (small(drawing) ? tsdraft.toDXF : toDXF)(drawing, options),
    inOneRun: (library, drawing, given, job, reference) =>
      small(drawing) ? job() : inOneRun(library, drawing, given, job, reference),
    drawingPictures: (drawing, options) =>
      small(drawing) ? undefined : drawingPictures(drawing, options),
  };
}
