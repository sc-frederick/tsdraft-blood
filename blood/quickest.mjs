// Which drawings TypeScript checks and draws in the package. Blood packs a drawing's JSON for each
// job, which takes longer than TypeScript's checks of plain lines and texts. It wins them back where
// viewports draw the model many times over. It also takes about a tenth of a second to load, for which
// TypeScript draws a few hundred entities, so the package loads it at the first drawing it wins.
import { isRecord } from "../src/guards.ts";
import { drawingBytes, drawingLimit } from "./dwg-snapshot.mjs";
import { isProxy } from "./proxy.mjs";
import * as tsdraft from "../src/index.ts";

/** The entities TypeScript lints, checks and draws in the time Blood takes to load. */
const most = 400;

/** How many times over the viewports have to draw a drawing for Blood to win it. */
const times = 8;

/** An own list, read without running any code of the drawing's. */
function listOf(object, field) {
  if (!isRecord(object) || isProxy(object)) return;
  const own = Object.getOwnPropertyDescriptor(object, field);

  if (!own) return field in object ? undefined : [];

  return Array.isArray(own.value) && !isProxy(own.value) ? own.value : undefined;
}

/** The lists of entities a drawing holds and the number of its viewports, or undefined. */
function measured(drawing) {
  const lists = [listOf(drawing, "entities")];
  let viewports = 0;

  for (const name of ["blocks", "layouts"]) {
    const spaces = listOf(drawing, name);

    if (!spaces) return;

    for (const space of spaces) {
      lists.push(listOf(space, "entities"));
      viewports += listOf(space, "viewports")?.length ?? 0;
    }
  }

  if (!lists.every(Boolean)) return;

  return { lists, viewports, own: lists.reduce((sum, list) => sum + list.length, 0) };
}

/** The most entities of which a drawing's JSON is measured. */
const sampled = 100;

/** True for a drawing whose JSON is over the engine's limit, going by some of its entities. */
function overLimit({ lists, own }) {
  const step = Math.ceil(own / sampled);
  const entities = [];
  let next = 0;

  for (const list of lists) {
    for (; next < list.length; next += step) {
      const property = Object.getOwnPropertyDescriptor(list, next);

      if (!property || !("value" in property)) return false;
      entities.push(property.value);
    }

    next -= list.length;
  }

  const bytes = drawingBytes({ entities }, { omitUndefined: true })?.length;

  return bytes !== undefined && (bytes / entities.length) * own > drawingLimit;
}

/**
 * True for a drawing that TypeScript is quicker at. The answers are the same either way, so a wrong
 * guess costs time and nothing else. How much an xref holds isn't known here, so a drawing with any
 * counts as one that is all model.
 */
export function forTypeScript(drawing) {
  if (!isProxy) return false;
  const found = measured(drawing);

  if (!found) return false;
  const { lists, viewports, own } = found;
  const model = lists[0].length;

  if (listOf(drawing, "xrefs")?.length !== 0) return viewports <= times || overLimit(found);
  const again = viewports * model;

  return own + again <= most || again <= times * own || overLimit(found);
}

/** The engine, with TypeScript for the drawings it is quicker at. */
export function quickest(engine) {
  const { lint, toDXF, inOneRun, drawingPictures } = engine;

  const checks = Object.fromEntries(
    ["textWarnings", "dimensionWarnings", "drawingSummaries"].map((name) => [
      name,
      (library, drawing, ...given) =>
        forTypeScript(drawing)
          ? given.pop()(library, drawing, ...given)
          : engine[name](library, drawing, ...given),
    ]),
  );

  return {
    ...engine,
    ...checks,
    lint: (drawing, options) => (forTypeScript(drawing) ? tsdraft.lint : lint)(drawing, options),
    toDXF: (drawing, options) => (forTypeScript(drawing) ? tsdraft.toDXF : toDXF)(drawing, options),
    inOneRun: (library, drawing, given, job, reference) =>
      forTypeScript(drawing) ? job() : inOneRun(library, drawing, given, job, reference),
    drawingPictures: (drawing, options) =>
      forTypeScript(drawing) ? undefined : drawingPictures(drawing, options),
  };
}
