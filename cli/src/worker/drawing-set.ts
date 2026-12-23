// The project chooses the library. Keep the calls together so the installed
// library can share a drawing snapshot across the sheets of one build.
import type { Diagnostic, Drawing } from "tsdraft";
import { aboutEntity } from "./diagnostics.ts";
import type { GivenXrefs, Library, PictureOptions } from "./library.ts";
import {
  blockSummaries,
  dimensionSummaries,
  insertSummaries,
  layerSummaries,
  layoutSummaries,
} from "./summaries.ts";

export function errorsFirst(a: Diagnostic, b: Diagnostic) {
  return Number(a.severity === "warning") - Number(b.severity === "warning");
}

export function drawingDiagnostics(
  library: Library,
  drawing: Drawing,
  referenced: GivenXrefs,
  found: readonly Diagnostic[],
) {
  return [...found].sort(errorsFirst).map((d) => aboutEntity(library, drawing, referenced, d));
}

export function drawingPictures(
  library: Library,
  drawing: Drawing,
  options: PictureOptions,
  sheets: boolean,
) {
  const model = library.toSVG(drawing, { margin: 0, ...options });
  const layouts: { name: string; svg: string; blank?: true }[] = [];

  // Earlier versions have no paper space. Two layouts of one name have
  // only one picture, that of the first.
  if (sheets && library.viewportView !== undefined) {
    const names = new Set<string>();

    for (const layout of drawing.layouts ?? []) {
      if (names.has(layout.name)) continue;
      names.add(layout.name);
      const svg = library.toSVG(drawing, { layout: layout.name, ...options });
      const blank = layout.entities.length === 0 && layout.viewports.length === 0;
      layouts.push({ name: layout.name, svg, ...(blank && { blank }) });
    }
  }

  return { model, layouts };
}

export function drawingSummaries(library: Library, drawing: Drawing) {
  const layouts = layoutSummaries(library, drawing);

  return {
    layers: layerSummaries(drawing),
    blocks: blockSummaries(library, drawing),
    inserts: insertSummaries(library, drawing),
    dimensions: dimensionSummaries(library, drawing),
    layouts,
  };
}
